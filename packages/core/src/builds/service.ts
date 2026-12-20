/**
 * Build requests: drafts, starting one (which freezes its manifest), cancelling, and
 * reading builds, their logs and manifests.
 *
 * Two permissions: `builds:write` creates, changes and deletes drafts
 * (a token scope: API clients and MCP agents prepare builds), and `builds:start` starts and
 * cancels them. `builds:start` is never a token scope, and a caller with scopes or from MCP is
 * refused it whatever it holds, so only a signed-in person starts a build. Reads need
 * `content:read`. Every change and every transition is in the audit log. Making or changing a
 * draft and starting one need the event's `app` product; deleting a draft and cancelling a build
 * do not.
 *
 * A promotion is a build that compiles nothing: it names a build the store already has
 * (`promotes`) and sends it for review. It is made already requested, with that build's manifest
 * and build number, by the people who start builds.
 *
 * Starting a build reads everything the app ships with, outside the write's transaction (the
 * public snapshot and feed reads open their own), then in one transaction checks the draft did not
 * change, stores the files by their sha256, numbers the build and freezes the manifest. A map's
 * tile file is not copied: its `build_files` row names the file driver's copy, which the row keeps
 * from being removed.
 */
import { createHash } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  appVersion,
  buildCredentials,
  buildManifestSchema,
  bundledFeedFile,
  bundledFeeds,
  mapTargetFeeds,
  capabilitySet,
  buildSource,
  contentName,
  MANIFEST_VERSION,
  PLATFORM_CREDENTIALS,
  PROTOCOL,
  uuid,
  type BuildManifest,
  type BuildSource,
  type BuildPlatform,
  type BundleManifest,
} from "@openodeon/schema";
import { mapAppStyleFiles } from "@openodeon/map-style";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { appLinkAddress, eventApiAddress } from "../app-links/address.ts";
import { probeApiAddress, type ApiProbeFetch } from "./api-probe.ts";
import { assertProduct } from "../products/index.ts";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import { requireActive } from "../organizations/suspension.ts";
import { pgArray } from "../resources/store.ts";
import { collectionFeed, FEED_LIMIT_MAX } from "../feed.ts";
import { mapStyleByName } from "../map-styles.ts";
import { lockTileName } from "../map-tiles/state.ts";
import type { MediaAddress } from "../media/index.ts";
import type { SecretBox } from "../secrets.ts";
import {
  currentSnapshot,
  parseCaps,
  snapshotByName,
  type SiteAddressOptions,
} from "../snapshot.ts";
import { isoSql, trimInstant } from "../time.ts";
import { runRead, runWrite, type WriteScope } from "../write/path.ts";
import { androidFirebaseOf } from "../push/credentials.ts";
import {
  credentialRefs,
  openStoreCredentials,
  readAppMedia,
  readIdentityRow,
  upcomingVersion,
  requireEvent,
} from "./apps.ts";
import { storeCheckInput, type StoreCheck } from "./store-check.ts";
import {
  buildDraftInputSchema,
  buildDraftUpdateSchema,
  buildListQuerySchema,
  buildLogQuerySchema,
  type Build,
  type BuildListQuery,
  type BuildLogPage,
} from "./schemas.ts";

/** Major versions an agent must build with, unless the host names others. */
export const BUILD_TOOLCHAIN: BuildManifest["toolchain"] = {
  node: "24",
  xcode: "27",
  jdk: "17",
  fastlane: "2",
};

export interface BuildServiceDeps {
  db: Db;
  core: CoreBinding;
  box: SecretBox;
  /** The install's public address (`ODEON_BASE_URL`): where apps sync from by default. */
  baseUrl: string;
  /** A stored file's bytes (media originals), or null when storage lost it. */
  readFile(key: string): Promise<Uint8Array | null>;
  /**
   * Tile file `name` of an organization in the file driver: its key, size and type, or
   * null when it is not there. Frozen by reference, never copied. Without it a bundled map's tile
   * file cannot be frozen (`map_file_missing`).
   */
  mapTilesFile?: (
    orgId: string,
    name: string,
  ) => Promise<{ key: string; size: number; contentType: string } | null>;
  /**
   * A media variant as `GET /v1/media-files/<org>/<media>/<signature>/<variant>` answers it to an
   * `Accept` of any type (curl's default, which the bundle script sends), or null when that
   * answers anything but 200. Without it a bundled map's overlay image cannot be frozen
   * (`map_file_missing`).
   */
  mediaVariant?: (
    orgId: string,
    mediaId: string,
    signature: string,
    variant: string,
  ) => Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /**
   * Told once a build is queued, after its transaction: the install starts a build machine for
   * it here. A rollout tells it of each build it starts.
   */
  onRequested?: (platform: BuildPlatform) => void;
  /** The server release, part of what names a stored snapshot build, and a draft's default shell. */
  release?: string;
  /** A file of the file driver as a stream, or null when it is not there (a kept artifact). */
  openFile?: (key: string) => Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  /** The install's logo.dev publishable key (`ODEON_LOGO_DEV_TOKEN`): bundled snapshots carry it. */
  logoDevToken?: string;
  /** The public URL of a media item, for media fields of bundled feed items. */
  mediaUrl?: (m: MediaAddress) => string;
  /** The public URL of a map's tile file, for the bundled `maps` items' `tilesUrl`. */
  mapTilesUrl?: (orgId: string, name: string) => string;
  /** How the install addresses websites, for the bundled app snapshots' `siteUrl`. */
  site?: SiteAddressOptions;
  toolchain?: BuildManifest["toolchain"];
  /**
   * The openodeon release builds are frozen from and where its source is (the server's
   * `sourceOffer`). Absent: `buildSource` of an unreleased version, the repository.
   */
  source?: BuildSource;
  /**
   * Asks the event's domain address for its pointer before a build freezes it
   * (`probeApiAddress`); `fetch` by default.
   */
  apiFetch?: ApiProbeFetch;
  /**
   * Asks the store whether it takes the event's credential and has the app, before a real build
   * or a promotion is queued (`store-check.ts`). Absent: no store is asked.
   */
  storeCheck?: StoreCheck;
  /** The clock, for tests. */
  now?(): Date;
}

