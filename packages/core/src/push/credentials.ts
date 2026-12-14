/**
 * An event's push credentials: the customer's own APNs key and Firebase service
 * account, and beside the latter the Android app's Firebase client (`google-services.json`),
 * which is not secret and which an Android build needs to register for push. The secret parts are sealed (secrets.ts) with the organization, event and platform as
 * additional data, and never leave the server: the API is write-only for them, reads answer the
 * public parts, and neither the log nor the audit log gets them. They need `settings:manage`,
 * which no token holds, so MCP and API clients never reach them.
 */
import { createPrivateKey } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  androidFirebaseSchema,
  uuid,
  type AndroidFirebase,
  type PushPlatform,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { assertProduct } from "../products/index.ts";
import { ServiceError } from "../errors.ts";
import type { SecretBox } from "../secrets.ts";
import { isoSql, trimInstant } from "../time.ts";
import { runRead, runWrite } from "../write/path.ts";
import type { ApnsCredential, FcmCredential, PushCredential } from "./message.ts";

const appleId = z.string().regex(/^[A-Z0-9]{10}$/);

export const apnsCredentialInputSchema = z
  .object({
    keyId: appleId.describe("The key's id in the Apple developer account (10 characters)."),
    teamId: appleId.describe("The team id of the account (10 characters)."),
    bundleId: z
      .string()
      .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/)
      .max(155)
      .describe("The app's bundle id: the APNs topic."),
    p8: z
      .string()
      .min(1)
      .max(8192)
      .describe("The `.p8` key file's content (PEM). Stored sealed, never returned."),
  })
  .meta({ id: "ApnsCredentialInput" });

export const fcmCredentialInputSchema = z
  .object({
    serviceAccount: z
      .union([z.string().max(65536), z.record(z.string(), z.unknown())])
      .describe(
        "The service account JSON of the customer's Firebase project, as an object or its text. Stored sealed, never returned.",
      ),
    googleServices: z
      .union([z.string().max(65536), z.record(z.string(), z.unknown())])
      .optional()
      .describe(
        "The `google-services.json` of the Android app in that Firebase project, as an object or its text: the client an Android build needs to register for push. It must name the event's Android application id and the service account's project. Left out: the one stored for the same project and application id stays.",
      ),
  })
  .meta({ id: "FcmCredentialInput" });

const configured = z.object({
  updatedAt: z.string(),
  /** False when the value was sealed under another key: it has to be entered again. */
  readable: z
    .boolean()
    .describe(
      "False when it was sealed under a key no longer in the install's secrets keyring (`ODEON_SECRETS_KEY`, `ODEON_SECRETS_KEY_PREVIOUS`): enter it again.",
    ),
});

export const pushCredentialsSchema = z
  .object({
    eventId: uuid,
    ios: configured
      .extend({ keyId: z.string(), teamId: z.string(), bundleId: z.string() })
      .nullable(),
    android: configured
      .extend({
        projectId: z.string(),
        clientEmail: z.string(),
        appId: z
          .string()
          .nullable()
          .describe(
            "The Firebase app id of the stored `google-services.json`. Null: none is stored, and Android builds get no push.",
          ),
      })
      .nullable(),
  })
  .meta({ id: "PushCredentials" });
export type PushCredentials = z.infer<typeof pushCredentialsSchema>;

/** The additional data a credential is sealed with. */
const contextOf = (orgId: string, eventId: string, platform: PushPlatform) =>
  `push:${orgId}:${eventId}:${platform}`;

function invalidCredential(field: string): ServiceError {
  return new ServiceError("invalid_credential", 422, { field });
}

/** The PEM key, when it is an EC P-256 private key (an APNs `.p8`). */
function checkP8(pem: string): void {
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      throw invalidCredential("p8");
    }
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    throw invalidCredential("p8");
  }
}

/** The public parts an audit entry names: not the Firebase API key, which an app carries but a log need not. */
function auditParts(pub: Record<string, string>): Record<string, string> {
  const { apiKey: _apiKey, ...rest } = pub;
  return rest;
}

