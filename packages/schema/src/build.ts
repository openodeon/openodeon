/**
 * Native app builds: the build manifest the server freezes when a person starts a build,
 * and the vocabulary around it. The manifest is the whole input of a build: an agent that holds it
 * and the files it names builds the same app every time. It names credentials, never their values.
 *
 * Not in `entities`: builds are never served in a feed or a snapshot. The manifest is read by the
 * build agent (`apps/build-agent`), which validates it with `buildManifestSchema`.
 */
import { z } from "zod";
import bundleFeeds from "./bundle-feeds.json" with { type: "json" };
import { APP_LINK_HOSTS_MAX, appLinkHost, appLinkPath } from "./app-link.ts";
import { hexColor, utcInstant, uuid } from "./common.ts";
import { localeTag } from "./locale.ts";

export const BUILD_PLATFORMS = ["ios", "android"] as const;
export type BuildPlatform = (typeof BUILD_PLATFORMS)[number];

/**
 * Where a build is in its life. `built` ends a dry run (an unsigned build, nothing uploaded);
 * `uploaded` ends a real one, after which `reviewStatus` follows the store.
 */
export const BUILD_STATES = [
  "draft",
  "requested",
  "claimed",
  "building",
  "built",
  "uploaded",
  "failed",
  "cancelled",
] as const;
export type BuildState = (typeof BUILD_STATES)[number];

/** States a build never leaves. */
export const BUILD_FINAL_STATES = ["built", "uploaded", "failed", "cancelled"] as const;

/**
 * Where a build went, which the server chooses and nobody asks for. `internal`: TestFlight
 * internal testing or Play's internal track, where every build that compiles goes. `file`: signed
 * and uploaded nowhere; the server keeps the store file (the `.aab`) for a person to download,
 * which is how the first upload of a new Play app is made, so an Android build is one while Play
 * does not take the app's builds yet. `store`: a promotion, which sends a build the store already
 * has for review.
 */
export const BUILD_TARGETS = ["internal", "store", "file"] as const;
export type BuildTarget = (typeof BUILD_TARGETS)[number];

/** Where a store has an uploaded build. */
export const REVIEW_STATUSES = [
  "processing",
  "waiting_for_review",
  "in_review",
  "approved",
  "rejected",
  "live",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Rollout rings: our own apps first, then customers who agreed to go early, then everyone. */
export const APP_RINGS = ["internal", "canary", "general"] as const;
export type AppRing = (typeof APP_RINGS)[number];

/** What a store credential is. The secret parts are sealed on the server and sent to agents only. */
export const STORE_CREDENTIAL_KINDS = [
  "asc_api_key",
  "android_upload_key",
  "play_service_account",
  "apple_dist_cert",
] as const;
export type StoreCredentialKind = (typeof STORE_CREDENTIAL_KINDS)[number];

/**
 * The credentials a real build of a platform needs. A dry run needs none. A build also signs with
 * the event's own key when it has one, and makes and stores one when it has none: `apple_dist_cert`
 * on iOS, `android_upload_key` on Android.
 */
export const PLATFORM_CREDENTIALS: Record<BuildPlatform, readonly StoreCredentialKind[]> = {
  ios: ["asc_api_key"],
  android: ["play_service_account"],
};

/** The signing key a real build of a platform makes when the event has none. */
export const PLATFORM_SIGNING_KEY: Record<BuildPlatform, StoreCredentialKind> = {
  ios: "apple_dist_cert",
  android: "android_upload_key",
};

/**
 * The credentials a real build for a target needs: the platform's, without the Play service
 * account for a `file` build, which signs and uploads nothing.
 */
export function buildCredentials(
  platform: BuildPlatform,
  target: BuildTarget,
): readonly StoreCredentialKind[] {
  const kinds = PLATFORM_CREDENTIALS[platform];
  return target === "file" ? kinds.filter((k) => k !== "play_service_account") : kinds;
}

/** A marketing version: three numbers, as both stores take it. */
export const appVersion = z.string().regex(/^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/);
export const iosBundleId = z
  .string()
  .max(155)
  .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/);
export const androidApplicationId = z
  .string()
  .max(150)
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/);
export const urlScheme = z.string().regex(/^[a-z][a-z0-9+.-]{0,63}$/);
export const sha256Digest = z.string().regex(/^[0-9a-f]{64}$/);

/** A file the manifest names: fetched from the server by its sha256 and checked against it. */
export const buildFileSchema = z.object({
  sha256: sha256Digest,
  size: z.int().min(0),
  contentType: z.string().min(1),
});
export type BuildFile = z.infer<typeof buildFileSchema>;

/**
 * The feeds an app bundles from the start, in every locale, besides the custom collections its
 * snapshot's blocks query. `bundle-feeds.json` is read by `scripts/bundle-content.sh` too, so the
 * script and the build manifest bundle the same feeds.
 */
export const BUNDLED_FEEDS: readonly string[] = bundleFeeds;