export interface BuildService {
  list(ctx: CallerContext, query: unknown): Promise<{ items: Build[]; nextCursor: string | null }>;
  get(ctx: CallerContext, id: string): Promise<Build>;
  manifest(ctx: CallerContext, id: string): Promise<{ sha256: string; manifest: BuildManifest }>;
  logs(ctx: CallerContext, id: string, query: unknown): Promise<BuildLogPage>;
  /**
   * The file of an artifact the server keeps (`stored`), as a stream: the store file of a `file`
   * build. `404 not_found` for any other artifact, and when the file driver lost it.
   */
  artifactFile(
    ctx: CallerContext,
    id: string,
    name: string,
  ): Promise<{ body: ReadableStream<Uint8Array>; size: number; name: string }>;
  /**
   * Whether a store has a build of the event's app for the platform: one a build machine
   * uploaded, or a promotion that went through. An app that is still being set up has none.
   */
  inStore(ctx: CallerContext, eventId: string, platform: BuildPlatform): Promise<boolean>;
  createDraft(ctx: CallerContext, input: unknown): Promise<Build>;
  updateDraft(ctx: CallerContext, id: string, patch: unknown): Promise<Build>;
  deleteDraft(ctx: CallerContext, id: string): Promise<void>;
  start(ctx: CallerContext, id: string): Promise<Build>;
  /**
   * Sends build `id`, which the store already has, for store review: queues a promotion of it and
   * returns that new build. `409 build_not_promotable` unless `id` is a real build that compiled
   * and is in TestFlight or on the Play testing track (uploaded with target `internal`, or on
   * Android a `file` build that ended `built`); `409 build_already_promoted` while a promotion of
   * it is queued, running or uploaded; `409 build_incomplete` without the upload credentials.
   */
  promote(ctx: CallerContext, id: string): Promise<Build>;
  cancel(ctx: CallerContext, id: string): Promise<Build>;
}

export interface BuildRow {
  id: string;
  event_id: string;
  platform: BuildPlatform;
  state: Build["state"];
  shell_version: string;
  version: string | null;
  build_number: number | null;
  release_notes: Record<string, string>;
  target: Build["target"];
  dry_run: boolean;
  caps: string[] | null;
  rollout_id: string | null;
  promotes: string | null;
  manifest_sha256: string | null;
  agent_id: string | null;
  agent_name: string | null;
  attempts: number;
  error: string | null;
  review_status: Build["reviewStatus"];
  review_updated_at: string | null;
  created_by: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
  requested_at: string | null;
  claimed_at: string | null;
  finished_at: string | null;
}

const SELECT_BUILD = sql`
  SELECT b.id, b.event_id, b.platform, b.state, b.shell_version, b.version, b.build_number,
    b.release_notes, b.target, b.dry_run, b.caps, b.rollout_id, b.promotes, b.manifest_sha256, b.agent_id,
    a.name AS agent_name, b.attempts, b.error, b.review_status,
    ${isoSql("b.review_updated_at")} AS review_updated_at, b.created_by, b.requested_by,
    ${isoSql("b.created_at")} AS created_at, ${isoSql("b.updated_at")} AS updated_at,
    ${isoSql("b.requested_at")} AS requested_at, ${isoSql("b.claimed_at")} AS claimed_at,
    ${isoSql("b.finished_at")} AS finished_at
  FROM builds b LEFT JOIN build_agents a ON a.id = b.agent_id`;

const t = (s: string | null) => (s === null ? null : trimInstant(s));

async function artifactsOf(tx: Tx, ids: string[]): Promise<Map<string, Build["artifacts"]>> {
  const out = new Map<string, Build["artifacts"]>();
  if (!ids.length) return out;
  const rows = (
    await tx.execute(sql`
      SELECT build_id, name, kind, sha256, size, storage_key IS NOT NULL AS stored,
        ${isoSql("created_at")} AS created_at
      FROM build_artifacts WHERE build_id IN (${sql.join(
        ids.map((i) => sql`${i}::uuid`),
        sql`, `,
      )}) ORDER BY name`)
  ).rows as {
    build_id: string;
    name: string;
    kind: Build["artifacts"][number]["kind"];
    sha256: string;
    size: string | number;
    stored: boolean;
    created_at: string;
  }[];
  for (const r of rows) {
    const list = out.get(r.build_id) ?? [];
    list.push({
      name: r.name,
      kind: r.kind,
      sha256: r.sha256,
      size: Number(r.size),
      stored: r.stored,
      createdAt: trimInstant(r.created_at),
    });
    out.set(r.build_id, list);
  }
  return out;
}

export function buildOf(r: BuildRow, artifacts: Build["artifacts"] = []): Build {
  return {
    id: r.id,
    eventId: r.event_id,
    platform: r.platform,
    state: r.state,
    shellVersion: r.shell_version,
    version: r.version,
    buildNumber: r.build_number,
    releaseNotes: r.release_notes,
    target: r.target,
    dryRun: r.dry_run,
    caps: r.caps,
    rolloutId: r.rollout_id,
    promotes: r.promotes,
    manifestSha256: r.manifest_sha256,
    agent: r.agent_id ? { id: r.agent_id, name: r.agent_name ?? "" } : null,
    attempts: r.attempts,
    error: r.error,
    reviewStatus: r.review_status,
    reviewUpdatedAt: t(r.review_updated_at),
    artifacts,
    createdBy: r.created_by,
    requestedBy: r.requested_by,
    createdAt: trimInstant(r.created_at),
    updatedAt: trimInstant(r.updated_at),
    requestedAt: t(r.requested_at),
    claimedAt: t(r.claimed_at),
    finishedAt: t(r.finished_at),
  };
}