/** The public parts of an Android credential that hold its Firebase client. */
const FIREBASE_PARTS = [
  "packageName",
  "appId",
  "apiKey",
  "projectNumber",
  "storageBucket",
] as const;

/**
 * The Firebase client of `packageName` in a `google-services.json` of `projectId`, as the public
 * parts stored beside the service account. Nothing in it is secret: the app carries all of it.
 */
function parseGoogleServices(
  raw: string | Record<string, unknown>,
  packageName: string | null,
  projectId: string,
): Record<string, string> {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      throw invalidCredential("googleServices");
    }
  }
  const gs = z
    .object({
      project_info: z.object({
        project_number: z.string(),
        project_id: z.string(),
        storage_bucket: z.string().optional(),
      }),
      client: z.array(
        z.object({
          client_info: z.object({
            mobilesdk_app_id: z.string(),
            android_client_info: z.object({ package_name: z.string() }).optional(),
          }),
          api_key: z.array(z.object({ current_key: z.string() })).min(1),
        }),
      ),
    })
    .safeParse(v);
  if (!gs.success) {
    const field = gs.error.issues[0]?.path.map(String).join(".");
    throw invalidCredential(field ? `googleServices.${field}` : "googleServices");
  }
  // The file of another project would register phones the service account cannot send to.
  if (gs.data.project_info.project_id !== projectId) {
    throw invalidCredential("googleServices.project_info.project_id");
  }
  const client = gs.data.client.find(
    (c) => c.client_info.android_client_info?.package_name === packageName,
  );
  // The file names no client for the event's Android application id (or the event has none yet).
  if (!packageName || !client) throw invalidCredential("googleServices.client");
  const firebase = androidFirebaseSchema.safeParse({
    appId: client.client_info.mobilesdk_app_id,
    apiKey: client.api_key[0]!.current_key,
    projectId,
    projectNumber: gs.data.project_info.project_number,
    ...(gs.data.project_info.storage_bucket
      ? { storageBucket: gs.data.project_info.storage_bucket }
      : {}),
  });
  if (!firebase.success) {
    throw invalidCredential(`googleServices.${firebase.error.issues[0]?.path.join(".")}`);
  }
  const { projectId: _project, ...parts } = firebase.data;
  return { packageName, ...parts };
}

/**
 * The Firebase client an Android build of `packageName` gets, from the event's push credential:
 * null when none is stored, or the stored one is of another application id.
 */
export async function androidFirebaseOf(
  tx: Tx,
  eventId: string,
  packageName: string,
): Promise<AndroidFirebase | null> {
  const [row] = (
    await tx.execute(sql`
      SELECT public FROM push_credentials WHERE event_id = ${eventId} AND platform = 'android'`)
  ).rows as { public: Record<string, string> }[];
  const p = row?.public;
  if (!p?.appId || p.packageName !== packageName) return null;
  const firebase = androidFirebaseSchema.safeParse({
    appId: p.appId,
    apiKey: p.apiKey,
    projectId: p.projectId,
    projectNumber: p.projectNumber,
    ...(p.storageBucket ? { storageBucket: p.storageBucket } : {}),
  });
  return firebase.success ? firebase.data : null;
}

/**
 * A Google service account's JSON key (the text or the object), checked, with all its keys: a
 * project, a client address and an RSA private key. 422 `invalid_credential` on `serviceAccount`.
 */
export function checkServiceAccount(raw: unknown) {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      throw invalidCredential("serviceAccount");
    }
  }
  const sa = z
    .object({
      type: z.literal("service_account").optional(),
      project_id: z.string().regex(/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/),
      client_email: z.email(),
      private_key: z.string().min(1).max(16384),
    })
    .loose()
    .safeParse(v);
  if (!sa.success) {
    const field = sa.error.issues[0]?.path.map(String).join(".");
    throw invalidCredential(field ? `serviceAccount.${field}` : "serviceAccount");
  }
  try {
    if (createPrivateKey(sa.data.private_key).asymmetricKeyType !== "rsa") {
      throw invalidCredential("serviceAccount.private_key");
    }
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    throw invalidCredential("serviceAccount.private_key");
  }
  return sa.data;
}

