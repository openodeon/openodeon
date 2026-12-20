/**
 * An event's native apps: their identity and store configuration, and the store
 * accounts' credentials.
 *
 * The identity is read with `content:read` and changed with `settings:manage`. Its ring is set by
 * the operator of the install (`setRing`), not by the organization.
 *
 * Credentials are sealed (secrets.ts) with the organization, event and kind as additional data and
 * never leave the server except to the agent of a build that needs them (agent.ts): the API is
 * write-only for them, reads answer what identifies them, and neither the log nor the audit
 * log gets a secret part. They need `settings:manage`, which no token holds, so MCP and API
 * clients never reach them. The same mechanism and shape as push credentials.
 *
 * One of them is not entered by a person unless they want to: the Apple distribution certificate
 * (`apple_dist_cert`). The agent of the first real iOS build makes it with the App Store Connect
 * key and stores it (`storeAgentDistCert`), and later builds sign with it. Apple allows a team
 * only a few, and a build machine that keeps nothing would otherwise make one per build. For the
 * same reason an event's first build takes the certificate another event of the organization on
 * the same Apple team already has (`adoptTeamDistCert`).
 *
 * The identity also says where the app's https links live (`appLink`): the link to
 * share, the hosts and path a build started now would claim, and those the latest uploaded build
 * of each platform claims. A store is marked listed only while the id that store knows the app by
 * is set: clearing the id clears the mark.
 */