/**
 * The feeds a locale's bundle holds, given its snapshot: `BUNDLED_FEEDS`, then `collection:<key>`
 * for each custom collection a block's query names (`source: "custom"`), sorted.
 */
export function bundledFeeds(snapshot: unknown): string[] {
  const custom = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.source === "custom" && typeof o.collection === "string") {
        custom.add(`collection:${o.collection}`);
      }
      Object.values(o).forEach(walk);
    }
  };
  walk(snapshot);
  return [...BUNDLED_FEEDS, ...[...custom].sort()];
}

/**
 * The custom collections a `map-features` feed's items stand for (`target.entity`,
 * `collection:<key>`), sorted: a bundle carries them besides those the blocks query, so the map's
 * features draw on a fresh install offline (the Rust store's `map_target_feeds` is the same rule).
 */
export function mapTargetFeeds(features: readonly unknown[]): string[] {
  const feeds = new Set<string>();
  for (const f of features) {
    const entity = (f as { target?: { entity?: unknown } } | null)?.target?.entity;
    if (typeof entity === "string" && entity.startsWith("collection:") && entity.length > 11) {
      feeds.add(entity);
    }
  }
  return [...feeds].sort();
}

/** A bundled feed's file in its locale's directory: `collection:<key>` is `collection-<key>.json`. */
export function bundledFeedFile(feed: string): string {
  return `${feed.replace(":", "-")}.json`;
}

/** Where openodeon's own source is published. */
export const OPENODEON_REPOSITORY = "https://github.com/openodeon/openodeon";

/**
 * The openodeon release an app is built from and where its Corresponding Source is, which the
 * apps' Settings › About shows and opens (LICENSE-APP-STORE, conditions a and b). `release` is the
 * product version (`0.1.0`), or the commit's first 12 hex digits while unreleased. `url` is the
 * exact source: the install's `ODEON_SOURCE_URL` when it runs modified code (the AGPL has it point
 * at that code), else the release's tag or the commit in openodeon's repository.
 */
export const buildSourceSchema = z.object({
  release: z.string().min(1).max(64),
  url: z.url(),
});
export type BuildSource = z.infer<typeof buildSourceSchema>;

/**
 * The source of a release: `version` from the root package.json (or `ODEON_RELEASE`), `commit`
 * the git commit it was built from, `url` an install's own `ODEON_SOURCE_URL`. `0.0.0` is no
 * release: the commit names it, and without a commit only the repository does.
 */
export function buildSource(o: {
  version: string;
  commit?: string | null;
  url?: string | null;
}): BuildSource {
  const commit = o.commit && /^[0-9a-f]{40}$/.test(o.commit) ? o.commit : null;
  const released = o.version !== "0.0.0";
  const release = released ? o.version : commit ? commit.slice(0, 12) : o.version;
  const tree = released
    ? `${OPENODEON_REPOSITORY}/tree/v${o.version}`
    : commit
      ? `${OPENODEON_REPOSITORY}/tree/${commit}`
      : OPENODEON_REPOSITORY;
  return { release, url: o.url || tree };
}

/**
 * The bundle's `manifest.json`, as `scripts/bundle-content.sh` writes it: where the app syncs
 * from, its locales, every feed some locale's directory holds, sorted, and the openodeon release
 * it is built from with where its source is (`source`).
 */
export interface BundleManifest {
  apiUrl: string;
  /**
   * The install's own API address, when `apiUrl` is on the event's domain: where the app falls
   * back for a round when that domain does not answer or no longer leads to the install.
   */
  installApiUrl?: string;
  /** The event's id: the app's pointer names the event by it (`event=<uuid>`). */
  event: string;
  defaultLocale: string;
  locales: string[];
  feeds: string[];
  /**
   * The `app` styles of the bundled maps, sorted: each is `map-styles/<name>.json`, and
   * the files it names are at `map-tiles/<path>` and `media/<path>`. Absent without maps.
   */
  mapStyles?: string[];
  source: BuildSource;
}

/**
 * A file of the bundled content, at its path in the bundle directory: `manifest.json`, a locale's
 * `snapshot.json` and feeds, and the maps' files: `map-styles/<name>.json` (an `app`
 * style, its name the sha256 of the bytes), `map-tiles/<org>/<name>.pmtiles` (a tile file) and
 * `media/<org>/<media>/<signature>/<variant>` (an overlay image), the paths below the style's
 * `odeon://map-tiles/` and `odeon://media/` URLs.
 */
export const contentFileSchema = buildFileSchema.extend({
  path: z
    .string()
    .regex(
      new RegExp(
        "^(manifest\\.json" +
          `|[A-Za-z0-9-]+/(snapshot|${BUNDLED_FEEDS.join("|")}|collection-[a-z0-9]+(-[a-z0-9]+)*)\\.json` +
          "|map-styles/[0-9a-f]{64}\\.json" +
          "|map-tiles/[A-Za-z0-9_-]{1,128}/[0-9a-f]{64}\\.pmtiles" +
          "|media/[A-Za-z0-9_-]{1,128}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9_-]{1,64}/w[a-z0-9.-]{1,63})$",
      ),
    ),
});