/**
 * A build that can be sent for review: one the store has, in TestFlight or on the Play testing
 * track, where a person put the file of a built Android `file` build.
 */
const promotable = (b: BuildRow) =>
  !b.dry_run &&
  b.promotes === null &&
  ((b.state === "uploaded" && b.target === "internal") ||
    (b.platform === "android" && b.state === "built" && b.target === "file"));

export async function readBuildRow(tx: Tx, id: string, lock = false): Promise<BuildRow | null> {
  if (!uuid.safeParse(id).success) return null;
  const [row] = (
    await tx.execute(sql`${SELECT_BUILD} WHERE b.id = ${id}${lock ? sql` FOR UPDATE OF b` : sql``}`)
  ).rows as unknown as BuildRow[];
  return row ?? null;
}

export async function readBuild(tx: Tx, id: string): Promise<Build> {
  const row = await readBuildRow(tx, id);
  if (!row) throw new ServiceError("not_found", 404);
  return buildOf(row, (await artifactsOf(tx, [id])).get(id));
}

/** A person, signed in: never a token (scoped) or an MCP caller, whatever they hold. */
function requirePerson(ctx: CallerContext): void {
  if (ctx.source === "mcp" || ctx.scopes !== undefined) {
    throw new ServiceError("forbidden", 403, { permission: "builds:start" });
  }
}

const encodeCursor = (createdAt: string, id: string) =>
  Buffer.from(`${createdAt}|${id}`).toString("base64url");
function decodeCursor(c: string): { createdAt: string; id: string } {
  const [createdAt, id] = Buffer.from(c, "base64url").toString().split("|");
  if (!createdAt || !id || !uuid.safeParse(id).success || Number.isNaN(Date.parse(createdAt))) {
    throw new ServiceError("invalid_cursor", 400);
  }
  return { createdAt, id };
}

/** Audits a transition of a build. The summary names what changed, never a secret. */
export function auditBuild(
  w: Pick<WriteScope, "audit">,
  action: string,
  build: { id: string; platform: string },
  summary: Record<string, unknown> = {},
): void {
  w.audit({
    action: `build.${action}`,
    entityType: "build",
    entityId: build.id,
    summary: { platform: build.platform, ...summary },
  });
}

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/**
 * A file a manifest names: its bytes, stored in `build_files`, or a tile file the file driver
 * keeps under its sha256 (`storageKey`), which `build_files` names instead of copying.
 */
type FrozenFile = { sha256: string; size: number; contentType: string } & (
  | { body: Buffer; storageKey?: undefined }
  | { body?: undefined; storageKey: string }
);

function frozen(body: Buffer, contentType: string): FrozenFile {
  return { sha256: sha256(body), size: body.length, contentType, body };
}

/** `map-tiles/<org>/<name>.pmtiles`, a tile file's path in the bundle. */
const TILES_PATH = /^map-tiles\/([^/]+)\/([0-9a-f]{64})\.pmtiles$/;
/** `media/<org>/<media>/<signature>/<variant>`, an overlay image's path in the bundle. */
const MEDIA_PATH = /^media\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/;

/**
 * Next build number of an event's platform: one more than any build that was or may be uploaded,
 * by an agent or, for a built `file` build, by a person. A promotion carries the number of the
 * build it promotes, which is counted here already.
 */
async function highestBuildNumber(tx: Tx, eventId: string, platform: BuildPlatform) {
  const [row] = (
    await tx.execute(sql`
      SELECT coalesce(max(build_number), 0) AS n FROM builds
      WHERE event_id = ${eventId} AND platform = ${platform} AND NOT dry_run
        AND (state IN ('requested', 'claimed', 'building', 'uploaded')
          OR (state = 'built' AND target = 'file'))`)
  ).rows as { n: number }[];
  return Number(row?.n ?? 0);
}

/**
 * Where a build that compiles goes, which nobody chooses. An iOS build goes to TestFlight. An
 * Android build goes to Play's internal testing track once Play takes the app's builds: the event
 * has a Play service account (`account`) and an earlier Android build that Play has or that a
 * person uploads (uploaded, or built as a file). Until then it is a `file`, signed and kept for a
 * person to download and upload, since Play takes the first build of a new app from a person only.
 */
async function targetOf(
  tx: Tx,
  eventId: string,
  platform: BuildPlatform,
  account: boolean,
): Promise<"internal" | "file"> {
  if (platform === "ios") return "internal";
  if (!account) return "file";
  const [earlier] = (
    await tx.execute(sql`
      SELECT 1 FROM builds
      WHERE event_id = ${eventId} AND platform = 'android' AND NOT dry_run AND promotes IS NULL
        AND (state = 'uploaded' OR (state = 'built' AND target = 'file'))
      LIMIT 1`)
  ).rows;
  return earlier ? "internal" : "file";
}

/**
 * The store version of a build that starts (`upcomingVersion`), written to the identity when it
 * is a new one.
 */
async function storeVersion(tx: Tx, eventId: string, current: string): Promise<string> {
  const next = await upcomingVersion(tx, eventId, current);
  if (next !== current) {
    await tx.execute(
      sql`UPDATE app_identities SET version = ${next}, updated_at = now() WHERE event_id = ${eventId}`,
    );
  }
  return next;
}