import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import type { Db, Tx } from "@openodeon/db";
import {
  APP_RINGS,
  type AppRing,
  BUILD_PLATFORMS,
  type BuildPlatform,
  PLATFORM_CREDENTIALS,
  STORE_CREDENTIAL_KINDS,
  type StoreCredentialKind,
  uuid,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import type { SecretBox } from "../secrets.ts";
import { appLinkAddress, eventApiAddress, type AppLinkOptions } from "../app-links/address.ts";
import { pgArray } from "../resources/store.ts";
import { isoSql, trimInstant } from "../time.ts";
import { runRead, runWrite } from "../write/path.ts";
import { assertProduct } from "../products/index.ts";
import { checkServiceAccount } from "../push/credentials.ts";
import {
  agentDistCertInputSchema,
  androidUploadKeyInputSchema,
  appIdentityInputSchema,
  appleDistCertInputSchema,
  ascApiKeyInputSchema,
  playServiceAccountInputSchema,
  type AppIdentity,
  type StoreCredentials,
} from "./schemas.ts";

/** The additional data a credential is sealed with. */
export const credentialContext = (orgId: string, eventId: string, kind: StoreCredentialKind) =>
  `build:${orgId}:${eventId}:${kind}`;

interface IdentityRow {
  ios_bundle_id: string | null;
  android_application_id: string | null;
  display_name: Record<string, string>;
  url_scheme: string | null;
  version: string;
  apple_team_id: string | null;
  asc_app_id: string | null;
  ring: AppRing;
  ios_store_listed: boolean;
  android_store_listed: boolean;
  android_cert_fingerprints: string[];
  updated_at: string;
}

const IDENTITY_COLUMNS: Record<string, string> = {
  iosBundleId: "ios_bundle_id",
  androidApplicationId: "android_application_id",
  displayName: "display_name",
  urlScheme: "url_scheme",
  appleTeamId: "apple_team_id",
  ascAppId: "asc_app_id",
  iosStoreListed: "ios_store_listed",
  androidStoreListed: "android_store_listed",
  androidCertFingerprints: "android_cert_fingerprints",
};

/** The event's default locale; `not_found` for an unknown or deleted event. */
export async function requireEvent(tx: Tx, eventId: string): Promise<{ defaultLocale: string }> {
  const rows = uuid.safeParse(eventId).success
    ? ((
        await tx.execute(
          sql`SELECT default_locale FROM events WHERE id = ${eventId} AND deleted_at IS NULL`,
        )
      ).rows as { default_locale: string }[])
    : [];
  if (!rows[0]) throw new ServiceError("not_found", 404);
  return { defaultLocale: rows[0].default_locale };
}

/** The identity's row; `lock` holds it until the transaction ends (`FOR UPDATE`). */
export async function readIdentityRow(
  tx: Tx,
  eventId: string,
  lock = false,
): Promise<IdentityRow | null> {
  const [row] = (
    await tx.execute(sql`
      SELECT ios_bundle_id, android_application_id, display_name, url_scheme, version, apple_team_id, asc_app_id,
        ring, ios_store_listed, android_store_listed, android_cert_fingerprints,
        ${isoSql("updated_at")} AS updated_at
      FROM app_identities WHERE event_id = ${eventId} ${lock ? sql`FOR UPDATE` : sql``}`)
  ).rows as unknown as IdentityRow[];
  return row ?? null;
}

/** The icon and launch screen of an event's app, from its app document. */
export interface AppMedia {
  iconId: string | null;
  splashId: string | null;
  /** The launch screen's background; null: the shell's own. */
  splashColor: string | null;
  /** The live version they come from; null when the app is not published (the draft's). */
  version: number | null;
}

/**
 * The icon, launch image and launch background a build embeds: those of the live version of the app document, which
 * is what the bundled snapshot is compiled from, else those of the draft.
 */
export async function readAppMedia(tx: Tx, eventId: string): Promise<AppMedia> {
  const [row] = (
    await tx.execute(sql`
      SELECT a.live_version, coalesce(v.body -> 'app', a.doc) AS doc
      FROM apps a
      LEFT JOIN app_versions v ON v.event_id = a.event_id AND v.version = a.live_version
      WHERE a.event_id = ${eventId}`)
  ).rows as {
    live_version: number | null;
    doc: { iconId?: string; splashEnabled?: boolean; splashId?: string; splashColor?: string };
  }[];
  // A launch screen turned off gives a build neither its image nor its background.
  const launch = row?.doc.splashEnabled === false ? undefined : row?.doc;
  return {
    iconId: row?.doc.iconId ?? null,
    splashId: launch?.splashId ?? null,
    splashColor: launch?.splashColor ?? null,
    version: row?.live_version ?? null,
  };
}

interface CredentialRow {
  kind: StoreCredentialKind;
  sealed: string;
  key_id: string;
  public: Record<string, string>;
  updated_at: string;
}

async function credentialRows(tx: Tx, eventId: string): Promise<CredentialRow[]> {
  return (
    await tx.execute(sql`
      SELECT kind, sealed, key_id, public, ${isoSql("updated_at")} AS updated_at
      FROM app_store_credentials WHERE event_id = ${eventId} ORDER BY kind`)
  ).rows as unknown as CredentialRow[];
}

/** What a real build of each platform still lacks. A dry run needs only the app id and the name. */
function missingFor(
  row: IdentityRow | null,
  media: AppMedia,
  defaultLocale: string,
  creds: CredentialRow[],
  box: SecretBox,
): AppIdentity["missing"] {
  const readable = new Set(creds.filter((c) => box.opens(c.key_id)).map((c) => c.kind));
  const out = (platform: BuildPlatform): string[] => {
    const m: string[] = [];
    if (platform === "ios" && !row?.ios_bundle_id) m.push("iosBundleId");
    if (platform === "android" && !row?.android_application_id) m.push("androidApplicationId");
    if (!row?.display_name[defaultLocale]) m.push("displayName");
    if (!media.iconId) m.push("icon");
    if (platform === "ios" && !row?.apple_team_id) m.push("appleTeamId");
    for (const k of PLATFORM_CREDENTIALS[platform]) {
      if (!readable.has(k)) m.push(`credentials.${k}`);
    }
    return m;
  };
  return { ios: out("ios"), android: out("android") };
}

/** Whether an event has an app: its identity names an iOS bundle id or an Android application id. */
const hasApp = (row: Pick<IdentityRow, "ios_bundle_id" | "android_application_id"> | null) =>
  !!(row?.ios_bundle_id || row?.android_application_id);

/** The `linkHosts` of the latest uploaded build of each platform, null for one without. */
async function claimedHosts(tx: Tx, eventId: string): Promise<AppIdentity["appLink"]["claimed"]> {
  const rows = (
    await tx.execute(sql`
      SELECT DISTINCT ON (platform) platform, manifest -> 'linkHosts' AS hosts FROM builds
      WHERE event_id = ${eventId} AND state = 'uploaded'
      ORDER BY platform, finished_at DESC NULLS LAST, created_at DESC`)
  ).rows as { platform: BuildPlatform; hosts: string[] | null }[];
  const of = (p: BuildPlatform) => rows.find((r) => r.platform === p)?.hosts ?? null;
  return { ios: of("ios"), android: of("android") };
}

/** The API address a build started now freezes, and the one each platform's latest upload has. */
async function apiOf(tx: Tx, links: AppLinkOptions, eventId: string): Promise<AppIdentity["api"]> {
  const now = await eventApiAddress(tx, links, eventId);
  const rows = (
    await tx.execute(sql`
      SELECT DISTINCT ON (platform) platform, manifest -> 'api' ->> 'baseUrl' AS url FROM builds
      WHERE event_id = ${eventId} AND state = 'uploaded'
      ORDER BY platform, finished_at DESC NULLS LAST, created_at DESC`)
  ).rows as { platform: BuildPlatform; url: string | null }[];
  const of = (p: BuildPlatform) => rows.find((r) => r.platform === p)?.url ?? null;
  return { ...now, built: { ios: of("ios"), android: of("android") } };
}

async function appLinkOf(
  tx: Tx,
  links: AppLinkOptions,
  eventId: string,
  row: IdentityRow | null,
): Promise<AppIdentity["appLink"]> {
  const address = await appLinkAddress(tx, links, eventId);
  return {
    url: hasApp(row) ? address.url : null,
    hosts: address.hosts,
    path: address.path,
    claimed: await claimedHosts(tx, eventId),
  };
}

/**
 * The store version a build started now gets: the identity's (`1.0.0` at first), or the next one
 * (`1.0.1`) once that version was sent for store review. A store takes a version for review once;
 * the builds of both platforms started after it share the next.
 */
export async function upcomingVersion(tx: Tx, eventId: string, current: string): Promise<string> {
  const [sent] = (
    await tx.execute(sql`
      SELECT 1 FROM builds
      WHERE event_id = ${eventId} AND target = 'store' AND version = ${current}
        AND state IN ('requested', 'claimed', 'building', 'uploaded')
      LIMIT 1`)
  ).rows;
  if (!sent) return current;
  const [major, minor, patch] = current.split(".").map(Number) as [number, number, number];
  return `${major}.${minor}.${patch + 1}`;
}

function identityOf(
  eventId: string,
  row: IdentityRow | null,
  media: AppMedia,
  missing: AppIdentity["missing"],
  appLink: AppIdentity["appLink"],
  api: AppIdentity["api"],
  version: string,
): AppIdentity {
  return {
    eventId,
    iosBundleId: row?.ios_bundle_id ?? null,
    androidApplicationId: row?.android_application_id ?? null,
    displayName: row?.display_name ?? {},
    urlScheme: row?.url_scheme ?? null,
    iconId: media.iconId,
    splashId: media.splashId,
    appVersion: media.version,
    splashColor: media.splashColor,
    version,
    appleTeamId: row?.apple_team_id ?? null,
    ascAppId: row?.asc_app_id ?? null,
    iosStoreListed: row?.ios_store_listed ?? false,
    androidStoreListed: row?.android_store_listed ?? false,
    androidCertFingerprints: row?.android_cert_fingerprints ?? [],
    ring: row?.ring ?? "general",
    updatedAt: row ? trimInstant(row.updated_at) : null,
    missing,
    appLink,
    api,
  };
}

async function readIdentity(
  tx: Tx,
  box: SecretBox,
  links: AppLinkOptions,
  eventId: string,
): Promise<AppIdentity> {
  const { defaultLocale } = await requireEvent(tx, eventId);
  const row = await readIdentityRow(tx, eventId);
  const media = await readAppMedia(tx, eventId);
  return identityOf(
    eventId,
    row,
    media,
    missingFor(row, media, defaultLocale, await credentialRows(tx, eventId), box),
    await appLinkOf(tx, links, eventId, row),
    await apiOf(tx, links, eventId),
    await upcomingVersion(tx, eventId, row?.version ?? "1.0.0"),
  );
}

/**
 * The fields a patch writes, with the store marks it clears: removing `ascAppId` or the Android
 * application id unmarks that store. Refuses (`400 invalid_body` naming the mark) a store marked
 * listed without its id, after the patch.
 */
function withListings(row: IdentityRow | null, fields: [string, unknown][]): [string, unknown][] {
  const patch = new Map(fields);
  const after = <T>(key: string, current: T): T =>
    patch.has(key) ? (patch.get(key) as T) : current;
  const stores = [
    { listed: "iosStoreListed", id: "ascAppId", now: [row?.ios_store_listed, row?.asc_app_id] },
    {
      listed: "androidStoreListed",
      id: "androidApplicationId",
      now: [row?.android_store_listed, row?.android_application_id],
    },
  ] as const;
  for (const s of stores) {
    const id = after(s.id, s.now[1] ?? null);
    if (id !== null) continue;
    if (patch.get(s.listed) === true) {
      throw new ServiceError("invalid_body", 400, { field: s.listed });
    }
    if (after(s.listed, s.now[0] ?? false)) patch.set(s.listed, false);
  }
  return [...patch];
}

function readCredentials(rows: CredentialRow[], box: SecretBox, eventId: string): StoreCredentials {
  const out: StoreCredentials = {
    eventId,
    ascApiKey: null,
    androidUploadKey: null,
    playServiceAccount: null,
    appleDistCert: null,
  };
  for (const r of rows) {
    const common = { updatedAt: trimInstant(r.updated_at), readable: box.opens(r.key_id) };
    if (r.kind === "asc_api_key") {
      out.ascApiKey = { ...common, issuerId: r.public.issuerId ?? "", keyId: r.public.keyId ?? "" };
    } else if (r.kind === "android_upload_key") {
      out.androidUploadKey = {
        ...common,
        source: r.public.source === "agent" ? "agent" : "upload",
        keyAlias: r.public.keyAlias ?? "",
        keystoreSha256: r.public.keystoreSha256 ?? "",
      };
    } else if (r.kind === "play_service_account") {
      out.playServiceAccount = {
        ...common,
        projectId: r.public.projectId ?? "",
        clientEmail: r.public.clientEmail ?? "",
      };
    } else {
      out.appleDistCert = {
        ...common,
        source: r.public.source === "agent" ? "agent" : "upload",
        name: r.public.name ?? null,
        serial: r.public.serial ?? null,
        expiresAt: r.public.expiresAt ?? null,
        fileSha256: r.public.fileSha256 ?? null,
      };
    }
  }
  return out;
}

function invalidCredential(field: string): ServiceError {
  return new ServiceError("invalid_credential", 422, { field });
}

const firstPath = (e: z.ZodError) => e.issues[0]?.path.map(String).join(".") ?? "";

/** The secret and the parts shown back, checked. Nothing here is logged. */
function parseCredential(
  kind: StoreCredentialKind,
  input: unknown,
): { secret: string; pub: Record<string, string> } {
  if (kind === "asc_api_key") {
    const a = ascApiKeyInputSchema.safeParse(input);
    if (!a.success) throw invalidCredential(firstPath(a.error));
    try {
      const key = createPrivateKey(a.data.p8);
      if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
        throw invalidCredential("p8");
      }
    } catch (err) {
      if (err instanceof ServiceError) throw err;
      throw invalidCredential("p8");
    }
    return { secret: a.data.p8, pub: { issuerId: a.data.issuerId, keyId: a.data.keyId } };
  }
  if (kind === "android_upload_key") {
    const a = androidUploadKeyInputSchema.safeParse(input);
    if (!a.success) throw invalidCredential(firstPath(a.error));
    const bytes = Buffer.from(a.data.keystore, "base64");
    if (bytes.length < 32) throw invalidCredential("keystore");
    return {
      secret: JSON.stringify({
        keystore: a.data.keystore,
        storePassword: a.data.storePassword,
        keyPassword: a.data.keyPassword,
      }),
      pub: {
        keyAlias: a.data.keyAlias,
        keystoreSha256: createHash("sha256").update(bytes).digest("hex"),
      },
    };
  }
  if (kind === "apple_dist_cert") {
    const a = appleDistCertInputSchema.safeParse(input);
    if (!a.success) throw invalidCredential(firstPath(a.error));
    const bytes = Buffer.from(a.data.p12, "base64");
    // A PKCS#12 file is a DER sequence. What it holds is not read here: the build that imports
    // it into its keychain is what says whether the password opens it.
    if (bytes.length < 32 || bytes[0] !== 0x30) throw invalidCredential("p12");
    return {
      secret: JSON.stringify({ p12: a.data.p12, password: a.data.password }),
      pub: { source: "upload", fileSha256: createHash("sha256").update(bytes).digest("hex") },
    };
  }
  const f = playServiceAccountInputSchema.safeParse(input);
  if (!f.success) throw invalidCredential("serviceAccount");
  const sa = checkServiceAccount(f.data.serviceAccount);
  return {
    secret: JSON.stringify(sa),
    pub: { projectId: sa.project_id, clientEmail: sa.client_email },
  };
}