export const MANIFEST_VERSION = 1;

/**
 * The Firebase client of an Android app, as its `google-services.json` names it: none of it is
 * secret, an app carries all of it. `projectNumber` is the FCM sender id.
 */
export const androidFirebaseSchema = z.object({
  appId: z.string().regex(/^[0-9]+:[0-9]{1,20}:android:[0-9a-f]{1,64}$/),
  apiKey: z.string().regex(/^[A-Za-z0-9_-]{20,200}$/),
  projectId: z.string().regex(/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/),
  projectNumber: z.string().regex(/^[0-9]{1,20}$/),
  storageBucket: z.string().min(1).max(200).optional(),
});
export type AndroidFirebase = z.infer<typeof androidFirebaseSchema>;

/**
 * Build manifest v1. Named by the sha256 of its canonical JSON (`contentName`), which the server
 * stores beside it and the agent checks.
 */
export const buildManifestSchema = z.object({
  manifestVersion: z.literal(MANIFEST_VERSION),
  buildId: uuid,
  orgId: z.string().min(1),
  eventId: uuid,
  platform: z.enum(BUILD_PLATFORMS),
  shellVersion: appVersion,
  version: appVersion,
  buildNumber: z.int().min(1).max(2_100_000_000),
  target: z.enum(BUILD_TARGETS),
  /** An unsigned build that is never uploaded: no credentials are sent for it. */
  dryRun: z.boolean(),
  /**
   * The build this one sends for store review, on a promotion: nothing is compiled, the store
   * has that build under the same version and build number. Absent on a build that compiles.
   */
  promotes: uuid.optional(),
  ring: z.enum(APP_RINGS),
  identity: z.object({
    /** The bundle id on iOS, the application id on Android. */
    appId: z.string().min(1),
    /** `{ locale: name }`, with the default locale's name at least. */
    displayName: z.record(localeTag, z.string().min(1).max(30)),
    defaultLocale: localeTag,
    urlScheme: urlScheme.nullable(),
    splashColor: hexColor.nullable(),
  }),
  /**
   * Where the app syncs from, the event's API address: on its primary custom domain
   * under `/_/api` when it has one, else the install's. And the event it shows, by its id.
   */
  api: z.object({ baseUrl: z.url(), event: uuid }),
  /**
   * The hostnames the app claims for its https links, the event's canonical one first:
   * its verified names when the build started, or the API host on an install without a base
   * domain. Empty when there is nothing to claim.
   */
  linkHosts: z.array(appLinkHost).max(APP_LINK_HOSTS_MAX),
  /** The path the links are under on those hosts: `/app`, or `{api path}/app/{eventId}`. */
  linkPath: appLinkPath,
  assets: z.array(buildFileSchema.extend({ role: z.enum(["icon", "splash"]) })),
  /** The content a fresh install shows offline, in every enabled locale. */
  content: z.object({
    defaultLocale: localeTag,
    locales: z.array(localeTag).min(1),
    /** The live version of the app document the snapshots were compiled from. */
    appVersion: z.int().min(1).nullable(),
    /** The layout snapshot each locale's bundle holds, by name. */
    snapshots: z.record(localeTag, sha256Digest),
    files: z.array(contentFileSchema).min(1),
  }),
  releaseNotes: z.record(localeTag, z.string().max(4000)),
  /** References to the store credentials the build uses. Their values reach the agent of the job only. */
  credentials: z.array(z.object({ kind: z.enum(STORE_CREDENTIAL_KINDS), updatedAt: utcInstant })),
  store: z.object({
    ios: z
      .object({
        teamId: z.string().regex(/^[A-Z0-9]{10}$/),
        ascAppId: z
          .string()
          .regex(/^[0-9]{1,20}$/)
          .nullable(),
      })
      .optional(),
    android: z
      .object({
        packageName: androidApplicationId,
        /**
         * The app's Firebase client, which the build agent writes as the tenant's
         * `google-services.json`: with it the app registers for push (FCM). Null: the build has no
         * Firebase code and gets no notification.
         */
        firebase: androidFirebaseSchema.nullable(),
      })
      .optional(),
  }),
  /**
   * The openodeon release the server freezes the build from and where its source is
   * (`buildSource`); the bundle's `manifest.json` carries the same, for the apps' Settings › About.
   */
  source: buildSourceSchema,
  /** Major versions the agent must run with. */
  toolchain: z.object({
    node: z.string(),
    xcode: z.string().optional(),
    jdk: z.string().optional(),
    fastlane: z.string(),
  }),
  createdAt: utcInstant,
});
export type BuildManifest = z.infer<typeof buildManifestSchema>;