export function createBuildService(deps: BuildServiceDeps): BuildService {
  const { db, core, box } = deps;
  const now = () => deps.now?.() ?? new Date();
  const source = deps.source ?? buildSource({ version: "0.0.0" });
  // The shell a draft names when its author names none: the release this server runs, which is
  // what a machine started for the build checks out.
  const ownShell = appVersion.safeParse(deps.release).success ? deps.release! : "0.0.0";

  /**
   * The content a fresh install shows offline, as the shared bundle script writes it
   * (scripts/bundle-content.sh): the layout snapshot of every enabled locale and each of its
   * bundled feeds from the start (`bundledFeeds`), pages merged into one full response, the
   * `app` styles the `maps` feeds name with the files they name (`freezeMapFiles`), and
   * `manifest.json` with the feeds some locale holds and those styles (`mapStyles`).
   */
  async function freezeContent(
    orgId: string,
    eventId: string,
    caps: string[],
    apiUrl: string,
    platform: BuildPlatform,
    installApiUrl?: string,
  ) {
    const proto = PROTOCOL.current;
    const ask = async (locale?: string) => {
      const pointer = await currentSnapshot(db, core, {
        event: { eventId },
        ...(locale ? { locale } : {}),
        caps,
        proto,
        surface: "app",
        platform,
        release: deps.release,
        ...(deps.site ? { site: deps.site } : {}),
        ...(deps.logoDevToken ? { logoDevToken: deps.logoDevToken } : {}),
      });
      const text = await snapshotByName(db, pointer.name);
      if (text === null) throw new ServiceError("snapshot_missing", 409);
      return { name: pointer.name, text };
    };
    const first = JSON.parse((await ask()).text) as {
      event: { defaultLocale: string; enabledLocales: string[] };
    };
    const defaultLocale = first.event.defaultLocale;
    const locales = first.event.enabledLocales;
    const files = new Map<string, FrozenFile>();
    const snapshots: Record<string, string> = {};
    const json = (v: unknown) => frozen(Buffer.from(JSON.stringify(v)), "application/json");
    const allFeeds = new Set<string>();
    const mapStyles = new Set<string>();
    for (const locale of locales) {
      const snap = await ask(locale);
      snapshots[locale] = snap.name;
      files.set(`${locale}/snapshot.json`, frozen(Buffer.from(snap.text), "application/json"));
      const parsed = JSON.parse(snap.text) as { event: { editionId?: string | null } };
      const editionId = parsed.event.editionId;
      const feeds = bundledFeeds(parsed);
      // `map-features` comes before custom collections: the collections its features stand for are
      // added to the list as it is read.
      for (let i = 0; i < feeds.length; i++) {
        const collection = feeds[i]!;
        allFeeds.add(collection);
        const merged = {
          proto: proto as number,
          collection,
          cursor: "0",
          epoch: 0,
          full: true,
          more: false,
          upserts: [] as unknown[],
          tombstones: [] as unknown[],
        };
        if (editionId) {
          let since: string | undefined;
          for (let firstPage = true; ; firstPage = false) {
            const page = await collectionFeed(db, core, {
              collection,
              editionId,
              locale,
              since,
              limit: FEED_LIMIT_MAX,
              proto,
              mediaUrl: deps.mediaUrl,
              mapTilesUrl: deps.mapTilesUrl,
            });
            merged.upserts.push(...page.upserts);
            merged.tombstones.push(...page.tombstones);
            merged.cursor = page.cursor;
            merged.epoch = page.epoch;
            if (firstPage) merged.full = page.full;
            merged.proto = page.proto;
            merged.collection = page.collection;
            since = page.cursor;
            if (!page.more) break;
          }
        }
        if (collection === "maps") {
          for (const item of merged.upserts as { styles?: { app?: string } }[]) {
            if (item.styles?.app) mapStyles.add(item.styles.app);
          }
        }
        if (collection === "map-features") {
          for (const feed of mapTargetFeeds(merged.upserts)) {
            if (!feeds.includes(feed)) feeds.push(feed);
          }
        }
        files.set(`${locale}/${bundledFeedFile(collection)}`, json(merged));
      }
    }
    const styles = [...mapStyles].sort();
    await freezeMapFiles(orgId, styles, apiUrl, files);
    const manifest: BundleManifest = {
      apiUrl,
      ...(installApiUrl ? { installApiUrl } : {}),
      event: eventId,
      defaultLocale,
      locales,
      feeds: [...allFeeds].sort(),
      ...(styles.length ? { mapStyles: styles } : {}),
      source,
    };
    files.set("manifest.json", json(manifest));
    return { defaultLocale, locales, snapshots, files };
  }

  /**
   * The maps' `app` styles the bundled `maps` feeds name, and the files each names, as the bundle
   * script writes them: `map-styles/<name>.json` as served (its sha256 is its name), and
   * at the paths `mapAppStyleFiles` lists, the tile files (by reference to the file driver's copy)
   * and the overlay images (the media variant as the API serves it).
   */
  async function freezeMapFiles(
    orgId: string,
    styles: string[],
    apiUrl: string,
    files: Map<string, FrozenFile>,
  ): Promise<void> {
    const missing = (path: string) => new ServiceError("map_file_missing", 409, { path });
    for (const name of styles) {
      const text = await mapStyleByName(db, name);
      if (text === null || sha256(text) !== name) throw missing(`map-styles/${name}.json`);
      files.set(`map-styles/${name}.json`, frozen(Buffer.from(text), "application/json"));
      for (const { path } of mapAppStyleFiles(JSON.parse(text) as object, apiUrl)) {
        if (files.has(path)) continue;
        const tiles = TILES_PATH.exec(path);
        if (tiles) {
          // The organization's own file: a style of the organization names no other.
          const found = tiles[1] === orgId ? await deps.mapTilesFile?.(orgId, tiles[2]!) : null;
          if (!found) throw missing(path);
          files.set(path, {
            sha256: tiles[2]!,
            size: found.size,
            contentType: found.contentType,
            storageKey: found.key,
          });
          continue;
        }
        const media = MEDIA_PATH.exec(path);
        const variant = media
          ? await deps.mediaVariant?.(
              decodeURIComponent(media[1]!),
              media[2]!,
              media[3]!,
              media[4]!,
            )
          : null;
        if (!variant) throw missing(path);
        files.set(path, frozen(Buffer.from(variant.bytes), variant.contentType));
      }
    }
  }

  async function mediaFile(orgId: string, mediaId: string): Promise<FrozenFile> {
    const [row] = await withOrg(
      db,
      orgId,
      async (tx) =>
        (
          await tx.execute(sql`
            SELECT f.key, f.content_type FROM media m
            JOIN files f ON f.org_id = m.org_id AND f.id = m.file_id
            WHERE m.id = ${mediaId} AND m.deleted_at IS NULL`)
        ).rows as { key: string; content_type: string }[],
    );
    if (!row) throw new ServiceError("media_missing", 409, { id: mediaId });
    const bytes = await deps.readFile(row.key);
    if (!bytes) throw new ServiceError("media_missing", 409, { id: mediaId });
    return frozen(Buffer.from(bytes), row.content_type);
  }

  /** The target a draft shows, with the event's credentials as they are; a start chooses again. */
  const draftTarget = async (tx: Tx, eventId: string, platform: BuildPlatform) =>
    targetOf(
      tx,
      eventId,
      platform,
      !!(await credentialRefs(tx, box, eventId)).get("play_service_account")?.readable,
    );

  /**
   * Asks the store about the credentials a build or a promotion would use (`deps.storeCheck`),
   * which throws `store_refused`. The credentials are opened for the call and kept nowhere.
   */
  async function checkStore(
    ctx: CallerContext,
    eventId: string,
    platform: BuildPlatform,
    appId: string,
    uploads: boolean,
  ): Promise<void> {
    if (!deps.storeCheck) return;
    const kinds = uploads ? PLATFORM_CREDENTIALS[platform] : buildCredentials(platform, "file");
    if (!kinds.length) return;
    const opened = await runRead(db, ctx, (tx) =>
      openStoreCredentials(tx, box, ctx.orgId, eventId, kinds),
    );
    const input = storeCheckInput(platform, appId, uploads, opened);
    // Outside a transaction: a call to a store holds no row.
    if (input) await deps.storeCheck(input);
  }

  /**
   * Everything a started build is made of, read before its transaction. Throws `build_incomplete`
   * with the fields still missing, and `store_refused` when the store does not take the event's
   * credential or lacks the app.
   */
  async function prepare(ctx: CallerContext, id: string) {
    const ready = await runRead(db, ctx, async (tx) => {
      const row = await readBuildRow(tx, id);
      if (!row) throw new ServiceError("not_found", 404);
      if (row.state !== "draft") throw new ServiceError("build_not_draft", 409);
      const { defaultLocale } = await requireEvent(tx, row.event_id);
      await assertProduct(tx, row.event_id, "app");
      const identity = await readIdentityRow(tx, row.event_id);
      const media = await readAppMedia(tx, row.event_id);
      const creds = await credentialRefs(tx, box, row.event_id);
      // What an Android build needs to register for push; without it the build has no Firebase.
      const firebase =
        row.platform === "android" && identity?.android_application_id
          ? await androidFirebaseOf(tx, row.event_id, identity.android_application_id)
          : null;
      // The hosts and path the app's https links claim, as they are now.
      const addressing = { baseDomain: deps.site?.baseDomain ?? null, baseUrl: deps.baseUrl };
      const links = await appLinkAddress(tx, addressing, row.event_id);
      // The API address the app calls: on the event's domain when it has one.
      const api = await eventApiAddress(tx, addressing, row.event_id);
      const chosen = await targetOf(
        tx,
        row.event_id,
        row.platform,
        !!creds.get("play_service_account")?.readable,
      );
      return { row, defaultLocale, identity, media, creds, links, api, firebase, chosen };
    });
    const { row, defaultLocale, identity, media, creds } = ready;
    let target = ready.chosen;
    const appId =
      row.platform === "ios" ? identity?.ios_bundle_id : identity?.android_application_id;
    const missing: string[] = [];
    if (!appId) missing.push(row.platform === "ios" ? "iosBundleId" : "androidApplicationId");
    if (!identity?.display_name[defaultLocale]) missing.push("displayName");
    if (!row.dry_run) {
      if (!media.iconId) missing.push("icon");
      if (row.platform === "ios" && !identity?.apple_team_id) missing.push("appleTeamId");
      for (const k of buildCredentials(row.platform, target)) {
        if (!creds.get(k)?.readable) missing.push(`credentials.${k}`);
      }
    }
    if (missing.length) throw new ServiceError("build_incomplete", 409, { missing });
    if (!row.dry_run) {
      try {
        await checkStore(ctx, row.event_id, row.platform, appId!, target !== "file");
      } catch (e) {
        // Play has no app with this id: it still waits for its first build, from a person.
        const noApp =
          e instanceof ServiceError &&
          e.code === "store_refused" &&
          e.details.store === "play" &&
          e.details.reason === "app";
        if (!noApp) throw e;
        target = "file";
      }
    }

    const apiUrl = ready.api.url;
    // An app built on the event's domain calls it for its whole life: the domain answers the
    // event's pointer from this install first.
    if (ready.api.onDomain) await probeApiAddress(apiUrl, row.event_id, deps.apiFetch);
    const caps = row.caps ? capabilitySet(row.caps) : parseCaps(undefined);
    // On a domain, the bundle also holds the install's own address, for a round when the domain
    // stops leading here.
    const content = await freezeContent(
      ctx.orgId,
      row.event_id,
      caps,
      apiUrl,
      row.platform,
      ready.api.onDomain ? deps.baseUrl.replace(/\/+$/, "") : undefined,
    );
    const assets: { role: "icon" | "splash"; file: FrozenFile }[] = [];
    if (media.iconId) {
      assets.push({ role: "icon", file: await mediaFile(ctx.orgId, media.iconId) });
    }
    if (media.splashId) {
      assets.push({ role: "splash", file: await mediaFile(ctx.orgId, media.splashId) });
    }
    return {
      ...ready,
      appId: appId!,
      apiUrl,
      content,
      assets,
      splashColor: media.splashColor,
      target,
    };
  }

  return {
    list(ctx, query) {
      const q: BuildListQuery = buildListQuerySchema.parse(query);
      const limit = q.limit ?? 50;
      return runRead(db, ctx, async (tx) => {
        await requireEvent(tx, q.event);
        const after = q.cursor ? decodeCursor(q.cursor) : null;
        const rows = (
          await tx.execute(sql`${SELECT_BUILD}
            WHERE b.event_id = ${q.event}
              ${q.platform ? sql`AND b.platform = ${q.platform}` : sql``}
              ${q.state ? sql`AND b.state = ${q.state}` : sql``}
              ${after ? sql`AND (b.created_at, b.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
            ORDER BY b.created_at DESC, b.id DESC LIMIT ${limit + 1}`)
        ).rows as unknown as BuildRow[];
        const page = rows.slice(0, limit);
        const arts = await artifactsOf(
          tx,
          page.map((r) => r.id),
        );
        const last = page.at(-1);
        return {
          items: page.map((r) => buildOf(r, arts.get(r.id))),
          nextCursor: rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
        };
      });
    },

    get(ctx, id) {
      return runRead(db, ctx, (tx) => readBuild(tx, id));
    },

    manifest(ctx, id) {
      return runRead(db, ctx, async (tx) => {
        if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
        const [row] = (
          await tx.execute(sql`SELECT manifest, manifest_sha256 FROM builds WHERE id = ${id}`)
        ).rows as { manifest: BuildManifest | null; manifest_sha256: string | null }[];
        if (!row) throw new ServiceError("not_found", 404);
        if (!row.manifest || !row.manifest_sha256) throw new ServiceError("build_not_started", 409);
        return { sha256: row.manifest_sha256, manifest: row.manifest };
      });
    },

    logs(ctx, id, query) {
      const q = buildLogQuerySchema.parse(query);
      // The cursor is the last `seq` read.
      if (q.cursor !== undefined && !/^(0|[1-9][0-9]{0,15})$/.test(q.cursor)) {
        throw new ServiceError("invalid_cursor", 400);
      }
      const after = q.cursor === undefined ? -1 : Number(q.cursor);
      const limit = q.limit ?? 1000;
      return runRead(db, ctx, async (tx) => {
        const row = await readBuildRow(tx, id);
        if (!row) throw new ServiceError("not_found", 404);
        const lines = (
          await tx.execute(sql`
            SELECT seq, line, ${isoSql("created_at")} AS at FROM build_logs
            WHERE build_id = ${id} AND seq > ${after} ORDER BY seq LIMIT ${limit}`)
        ).rows as { seq: number; line: string; at: string }[];
        const over = ["built", "uploaded", "failed", "cancelled", "draft"].includes(row.state);
        const last = lines.at(-1)?.seq ?? after;
        return {
          items: lines.map((l) => ({ seq: l.seq, line: l.line, at: trimInstant(l.at) })),
          nextCursor: over && lines.length < limit ? null : String(last),
        };
      });
    },

    async artifactFile(ctx, id, name) {
      const key = await runRead(db, ctx, async (tx) => {
        if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
        const [row] = (
          await tx.execute(sql`
            SELECT storage_key FROM build_artifacts WHERE build_id = ${id} AND name = ${name}`)
        ).rows as { storage_key: string | null }[];
        if (!row?.storage_key) throw new ServiceError("not_found", 404);
        return row.storage_key;
      });
      const file = await deps.openFile?.(key);
      if (!file) throw new ServiceError("not_found", 404);
      return { ...file, name };
    },

    inStore(ctx, eventId, platform) {
      return runRead(db, ctx, async (tx) => {
        const [row] = (
          await tx.execute(sql`
            SELECT 1 FROM builds
            WHERE event_id = ${eventId} AND platform = ${platform} AND NOT dry_run
              AND state = 'uploaded'
            LIMIT 1`)
        ).rows;
        return !!row;
      });
    },

    createDraft(ctx, input) {
      const d = buildDraftInputSchema.parse(input);
      const shellVersion = d.shellVersion ?? ownShell;
      return runWrite(db, ctx, "builds:write", async (w) => {
        await requireEvent(w.tx, d.event);
        await assertProduct(w.tx, d.event, "app");
        if (d.caps) capabilitySetOrFail(d.caps);
        const target = await draftTarget(w.tx, d.event, d.platform);
        const [row] = (
          await w.tx.execute(sql`
            INSERT INTO builds (org_id, event_id, platform, shell_version, build_number,
              release_notes, target, dry_run, caps, created_by)
            VALUES (${ctx.orgId}, ${d.event}, ${d.platform}, ${shellVersion},
              ${d.buildNumber ?? null},
              ${JSON.stringify(d.releaseNotes ?? {})}::jsonb, ${target},
              ${d.dryRun ?? false}, ${d.caps ? sql`${pgArray(d.caps)}::text[]` : null}, ${ctx.userId})
            RETURNING id`)
        ).rows as { id: string }[];
        const build = { id: row!.id, platform: d.platform };
        auditBuild(w, "create", build, {
          eventId: d.event,
          shellVersion,
          ...(d.buildNumber ? { buildNumber: d.buildNumber } : {}),
          target,
          dryRun: d.dryRun ?? false,
        });
        return readBuild(w.tx, row!.id);
      });
    },

    updateDraft(ctx, id, patch) {
      const p = buildDraftUpdateSchema.parse(patch);
      return runWrite(db, ctx, "builds:write", async (w) => {
        const row = await readBuildRow(w.tx, id, true);
        if (!row) throw new ServiceError("not_found", 404);
        if (row.state !== "draft") throw new ServiceError("build_not_draft", 409);
        await assertProduct(w.tx, row.event_id, "app");
        if (p.caps) capabilitySetOrFail(p.caps);
        const sets = [];
        if (p.platform !== undefined) {
          sets.push(sql`platform = ${p.platform}`);
          sets.push(sql`target = ${await draftTarget(w.tx, row.event_id, p.platform)}`);
        }
        if (p.shellVersion !== undefined) sets.push(sql`shell_version = ${p.shellVersion}`);
        if (p.buildNumber !== undefined) sets.push(sql`build_number = ${p.buildNumber}`);
        if (p.releaseNotes !== undefined) {
          sets.push(sql`release_notes = ${JSON.stringify(p.releaseNotes)}::jsonb`);
        }
        if (p.dryRun !== undefined) sets.push(sql`dry_run = ${p.dryRun}`);
        if (p.caps !== undefined)
          sets.push(sql`caps = ${p.caps ? sql`${pgArray(p.caps)}::text[]` : null}`);
        if (sets.length) {
          await w.tx.execute(
            sql`UPDATE builds SET ${sql.join(sets, sql`, `)}, updated_at = now() WHERE id = ${id}`,
          );
          auditBuild(
            w,
            "update",
            { id, platform: p.platform ?? row.platform },
            {
              fields: Object.keys(p).sort(),
            },
          );
        }
        return readBuild(w.tx, id);
      });
    },

    async deleteDraft(ctx, id) {
      await runWrite(db, ctx, "builds:write", async (w) => {
        const row = await readBuildRow(w.tx, id, true);
        if (!row) throw new ServiceError("not_found", 404);
        if (row.state !== "draft") throw new ServiceError("build_not_draft", 409);
        await w.tx.execute(sql`DELETE FROM builds WHERE id = ${id}`);
        auditBuild(w, "delete", row);
      });
    },

    async start(ctx, id) {
      requirePerson(ctx);
      // Refused before the content is read, and recorded like any refusal.
      await runRead(db, ctx, async () => null, "builds:start");
      // A suspended organization starts no build; a rollout skips its apps.
      await requireActive(db, ctx.orgId);
      const p = await prepare(ctx, id);
      const started = await runWrite(db, ctx, "builds:start", async (w) => {
        const row = await readBuildRow(w.tx, id, true);
        if (!row) throw new ServiceError("not_found", 404);
        if (row.state !== "draft") throw new ServiceError("build_not_draft", 409);
        // The draft changed while its content was read: the person starts it again.
        if (row.updated_at !== p.row.updated_at) throw new ServiceError("build_changed", 409);
        await assertProduct(w.tx, row.event_id, "app");
        const highest = await highestBuildNumber(w.tx, row.event_id, row.platform);
        if (row.build_number !== null && row.build_number <= highest && !row.dry_run) {
          throw new ServiceError("build_number_taken", 409, { highest });
        }
        const buildNumber = row.build_number ?? highest + 1;
        const identity = p.identity!;
        const version = await storeVersion(w.tx, row.event_id, identity.version);
        const manifest: BuildManifest = {
          manifestVersion: MANIFEST_VERSION,
          buildId: id,
          orgId: ctx.orgId,
          eventId: row.event_id,
          platform: row.platform,
          shellVersion: row.shell_version,
          version,
          buildNumber,
          target: p.target,
          dryRun: row.dry_run,
          ring: identity.ring,
          identity: {
            appId: p.appId,
            displayName: identity.display_name,
            defaultLocale: p.defaultLocale,
            urlScheme: identity.url_scheme,
            splashColor: p.splashColor,
          },
          api: { baseUrl: p.apiUrl, event: row.event_id },
          linkHosts: p.links.hosts,
          linkPath: p.links.path,
          assets: p.assets.map((a) => ({
            role: a.role,
            sha256: a.file.sha256,
            size: a.file.size,
            contentType: a.file.contentType,
          })),
          content: {
            defaultLocale: p.content.defaultLocale,
            locales: p.content.locales,
            appVersion: p.media.version,
            snapshots: p.content.snapshots,
            files: [...p.content.files].map(([path, f]) => ({
              path,
              sha256: f.sha256,
              size: f.size,
              contentType: f.contentType,
            })),
          },
          releaseNotes: row.release_notes,
          credentials: row.dry_run
            ? []
            : buildCredentials(row.platform, p.target).map((kind) => ({
                kind,
                updatedAt: p.creds.get(kind)!.updatedAt,
              })),
          store:
            row.platform === "ios"
              ? identity.apple_team_id
                ? { ios: { teamId: identity.apple_team_id, ascAppId: identity.asc_app_id } }
                : {}
              : {
                  android: {
                    packageName: p.appId,
                    firebase: p.firebase,
                  },
                },
          source,
          toolchain: deps.toolchain ?? BUILD_TOOLCHAIN,
          createdAt: now()
            .toISOString()
            .replace(/\.\d{3}Z$/, "Z"),
        };
        buildManifestSchema.parse(manifest);
        const name = contentName(manifest);
        const stored: [string, FrozenFile][] = [
          ...p.content.files,
          ...p.assets.map((a) => [a.role, a.file] as [string, FrozenFile]),
        ];
        for (const [path, f] of stored) {
          if (f.storageKey !== undefined) {
            // A tile file is named, not copied. Under its name's lock, which `map.tiles_cleanup`
            // holds while it decides, it is checked to be there still; once this commits, the
            // row keeps it there.
            await lockTileName(w.tx, ctx.orgId, f.sha256);
            if (!(await deps.mapTilesFile?.(ctx.orgId, f.sha256))) {
              throw new ServiceError("map_file_missing", 409, { path });
            }
            await w.tx.execute(sql`
              INSERT INTO build_files (org_id, sha256, content_type, size, storage_key)
              VALUES (${ctx.orgId}, ${f.sha256}, ${f.contentType}, ${f.size}, ${f.storageKey})
              ON CONFLICT DO NOTHING`);
            continue;
          }
          await w.tx.execute(sql`
            INSERT INTO build_files (org_id, sha256, content_type, size, body)
            VALUES (${ctx.orgId}, ${f.sha256}, ${f.contentType}, ${f.size}, ${f.body})
            ON CONFLICT DO NOTHING`);
        }
        await w.tx.execute(sql`
          UPDATE builds SET state = 'requested', version = ${manifest.version},
            target = ${p.target}, build_number = ${buildNumber}, manifest = ${JSON.stringify(manifest)}::jsonb,
            manifest_sha256 = ${name}, requested_by = ${ctx.userId}, requested_at = now(),
            updated_at = now()
          WHERE id = ${id}`);
        auditBuild(w, "start", row, {
          version: manifest.version,
          buildNumber,
          manifestSha256: name,
          target: p.target,
          dryRun: row.dry_run,
        });
        return readBuild(w.tx, id);
      });
      deps.onRequested?.(started.platform);
      return started;
    },

    async promote(ctx, id) {
      requirePerson(ctx);
      // Refused before anything is read, and recorded like any refusal.
      await runRead(db, ctx, async () => null, "builds:start");
      await requireActive(db, ctx.orgId);
      // The store is asked before anything is written. What the write below refuses (a build
      // that is not there, has no manifest, or lacks a credential) it refuses in its own words.
      const asked = await runRead(db, ctx, async (tx) => {
        const from = await readBuildRow(tx, id);
        if (!from) return null;
        const [stored] = (await tx.execute(sql`SELECT manifest FROM builds WHERE id = ${id}`))
          .rows as { manifest: BuildManifest | null }[];
        const creds = await credentialRefs(tx, box, from.event_id);
        const readable = PLATFORM_CREDENTIALS[from.platform].every((k) => creds.get(k)?.readable);
        return promotable(from) && stored?.manifest && readable
          ? { from, appId: stored.manifest.identity.appId }
          : null;
      });
      if (asked) {
        await checkStore(ctx, asked.from.event_id, asked.from.platform, asked.appId, true);
      }
      const promotion = await runWrite(db, ctx, "builds:start", async (w) => {
        // The lock makes two promotions of one build wait for each other.
        const from = await readBuildRow(w.tx, id, true);
        if (!from) throw new ServiceError("not_found", 404);
        await assertProduct(w.tx, from.event_id, "app");
        if (!promotable(from)) throw new ServiceError("build_not_promotable", 409);
        // A promotion that failed or was cancelled may be tried again.
        const [other] = (
          await w.tx.execute(sql`
            SELECT id FROM builds WHERE promotes = ${id}
              AND state IN ('requested', 'claimed', 'building', 'uploaded') LIMIT 1`)
        ).rows as { id: string }[];
        if (other) throw new ServiceError("build_already_promoted", 409, { build: other.id });
        // Only what talks to the store: nothing is signed.
        const kinds = PLATFORM_CREDENTIALS[from.platform];
        const creds = await credentialRefs(w.tx, box, from.event_id);
        const missing = kinds.filter((k) => !creds.get(k)?.readable).map((k) => `credentials.${k}`);
        if (missing.length) throw new ServiceError("build_incomplete", 409, { missing });
        const [stored] = (await w.tx.execute(sql`SELECT manifest FROM builds WHERE id = ${id}`))
          .rows as { manifest: BuildManifest }[];
        const [made] = (await w.tx.execute(sql`SELECT gen_random_uuid() AS id`)).rows as {
          id: string;
        }[];
        const manifest: BuildManifest = {
          ...stored!.manifest,
          buildId: made!.id,
          target: "store",
          promotes: id,
          credentials: kinds.map((kind) => ({ kind, updatedAt: creds.get(kind)!.updatedAt })),
          createdAt: now()
            .toISOString()
            .replace(/\.\d{3}Z$/, "Z"),
        };
        buildManifestSchema.parse(manifest);
        const name = contentName(manifest);
        await w.tx.execute(sql`
          INSERT INTO builds (id, org_id, event_id, platform, state, shell_version, version,
            build_number, release_notes, target, dry_run, caps, promotes, manifest,
            manifest_sha256, created_by, requested_by, requested_at)
          VALUES (${made!.id}, ${ctx.orgId}, ${from.event_id}, ${from.platform}, 'requested',
            ${from.shell_version}, ${from.version}, ${from.build_number},
            ${JSON.stringify(from.release_notes)}::jsonb, 'store', false,
            ${from.caps ? sql`${pgArray(from.caps)}::text[]` : null}, ${id},
            ${JSON.stringify(manifest)}::jsonb, ${name}, ${ctx.userId}, ${ctx.userId}, now())`);
        auditBuild(
          w,
          "promote",
          { id: made!.id, platform: from.platform },
          {
            promotes: id,
            version: from.version,
            buildNumber: from.build_number,
            manifestSha256: name,
          },
        );
        return readBuild(w.tx, made!.id);
      });
      deps.onRequested?.(promotion.platform);
      return promotion;
    },

    async cancel(ctx, id) {
      requirePerson(ctx);
      return runWrite(db, ctx, "builds:start", async (w) => {
        const row = await readBuildRow(w.tx, id, true);
        if (!row) throw new ServiceError("not_found", 404);
        if (!["requested", "claimed", "building"].includes(row.state)) {
          throw new ServiceError("build_not_running", 409);
        }
        await w.tx.execute(sql`
          UPDATE builds SET state = 'cancelled', job_token_hash = NULL, lease_until = NULL,
            finished_at = now(), updated_at = now()
          WHERE id = ${id}`);
        auditBuild(w, "cancel", row, { from: row.state });
        return readBuild(w.tx, id);
      });
    },
  };
}

function capabilitySetOrFail(caps: string[]): void {
  try {
    capabilitySet(caps);
  } catch {
    throw new ServiceError("invalid_caps", 400, { field: "caps" });
  }
}