/** Seals a credential and stores it in place of the event's one of that kind. */
async function writeCredential(
  tx: Tx,
  box: SecretBox,
  at: { orgId: string; eventId: string; userId: string | null },
  kind: StoreCredentialKind,
  secret: string,
  pub: Record<string, string>,
): Promise<void> {
  const sealed = box.seal(secret, credentialContext(at.orgId, at.eventId, kind));
  await tx.execute(sql`
    INSERT INTO app_store_credentials (org_id, event_id, kind, sealed, key_id, public,
      updated_by)
    VALUES (${at.orgId}, ${at.eventId}, ${kind}, ${sealed}, ${box.keyId},
      ${JSON.stringify(pub)}::jsonb, ${at.userId})
    ON CONFLICT (org_id, event_id, kind) DO UPDATE SET sealed = excluded.sealed,
      key_id = excluded.key_id, public = excluded.public, updated_by = excluded.updated_by,
      updated_at = now()`);
}

/**
 * Stores the upload keystore a build made, for an event that has none: the build signed nothing
 * with it yet, so an event that got one meanwhile keeps its own (`409 upload_key_exists`, and the
 * build signs with that one). Answers what identifies it, for the audit log.
 */
export async function storeAgentUploadKey(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  eventId: string,
  input: unknown,
): Promise<Record<string, string>> {
  const { secret, pub } = parseCredential("android_upload_key", input);
  // Two builds of an event that both found none wait for each other here.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`upload_key:${eventId}`}, 0))`,
  );
  if ((await credentialRows(tx, eventId)).some((r) => r.kind === "android_upload_key")) {
    throw new ServiceError("upload_key_exists", 409);
  }
  const made = { ...pub, source: "agent" };
  await writeCredential(
    tx,
    box,
    { orgId, eventId, userId: null },
    "android_upload_key",
    secret,
    made,
  );
  return made;
}

