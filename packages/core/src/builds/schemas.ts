/**
 * Input and output shapes of native app builds, shared by the `/v1` routes, the MCP tools
 * and the services. The manifest itself is in `@openodeon/schema` (`buildManifestSchema`).
 */
import {
  androidApplicationId,
  APP_LINK_HOSTS_MAX,
  APP_RINGS,
  appVersion,
  BUILD_PLATFORMS,
  BUILD_STATES,
  BUILD_TARGETS,
  iosBundleId,
  localeTag,
  REVIEW_STATUSES,
  urlScheme,
  uuid,
} from "@openodeon/schema";
import { z } from "zod";

const displayNames = z
  .record(localeTag, z.string().trim().min(1).max(30))
  .describe(
    "The name under the icon, `{ locale: name }`, at most 30 characters each. The event's default locale is required to start a build.",
  );

const PLAY_TRACKS = ["internal", "alpha", "beta", "production"] as const;

/** Signing certificates an Android app's links name at most (`assetlinks.json`). */
const ANDROID_CERT_FINGERPRINTS_MAX = 4;

/** A SHA-256 certificate fingerprint as Play Console shows it and `assetlinks.json` takes it. */
const androidCertFingerprint = z
  .string()
  .regex(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
  .describe("32 bytes as uppercase hex pairs joined by `:` (`14:6D:E9:...`).");

/** What an update of the identity may set; `null` removes an optional value. */
export const appIdentityInputSchema = z
  .object({
    iosBundleId: iosBundleId.nullable().optional().describe("The iOS app's bundle id."),
    androidApplicationId: androidApplicationId
      .nullable()
      .optional()
      .describe("The Android app's application id (its package name on Play)."),
    displayName: displayNames.optional(),
    urlScheme: urlScheme
      .nullable()
      .optional()
      .describe("The scheme links into the app open with (`myfest` for `myfest://`)."),
    version: appVersion
      .optional()
      .describe("The version builds get unless their request names one (`1.4.0`)."),
    appleTeamId: z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .nullable()
      .optional()
      .describe("The Apple developer team the iOS app belongs to."),
    ascAppId: z
      .string()
      .regex(/^[0-9]{1,20}$/)
      .nullable()
      .optional()
      .describe("The app's id in App Store Connect."),
    playTrack: z.enum(PLAY_TRACKS).optional().describe("The Play track builds go to."),
    iosStoreListed: z
      .boolean()
      .optional()
      .describe(
        "The App Store lists the app publicly: app links offer it. Needs `ascAppId`; removing that clears it.",
      ),
    androidStoreListed: z
      .boolean()
      .optional()
      .describe(
        "Google Play lists the app publicly: app links offer it. Needs `androidApplicationId`; removing that clears it.",
      ),
    androidCertFingerprints: z
      .array(androidCertFingerprint)
      .max(ANDROID_CERT_FINGERPRINTS_MAX)
      .refine((l) => new Set(l).size === l.length, { message: "duplicate" })
      .optional()
      .describe(
        "The SHA-256 fingerprints of the Android app's signing certificates, from Play Console (app signing). Without them `assetlinks.json` answers 404 and links open the page.",
      ),
  })
  .strict()
  .meta({ id: "AppIdentityInput" });

export const appIdentitySchema = z
  .object({
    eventId: uuid,
    iosBundleId: z.string().nullable(),
    androidApplicationId: z.string().nullable(),
    displayName: z.record(z.string(), z.string()),
    urlScheme: z.string().nullable(),
    iconId: uuid
      .nullable()
      .describe(
        "The icon: the app document's, in its live version, else in its draft. Changed with the app document.",
      ),
    splashId: uuid.nullable().describe("The launch image, from the app document like the icon."),
    appVersion: z
      .int()
      .nullable()
      .describe(
        "The live version of the app document a build would embed; null before the first publish.",
      ),
    splashColor: z
      .string()
      .nullable()
      .describe("The launch screen's background, from the app document like the icon."),
    version: z.string(),
    appleTeamId: z.string().nullable(),
    ascAppId: z.string().nullable(),
    playTrack: z.enum(PLAY_TRACKS),
    iosStoreListed: z.boolean(),
    androidStoreListed: z.boolean(),
    androidCertFingerprints: z.array(z.string()),
    ring: z
      .enum(APP_RINGS)
      .describe("The rollout ring of new app shells (set by the operator of the install)."),
    updatedAt: z.string().nullable().describe("Null until the identity is first saved."),
    missing: z
      .object({
        ios: z.array(z.string()),
        android: z.array(z.string()),
      })
      .describe(
        "What a real build of each platform still lacks (`iosBundleId`, `displayName`, `icon`, `appleTeamId`, `credentials.asc_api_key`, ...). A dry run needs only the app id and the name.",
      ),
    appLink: z
      .object({
        url: z
          .string()
          .nullable()
          .describe(
            "The link that opens the app, to share: on the canonical host. Null while the event has no app (neither bundle id nor application id).",
          ),
        hosts: z
          .array(z.string())
          .max(APP_LINK_HOSTS_MAX)
          .describe("The hosts a build started now would claim, the canonical one first."),
        path: z.string().describe("The path the links are under on those hosts."),
        claimed: z
          .object({
            ios: z.array(z.string()).nullable(),
            android: z.array(z.string()).nullable(),
          })
          .describe(
            "The hosts the latest uploaded build of each platform claims; null without one. A host added since opens the page until the next build is installed.",
          ),
      })
      .describe("The app's https links."),
    api: z
      .object({
        url: z
          .string()
          .describe(
            "The API address a build started now freezes into the app: `https://{domain}/_/api` on the event's verified primary custom domain, else the install's own.",
          ),
        onDomain: z
          .boolean()
          .describe(
            "The address is on the event's own domain, so the apps follow the organizer to another install with a DNS change. False: the apps keep the install's address, and only the install's moved answer sends them on after a move.",
          ),
        built: z
          .object({
            ios: z.string().nullable(),
            android: z.string().nullable(),
          })
          .describe(
            "The address the latest uploaded build of each platform has; null without one. An app moves to `url` by itself once it answers there.",
          ),
      })
      .describe("Where the app reaches the API."),
  })
  .meta({ id: "AppIdentity" });
export type AppIdentity = z.infer<typeof appIdentitySchema>;

// ---------------------------------------------------------------------------------------------
// Store credentials. Write-only: reads answer what identifies them, never the secret parts.
// ---------------------------------------------------------------------------------------------

export const ascApiKeyInputSchema = z
  .object({
    issuerId: uuid.describe("The issuer id shown with the account's API keys."),
    keyId: z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .describe("The key's id (10 characters)."),
    p8: z
      .string()
      .min(1)
      .max(8192)
      .describe("The `.p8` file's content (PEM). Stored sealed, never returned."),
  })
  .strict()
  .meta({ id: "AscApiKeyInput" });

export const androidUploadKeyInputSchema = z
  .object({
    keystore: z
      .base64()
      .max(87_400)
      .describe("The upload keystore file, base64. Stored sealed, never returned."),
    storePassword: z.string().min(1).max(512).describe("Stored sealed, never returned."),
    keyAlias: z.string().min(1).max(256),
    keyPassword: z.string().min(1).max(512).describe("Stored sealed, never returned."),
  })
  .strict()
  .meta({ id: "AndroidUploadKeyInput" });

export const playServiceAccountInputSchema = z
  .object({
    serviceAccount: z
      .union([z.string().max(65536), z.record(z.string(), z.unknown())])
      .describe(
        "The Google Cloud service account JSON with access to the Play Console, as an object or its text. Stored sealed, never returned.",
      ),
  })
  .strict()
  .meta({ id: "PlayServiceAccountInput" });

export const appleDistCertInputSchema = z
  .object({
    p12: z
      .base64()
      .min(1)
      .max(87_400)
      .describe(
        "An Apple Distribution certificate with its private key, as a `.p12` file, base64. Stored sealed, never returned.",
      ),
    password: z
      .string()
      .max(512)
      .describe("The password the `.p12` was exported with; empty for none. Stored sealed."),
  })
  .strict()
  .meta({ id: "AppleDistCertInput" });

/** What an agent stores of the certificate a build made: the build's own, checked against its key. */
export const agentDistCertInputSchema = z
  .object({
    privateKey: z.string().min(1).max(16_384).describe("The certificate's private key, PEM."),
    certificate: z.base64().min(1).max(16_384).describe("The certificate, DER, base64."),
  })
  .strict()
  .meta({ id: "AgentDistCertInput" });

const configured = z.object({
  updatedAt: z.string(),
  readable: z
    .boolean()
    .describe(
      "False when it was sealed under a key no longer in the install's secrets keyring (`ODEON_SECRETS_KEY`, `ODEON_SECRETS_KEY_PREVIOUS`): enter it again.",
    ),
});

export const storeCredentialsSchema = z
  .object({
    eventId: uuid,
    ascApiKey: configured.extend({ issuerId: z.string(), keyId: z.string() }).nullable(),
    androidUploadKey: configured
      .extend({
        source: z
          .enum(["agent", "upload"])
          .describe("`agent`: a build made it and stored it. `upload`: a person stored their own."),
        keyAlias: z.string(),
        keystoreSha256: z.string().describe("The sha256 of the keystore file, to recognize it."),
      })
      .nullable(),
    playServiceAccount: configured
      .extend({ projectId: z.string(), clientEmail: z.string() })
      .nullable(),
    appleDistCert: configured
      .extend({
        source: z
          .enum(["agent", "upload"])
          .describe(
            "`agent`: a build made it and stored it. `upload`: a person stored their own `.p12`.",
          ),
        name: z.string().nullable().describe("The certificate's name; null for an upload."),
        serial: z.string().nullable().describe("Its serial number; null for an upload."),
        expiresAt: z
          .string()
          .nullable()
          .describe(
            "When it expires; null for an upload. A build past it makes a new one and stores that.",
          ),
        fileSha256: z
          .string()
          .nullable()
          .describe("The sha256 of an uploaded `.p12`, to recognize it; null for an agent's."),
      })
      .nullable()
      .describe(
        "The Apple distribution certificate iOS builds sign with. Null until the first real iOS build, which makes one.",
      ),
  })
  .meta({ id: "StoreCredentials" });
export type StoreCredentials = z.infer<typeof storeCredentialsSchema>;

// ---------------------------------------------------------------------------------------------
// Builds.
// ---------------------------------------------------------------------------------------------

const releaseNotes = z
  .record(localeTag, z.string().max(4000))
  .describe("What is new, `{ locale: text }`, shown by TestFlight and the stores.");

const blockTypes = z
  .array(z.string().regex(/^[a-z][A-Za-z0-9]*@[0-9]+$/))
  .min(1)
  .max(200)
  .describe(
    "Block types the shell renders, for the bundled snapshots. Absent: every type this server knows.",
  );

/** The body of `POST /v1/builds?event=`. */
export const buildDraftBodySchema = z
  .object({
    platform: z.enum(BUILD_PLATFORMS),
    shellVersion: appVersion
      .optional()
      .describe(
        "The app shell release the build names (`0.4.0`). Absent: the release this server runs.",
      ),
    version: appVersion
      .optional()
      .describe("The version the store shows. Absent: the identity's when the build starts."),
    buildNumber: z
      .int()
      .min(1)
      .max(2_100_000_000)
      .optional()
      .describe(
        "Absent: one more than the event's highest for the platform when the build starts. It must be higher than every earlier one (`build_number_taken`).",
      ),
    releaseNotes: releaseNotes.optional(),
    target: z
      .enum(BUILD_TARGETS)
      .optional()
      .describe(
        "`internal` (default): TestFlight internal testing or Play's internal track. `store`: submitted for review. `file`: signed and uploaded nowhere; the store file (`.aab`, `.ipa`) is kept for download (`GET /v1/builds/{id}/artifacts/{name}/file`), which is how the first upload of a new Play app is made. An Android `file` build needs no Play service account.",
      ),
    dryRun: z
      .boolean()
      .optional()
      .describe("An unsigned build, never uploaded and given no credentials."),
    caps: blockTypes.optional(),
  })
  .strict()
  .meta({ id: "BuildDraftInput" });

/** A draft with its event: what the service and the MCP tool take. */
export const buildDraftInputSchema = buildDraftBodySchema
  .extend({ event: uuid.describe("The event whose app this builds.") })
  .strict();

export const buildDraftUpdateSchema = buildDraftBodySchema
  .partial()
  .extend({
    version: appVersion.nullable().optional(),
    buildNumber: z.int().min(1).max(2_100_000_000).nullable().optional(),
    caps: blockTypes.nullable().optional(),
  })
  .strict()
  .meta({ id: "BuildDraftUpdate" });

export const buildArtifactSchema = z
  .object({
    name: z.string(),
    kind: z.enum(["ipa", "app", "aab", "apk", "dsym", "mapping"]),
    sha256: z.string(),
    size: z.int(),
    stored: z
      .boolean()
      .describe(
        "The server keeps the file: `GET /v1/builds/{id}/artifacts/{name}/file` answers it. Only the store file of a `file` build, until the event's next one for the platform.",
      ),
    createdAt: z.string(),
  })
  .meta({ id: "BuildArtifact" });

export const buildSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    platform: z.enum(BUILD_PLATFORMS),
    state: z.enum(BUILD_STATES),
    shellVersion: z.string(),
    version: z.string().nullable(),
    buildNumber: z.int().nullable(),
    releaseNotes: z.record(z.string(), z.string()),
    target: z.enum(BUILD_TARGETS),
    dryRun: z.boolean(),
    caps: z.array(z.string()).nullable(),
    rolloutId: uuid.nullable(),
    promotes: uuid
      .nullable()
      .describe(
        "On a promotion, the build it sends for store review: nothing is compiled, the store has that build under the same version and build number (`POST /v1/builds/{id}/promote`). Null on a build that compiles.",
      ),
    manifestSha256: z
      .string()
      .nullable()
      .describe("The name of the frozen manifest, once the build is started."),
    agent: z.object({ id: uuid, name: z.string() }).nullable(),
    attempts: z.int(),
    error: z.string().nullable().describe("Why the build failed, as a code."),
    reviewStatus: z.enum(REVIEW_STATUSES).nullable(),
    reviewUpdatedAt: z.string().nullable(),
    artifacts: z.array(buildArtifactSchema),
    createdBy: z.string().nullable(),
    requestedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    requestedAt: z.string().nullable(),
    claimedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
  })
  .meta({ id: "Build" });