/** The parts of a service account the sender needs, checked. Its own `token_uri` is not used. */
function parseServiceAccount(raw: string | Record<string, unknown>): FcmCredential {
  const sa = checkServiceAccount(raw);
  return {
    platform: "android",
    projectId: sa.project_id,
    clientEmail: sa.client_email,
    privateKey: sa.private_key,
  };
}

interface CredentialRow {
  platform: PushPlatform;
  sealed: string;
  key_id: string;
  public: Record<string, string>;
  updated_at: string;
}

export interface PushCredentialService {
  get(ctx: CallerContext, eventId: string): Promise<PushCredentials>;
  put(
    ctx: CallerContext,
    eventId: string,
    platform: PushPlatform,
    input: unknown,
  ): Promise<PushCredentials>;
  remove(ctx: CallerContext, eventId: string, platform: PushPlatform): Promise<void>;
}

async function requireEvent(tx: Tx, eventId: string): Promise<void> {
  const found = uuid.safeParse(eventId).success
    ? (await tx.execute(sql`SELECT 1 FROM events WHERE id = ${eventId} AND deleted_at IS NULL`))
        .rows.length
    : 0;
  if (!found) throw new ServiceError("not_found", 404);
}

async function readCredentials(tx: Tx, box: SecretBox, eventId: string): Promise<PushCredentials> {
  const rows = (
    await tx.execute(sql`
      SELECT platform, sealed, key_id, public, ${isoSql("updated_at")} AS updated_at
      FROM push_credentials WHERE event_id = ${eventId}`)
  ).rows as unknown as CredentialRow[];
  const out: PushCredentials = { eventId, ios: null, android: null };
  for (const r of rows) {
    const common = { updatedAt: trimInstant(r.updated_at), readable: box.opens(r.key_id) };
    if (r.platform === "ios") {
      out.ios = {
        ...common,
        keyId: r.public.keyId ?? "",
        teamId: r.public.teamId ?? "",
        bundleId: r.public.bundleId ?? "",
      };
    } else {
      out.android = {
        ...common,
        projectId: r.public.projectId ?? "",
        clientEmail: r.public.clientEmail ?? "",
        appId: r.public.appId ?? null,
      };
    }
  }
  return out;
}