/**
 * Stores the distribution certificate a build made, in place of the event's: the certificate
 * and the private key it was made for (`422 invalid_credential` when they do not go together).
 * Answers what identifies it, for the audit log.
 */
export async function storeAgentDistCert(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  eventId: string,
  input: unknown,
): Promise<Record<string, string>> {
  const a = agentDistCertInputSchema.safeParse(input);
  if (!a.success) throw invalidCredential(firstPath(a.error));
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(Buffer.from(a.data.certificate, "base64"));
  } catch {
    throw invalidCredential("certificate");
  }
  try {
    if (!cert.checkPrivateKey(createPrivateKey(a.data.privateKey))) {
      throw invalidCredential("privateKey");
    }
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    throw invalidCredential("privateKey");
  }
  const pub = {
    source: "agent",
    name: /(?:^|\n)CN=([^\n]+)/.exec(cert.subject)?.[1] ?? "",
    serial: cert.serialNumber,
    expiresAt: new Date(cert.validTo).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
  await writeCredential(
    tx,
    box,
    { orgId, eventId, userId: null },
    "apple_dist_cert",
    JSON.stringify({ privateKey: a.data.privateKey, certificate: a.data.certificate }),
    pub,
  );
  return pub;
}

/**
 * Gives an event without a distribution certificate the one another event of its organization
 * holds for the same Apple team, sealed again for this event: the most recently stored one that
 * can still be opened. Apple counts certificates per team, so events of one team share one
 * rather than each make their own. Answers the event it came from, or null when the event has
 * one already, names no team, or no other event has one.
 */