export type Build = z.infer<typeof buildSchema>;

export const buildListQuerySchema = z
  .object({
    event: uuid.describe("The event whose builds to list."),
    platform: z.enum(BUILD_PLATFORMS).optional(),
    state: z.enum(BUILD_STATES).optional(),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .meta({ id: "BuildListQuery" });
export type BuildListQuery = z.infer<typeof buildListQuerySchema>;

export const buildPageSchema = z
  .object({ items: z.array(buildSchema), nextCursor: z.string().nullable() })
  .meta({ id: "BuildPage" });

export const buildLogQuerySchema = z.object({
  cursor: z
    .string()
    .optional()
    .describe("`nextCursor` of the previous page: the lines after those already read."),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});

/**
 * A page of a build's log, a list like any other (`{ items, nextCursor }`) that is read as a tail:
 * while the build runs, `nextCursor` is never null, and asking with it again later returns the
 * lines written since (none yet: an empty page with the same cursor). Null once the build is in a
 * final state and this page holds its last line.
 */
export const buildLogPageSchema = z
  .object({
    items: z.array(z.object({ seq: z.int(), line: z.string(), at: z.string() })),
    nextCursor: z
      .string()
      .nullable()
      .describe("Where to read on from; null once the build is over and every line was read."),
  })
  .meta({ id: "BuildLogPage" });
export type BuildLogPage = z.infer<typeof buildLogPageSchema>;