export function createPushCredentialService(db: Db, box: SecretBox): PushCredentialService {
  return {
    get(ctx, eventId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          await requireEvent(tx, eventId);
          return readCredentials(tx, box, eventId);
        },
        "settings:manage",
      );
    },

    put(ctx, eventId, platform, input) {
      let secret: string;
      let pub: Record<string, string>;
      let googleServices: string | Record<string, unknown> | undefined;
      if (platform === "ios") {
        const a = apnsCredentialInputSchema.safeParse(input);
        if (!a.success)
          throw invalidCredential(a.error.issues[0]?.path.map(String).join(".") ?? "");
        checkP8(a.data.p8);
        secret = a.data.p8;
        pub = { keyId: a.data.keyId, teamId: a.data.teamId, bundleId: a.data.bundleId };
      } else {
        const f = fcmCredentialInputSchema.safeParse(input);
        if (!f.success) throw invalidCredential("serviceAccount");
        const sa = parseServiceAccount(f.data.serviceAccount);
        secret = sa.privateKey;
        pub = { projectId: sa.projectId, clientEmail: sa.clientEmail };
        googleServices = f.data.googleServices;
      }
      return runWrite(db, ctx, "credentials:manage", async (w) => {
        await requireEvent(w.tx, eventId);
        // Removing a credential stays allowed while the app is off: it may have leaked.
        await assertProduct(w.tx, eventId, "app");
        if (platform === "android") {
          const [found] = (
            await w.tx.execute(sql`
              SELECT i.android_application_id AS package_name, c.public
              FROM events e
              LEFT JOIN app_identities i ON i.event_id = e.id
              LEFT JOIN push_credentials c ON c.event_id = e.id AND c.platform = 'android'
              WHERE e.id = ${eventId}`)
          ).rows as { package_name: string | null; public: Record<string, string> | null }[];
          const packageName = found?.package_name ?? null;
          const stored = found?.public;
          if (googleServices !== undefined) {
            pub = { ...pub, ...parseGoogleServices(googleServices, packageName, pub.projectId!) };
          } else if (
            stored?.appId &&
            stored.projectId === pub.projectId &&
            stored.packageName === packageName
          ) {
            // A new key of the same project: the app's Firebase client stays.
            for (const k of FIREBASE_PARTS) if (stored[k]) pub[k] = stored[k];
          }
        }
        const sealed = box.seal(secret, contextOf(ctx.orgId, eventId, platform));
        await w.tx.execute(sql`
          INSERT INTO push_credentials (org_id, event_id, platform, sealed, key_id, public,
            updated_by)
          VALUES (${ctx.orgId}, ${eventId}, ${platform}, ${sealed}, ${box.keyId},
            ${JSON.stringify(pub)}::jsonb, ${ctx.userId})
          ON CONFLICT (org_id, event_id, platform) DO UPDATE SET sealed = excluded.sealed,
            key_id = excluded.key_id, public = excluded.public, updated_by = excluded.updated_by,
            updated_at = now()`);
        // The public parts only: never the key.
        w.audit({
          action: "push_credentials.update",
          entityType: "event",
          entityId: eventId,
          summary: { platform, ...auditParts(pub) },
        });
        return readCredentials(w.tx, box, eventId);
      });
    },

    async remove(ctx, eventId, platform) {
      await runWrite(db, ctx, "credentials:manage", async (w) => {
        await requireEvent(w.tx, eventId);
        const r = await w.tx.execute(sql`
          DELETE FROM push_credentials WHERE event_id = ${eventId} AND platform = ${platform}`);
        if (!r.rowCount) throw new ServiceError("not_found", 404);
        w.audit({
          action: "push_credentials.delete",
          entityType: "event",
          entityId: eventId,
          summary: { platform },
        });
      });
    },
  };
}

/** A credential as the sender gets it: opened, or why not. */
export type OpenedCredential = PushCredential | "missing" | "unreadable";

/** The event's credentials, opened for sending, in the transaction's organization. */
export async function openCredentials(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  eventId: string,
): Promise<Record<PushPlatform, OpenedCredential>> {
  const rows = (
    await tx.execute(sql`
      SELECT platform, sealed, key_id, public, ${isoSql("updated_at")} AS updated_at
      FROM push_credentials WHERE event_id = ${eventId}`)
  ).rows as unknown as CredentialRow[];
  const out: Record<PushPlatform, OpenedCredential> = { ios: "missing", android: "missing" };
  for (const r of rows) {
    const secret = box.open(r.sealed, contextOf(orgId, eventId, r.platform));
    if (secret === null) {
      out[r.platform] = "unreadable";
    } else if (r.platform === "ios") {
      out.ios = {
        platform: "ios",
        keyId: r.public.keyId ?? "",
        teamId: r.public.teamId ?? "",
        bundleId: r.public.bundleId ?? "",
        p8: secret,
      } satisfies ApnsCredential;
    } else {
      out.android = {
        platform: "android",
        projectId: r.public.projectId ?? "",
        clientEmail: r.public.clientEmail ?? "",
        privateKey: secret,
      } satisfies FcmCredential;
    }
  }
  return out;
}

/** Opens the credentials of an event in its organization (a test send, outside a write). */
export function openEventCredentials(db: Db, box: SecretBox, orgId: string, eventId: string) {
  return withOrg(db, orgId, (tx) => openCredentials(tx, box, orgId, eventId));
}