export async function adoptTeamDistCert(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  eventId: string,
): Promise<string | null> {
  const rows = (
    await tx.execute(sql`
      SELECT c.event_id, c.sealed, c.key_id, c.public
      FROM app_identities mine
      JOIN app_identities other ON other.org_id = mine.org_id
        AND other.apple_team_id = mine.apple_team_id AND other.event_id <> mine.event_id
      JOIN app_store_credentials c ON c.event_id = other.event_id AND c.kind = 'apple_dist_cert'
      WHERE mine.event_id = ${eventId} AND mine.apple_team_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM app_store_credentials own
          WHERE own.event_id = mine.event_id AND own.kind = 'apple_dist_cert')
      ORDER BY c.updated_at DESC`)
  ).rows as { event_id: string; sealed: string; key_id: string; public: Record<string, string> }[];
  for (const r of rows) {
    const secret = box.open(r.sealed, credentialContext(orgId, r.event_id, "apple_dist_cert"));
    if (secret === null) continue;
    await writeCredential(
      tx,
      box,
      { orgId, eventId, userId: null },
      "apple_dist_cert",
      secret,
      r.public,
    );
    return r.event_id;
  }
  return null;
}

export interface AppIdentityService {
  getIdentity(ctx: CallerContext, eventId: string): Promise<AppIdentity>;
  updateIdentity(ctx: CallerContext, eventId: string, input: unknown): Promise<AppIdentity>;
  getCredentials(ctx: CallerContext, eventId: string): Promise<StoreCredentials>;
  putCredential(
    ctx: CallerContext,
    eventId: string,
    kind: StoreCredentialKind,
    input: unknown,
  ): Promise<StoreCredentials>;
  removeCredential(ctx: CallerContext, eventId: string, kind: StoreCredentialKind): Promise<void>;
  /**
   * Registers the event's iOS bundle id in the Apple developer account of its App Store Connect
   * API key, unless Apple has it already, with the capabilities the app is signed for. `409 build_incomplete` without a bundle id,
   * `409 credentials_missing` without the key, `502 apple_refused` with Apple's answer.
   */
  registerAppleBundleId(
    ctx: CallerContext,
    eventId: string,
  ): Promise<{ identifier: string; created: boolean }>;
}

/**
 * Registers `identifier` at Apple with an App Store Connect API key, with the capabilities an
 * event's app is signed for, which an identifier Apple already has gets too; says whether it
 * made the identifier.
 */
export type AppleBundleIdRegistrar = (
  key: { issuerId: string; keyId: string; p8: string },
  identifier: string,
) => Promise<{ created: boolean }>;

export function createAppIdentityService(
  db: Db,
  box: SecretBox,
  /** Where app links live; the API host form on `http://localhost` when absent. */
  links: AppLinkOptions = { baseDomain: null, baseUrl: "http://localhost" },
  /** The call to Apple that registers a bundle id. Without it none is registered from here. */
  registerBundleId?: AppleBundleIdRegistrar,
): AppIdentityService {
  return {
    async registerAppleBundleId(ctx, eventId) {
      const ready = await runRead(
        db,
        ctx,
        async (tx) => {
          await requireEvent(tx, eventId);
          await assertProduct(tx, eventId, "app");
          const identifier = (await readIdentityRow(tx, eventId))?.ios_bundle_id;
          if (!identifier) {
            throw new ServiceError("build_incomplete", 409, { missing: ["iosBundleId"] });
          }
          const [key] = await openStoreCredentials(tx, box, ctx.orgId, eventId, ["asc_api_key"]);
          return { identifier, key: key!.values };
        },
        "credentials:manage",
      );
      if (!registerBundleId) throw new ServiceError("apple_refused", 502, { status: 0 });
      // Outside a transaction: a call to Apple holds no row.
      const { created } = await registerBundleId(
        { issuerId: ready.key.issuerId!, keyId: ready.key.keyId!, p8: ready.key.p8! },
        ready.identifier,
      );
      if (created) {
        await runWrite(db, ctx, "credentials:manage", async (w) => {
          w.audit({
            action: "app_identity.register_bundle_id",
            entityType: "event",
            entityId: eventId,
            summary: { iosBundleId: ready.identifier },
          });
        });
      }
      return { identifier: ready.identifier, created };
    },

    getIdentity(ctx, eventId) {
      return runRead(db, ctx, (tx) => readIdentity(tx, box, links, eventId));
    },

    updateIdentity(ctx, eventId, input) {
      const patch = appIdentityInputSchema.safeParse(input);
      if (!patch.success) {
        throw new ServiceError("invalid_body", 400, { field: firstPath(patch.error) });
      }
      const given = Object.entries(patch.data).filter(([, v]) => v !== undefined);
      return runWrite(db, ctx, "settings:manage", async (w) => {
        await requireEvent(w.tx, eventId);
        if (given.length) await assertProduct(w.tx, eventId, "app");
        // The store marks are decided from the row as it is: concurrent writes of the identity
        // wait for each other, the event's first one included, which has no row to lock yet.
        if (given.length) {
          await w.tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`app_identity:${eventId}`}, 0))`,
          );
        }
        const row = given.length ? await readIdentityRow(w.tx, eventId, true) : null;
        const fields = given.length ? withListings(row, given) : [];
        if (fields.length) {
          const cols = fields.map(([k]) => sql.raw(IDENTITY_COLUMNS[k]!));
          const vals = fields.map(([k, v]) =>
            k === "displayName"
              ? sql`${JSON.stringify(v)}::jsonb`
              : k === "androidCertFingerprints"
                ? sql`${pgArray(v as string[])}::text[]`
                : sql`${v}`,
          );
          // An existing row is updated in place: an insert's row is checked against the table's
          // constraints before its conflict is, and alone it may not hold what a mark needs.
          if (row) {
            const sets = cols.map((col, i) => sql`${col} = ${vals[i]!}`);
            await w.tx.execute(sql`
              UPDATE app_identities SET ${sql.join(sets, sql`, `)}, updated_by = ${ctx.userId},
                updated_at = now()
              WHERE event_id = ${eventId}`);
          } else {
            const sets = cols.map((col) => sql`${col} = excluded.${col}`);
            await w.tx.execute(sql`
              INSERT INTO app_identities (org_id, event_id, updated_by, ${sql.join(cols, sql`, `)})
              VALUES (${ctx.orgId}, ${eventId}, ${ctx.userId}, ${sql.join(vals, sql`, `)})
              ON CONFLICT (org_id, event_id) DO UPDATE SET ${sql.join(sets, sql`, `)},
                updated_by = excluded.updated_by, updated_at = now()`);
          }
          w.audit({
            action: "app_identity.update",
            entityType: "event",
            entityId: eventId,
            summary: Object.fromEntries(fields),
          });
        }
        return readIdentity(w.tx, box, links, eventId);
      });
    },

    getCredentials(ctx, eventId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          await requireEvent(tx, eventId);
          return readCredentials(await credentialRows(tx, eventId), box, eventId);
        },
        "settings:manage",
      );
    },

    putCredential(ctx, eventId, kind, input) {
      if (!(STORE_CREDENTIAL_KINDS as readonly string[]).includes(kind)) {
        throw new ServiceError("not_found", 404);
      }
      const { secret, pub } = parseCredential(kind, input);
      return runWrite(db, ctx, "credentials:manage", async (w) => {
        await requireEvent(w.tx, eventId);
        // Removing a credential stays allowed while the app is off: it may have leaked.
        await assertProduct(w.tx, eventId, "app");
        await writeCredential(
          w.tx,
          box,
          { orgId: ctx.orgId, eventId, userId: ctx.userId },
          kind,
          secret,
          pub,
        );
        // What identifies the credential, never the secret.
        w.audit({
          action: "store_credentials.update",
          entityType: "event",
          entityId: eventId,
          summary: { kind, ...pub },
        });
        return readCredentials(await credentialRows(w.tx, eventId), box, eventId);
      });
    },

    async removeCredential(ctx, eventId, kind) {
      await runWrite(db, ctx, "credentials:manage", async (w) => {
        await requireEvent(w.tx, eventId);
        const r = await w.tx.execute(sql`
          DELETE FROM app_store_credentials WHERE event_id = ${eventId} AND kind = ${kind}`);
        if (!r.rowCount) throw new ServiceError("not_found", 404);
        w.audit({
          action: "store_credentials.delete",
          entityType: "event",
          entityId: eventId,
          summary: { kind },
        });
      });
    },
  };
}

/**
 * Opened credentials of an event, for the agent of one build. Never logged. Every kind of `kinds`
 * must be there; those of `optional` are opened when they are.
 */
export async function openStoreCredentials(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  eventId: string,
  kinds: readonly StoreCredentialKind[],
  optional: readonly StoreCredentialKind[] = [],
): Promise<{ kind: StoreCredentialKind; values: Record<string, string> }[]> {
  const out: { kind: StoreCredentialKind; values: Record<string, string> }[] = [];
  for (const r of await credentialRows(tx, eventId)) {
    if (!kinds.includes(r.kind) && !optional.includes(r.kind)) continue;
    const secret = box.open(r.sealed, credentialContext(orgId, eventId, r.kind));
    if (secret === null) throw new ServiceError("credentials_unreadable", 409, { kind: r.kind });
    if (r.kind === "asc_api_key") out.push({ kind: r.kind, values: { ...r.public, p8: secret } });
    else if (r.kind === "android_upload_key" || r.kind === "apple_dist_cert") {
      out.push({ kind: r.kind, values: { ...r.public, ...JSON.parse(secret) } });
    } else {
      out.push({ kind: r.kind, values: { ...r.public, serviceAccount: secret } });
    }
  }
  for (const k of kinds) {
    if (!out.some((c) => c.kind === k))
      throw new ServiceError("credentials_missing", 409, { kind: k });
  }
  return out;
}

/** The credentials stored for an event, by kind, with when they last changed: the manifest's references. */
export async function credentialRefs(
  tx: Tx,
  box: SecretBox,
  eventId: string,
): Promise<Map<StoreCredentialKind, { updatedAt: string; readable: boolean }>> {
  return new Map(
    (await credentialRows(tx, eventId)).map((r) => [
      r.kind,
      { updatedAt: trimInstant(r.updated_at), readable: box.opens(r.key_id) },
    ]),
  );
}

/**
 * Sets the ring of an event's apps. The operator's decision: the caller is an instance admin acting
 * in the event's organization (`operatorCaller`), whether or not they are a member of it.
 */
export async function setAppRing(
  db: Db,
  ctx: CallerContext,
  eventId: string,
  ring: AppRing,
): Promise<void> {
  await runWrite(db, ctx, "settings:manage", async (w) => {
    await requireEvent(w.tx, eventId);
    await w.tx.execute(sql`
      INSERT INTO app_identities (org_id, event_id, ring, updated_by)
      VALUES (${ctx.orgId}, ${eventId}, ${ring}, ${ctx.userId})
      ON CONFLICT (org_id, event_id) DO UPDATE SET ring = excluded.ring, updated_at = now()`);
    w.audit({
      action: "app_identity.ring",
      entityType: "event",
      entityId: eventId,
      summary: { ring },
    });
  });
}

export const instanceAppSchema = z
  .object({
    orgId: z.string(),
    orgName: z.string(),
    eventId: uuid,
    eventName: z.string().describe("The event's name in its default locale."),
    ring: z.enum(APP_RINGS),
    platforms: z
      .array(z.enum(BUILD_PLATFORMS))
      .describe("The platforms the app has an id for: those a rollout builds."),
  })
  .meta({ id: "InstanceApp" });
export type InstanceApp = z.infer<typeof instanceAppSchema>;

/**
 * The apps of the install with their ring, by organization: every live event that has an app
 * identity. The operator's list: read for an instance admin, across organizations.
 */
export async function listInstanceApps(db: Db): Promise<InstanceApp[]> {
  const rows = (await db.execute(sql`SELECT * FROM odeon_instance_apps()`)).rows as {
    org_id: string;
    org_name: string;
    event_id: string;
    event_name: Record<string, string>;
    default_locale: string;
    ring: AppRing;
    ios_bundle_id: string | null;
    android_application_id: string | null;
  }[];
  return rows.map((r) => ({
    orgId: r.org_id,
    orgName: r.org_name,
    eventId: r.event_id,
    eventName: r.event_name[r.default_locale] ?? Object.values(r.event_name)[0] ?? "",
    ring: r.ring,
    platforms: [
      ...(r.ios_bundle_id ? (["ios"] as const) : []),
      ...(r.android_application_id ? (["android"] as const) : []),
    ],
  }));
}

/** The organization of a live event, found across the install; `not_found` when none. */
export async function eventOrg(db: Db, eventId: string): Promise<string> {
  if (!uuid.safeParse(eventId).success) throw new ServiceError("not_found", 404);
  const [row] = (await db.execute(sql`SELECT org_id FROM odeon_public_event_by_id(${eventId})`))
    .rows as { org_id: string }[];
  if (!row) throw new ServiceError("not_found", 404);
  return row.org_id;
}
