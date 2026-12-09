/**
 * Data feeds: `GET /v1/feeds/{collection}?edition=<id>&locale=<tag>&since=<cursor>`, for every
 * collection (`sessions`, `participants`, ..., and `collection:<key>`).
 *
 * Positions. Every write of a feed row records its transaction id (`xid`) and a sequence value
 * (`seq`). A feed serves rows in `(xid, seq)` order, and only rows whose transaction is older than
 * the oldest transaction still running when the query starts (`pg_snapshot_xmin`). Those
 * transactions have all ended, so every row they wrote is visible, and every later write gets a
 * transaction id at or above that bound. A row can therefore never appear behind a cursor already
 * handed out, which "seq > cursor" alone cannot promise: sequence values are taken before commit,
 * so a slow transaction can commit a lower seq after a higher one was served. The cost is latency:
 * a write shows up once every transaction that started before it has ended.
 *
 * Cursor. An opaque position (`feed-cursor.ts`): the position of the last row served, or the request's own cursor when nothing was served.
 * The cursor depends only on the data, so an unchanged feed keeps its ETag. It never moves
 * backwards.
 *
 * Heads. `feedHeads` gives the cursor each feed of an edition ends at: the position of its last
 * row a read would serve now. The snapshot pointer carries them, so a client whose stored cursor
 * is at a feed's head knows a read would bring nothing and does not make it.
 *
 * Epoch. Transaction ids belong to the Postgres cluster, so after a restore into another cluster
 * the stored ids, and the cursors clients hold, mean nothing. `odeon restore` runs
 * `odeon_feed_rebase()`, which moves every row below any snapshot's xmin and
 * starts a new epoch. A cursor from another epoch is answered as a full sync with a cursor in the
 * current epoch.
 *
 * Pages are the exception to the next paragraph: the `pages` feed serves the live
 * version of the site, which a publish, a rollback or an unpublish writes to `pages.live_item`.
 *
 * Public state. Every row of the feed's scope is served at its position: as an upsert when it is
 * public (published and its time has come, not deleted, and in the requested edition), otherwise
 * as a tombstone at its `updatedAt`. First syncs carry tombstones too, so a client retrying a
 * cursorless request across an item being hidden never brings it back. An item that becomes public
 * again is written (touched) at that moment, so its upsert's `updatedAt` is later than the
 * tombstone's `deletedAt`.
 *
 * A map feature is public only while its map and its target (a place or a custom item) are too;
 * its `updatedAt` is the latest of those rows', as a participant's is the later of the
 * participant's and its lineup entry's.
 *
 * Scope. Every feed is addressed by an edition.
 * - Sessions, maps and map features belong to it.
 * - Participants, activities, places, partners and promos belong to the event, and an edition's
 *   feed serves those with an entry in it (a definition's `entries`): an item is public there while its
 *   entry is. A promo is served whatever its entry's dates, which clients apply.
 * - Articles and FAQs are the event's with no edition or this edition (one of another edition is a
 *   tombstone here), and so are custom collection items.
 * - Tags, categories, seasons, activity types, pages, forms and the custom collections' definitions
 *   (`collections`) are the event's. A collection has no publication status: the `collections` feed serves every
 *   collection that is not deleted. A deleted custom collection keeps its feed, which serves its
 *   items' tombstones.
 * - Media is the whole organization's library.
 *
 * Removed rows. A deleted row can be removed for good (a resource's `purge`). What it was serving
 * is copied to `feed_tombstones` first (`keepTombstones`): the id, the tombstone's time and the
 * row's position, under the feed's name and scope. A feed reads its rows and those markers
 * together, in position order, so the stream a cursor walks is the same before and after a
 * removal. A custom collection removed for good leaves its items' markers under `collection:<key>`:
 * the feed keeps answering with them, and a new collection with that key serves them with its own
 * items.
 *
 * One id can be in a feed twice (a participant taken off a lineup and put back has two entries;
 * an id removed for good and created again has a marker and a row). Each is served at its
 * position, and a client's merge keeps the later one.
 *
 * Content. Items are flattened to one locale by the Rust core along the chain `locale`, its
 * prefixes, then the event's default locale. A required field that none of those holds falls back
 * to the event's other enabled locales, in order. A session item is `sessionItem` of the schema: it
 * lists only the activities and participants public in its edition, and its title and picture are
 * derived from its label and what it names; one that names nothing public and has no label is not
 * served. An activity item lists only the participants public in its edition. A promo carries its
 * image's size, alt text and URL from the media item; one whose image is gone is served as a
 * tombstone.
 *
 * Definitions. Which resources are served, and how, is on their definitions (`ResourceDef.feed`,
 * `resources/defs.ts`): the feed's name, and through the definition its table, scope, entry join
 * and status. What one feed does besides the generic read is a hook of its definition
 * (`FeedSpec`, implemented in `resources/feeds.ts`), so nothing here names a feed. What stays
 * here is the protocol: positions, cursors, epochs, markers, paging, and the feeds of custom
 * collections, which are not resources but made at runtime, one per collection key.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  CUSTOM_FEED,
  customFeedKey,
  customFeedName,
  FEED_COLLECTIONS,
  feedSchemaFor,
  localeTag,
  unwrapSchema,
  uuid,
  type FeedResponse,
  type Proto,
  type Tombstone,
} from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { CoreBinding } from "./binding.ts";
import { ServiceError } from "./errors.ts";
import { decodeCursor, encodeCursor, type FeedPosition } from "./feed-cursor.ts";
import { flattenDocs, type FeedEvent } from "./feed-items.ts";
import type { FeedScopeKind } from "./live/index.ts";
import type { MediaAddress } from "./media/urls.ts";
import type {
  Doc,
  FeedPageContext,
  FeedScope,
  ResourceDef,
  ResourceFeed,
  Row,
} from "./resources/define.ts";
import { resourceDefs } from "./resources/defs.ts";
import { publicNow } from "./resources/feeds.ts";
import { rawDocFromRow, selectList, parseDoc } from "./resources/store.ts";
import { trimInstant } from "./time.ts";
import { publicLookup } from "./organizations/suspension.ts";

export const FEED_LIMIT_DEFAULT = 500;
export const FEED_LIMIT_MAX = 1000;

/** Translatable fields of an entity, and the ones its item requires. */
function fieldsOf(def: ResourceDef, item: z.ZodObject) {
  const shape = item.shape as Record<string, z.ZodType>;
  return {
    fields: def.translatable,
    required: def.translatable.filter((k) => shape[k] && !unwrapSchema(shape[k]).optional),
  };
}

export interface FeedRequest {
  /** Feed name: `sessions`, `participants`, ..., or `collection:<key>`. */
  collection: string;
  editionId: string;
  /** Defaults to the event's default locale. */
  locale?: string;
  since?: string;
  limit?: number;
  proto: Proto;
  /** The public URL of a media item: media upserts carry it as `url`. */
  mediaUrl?: (m: MediaAddress) => string;
  /** The public URL of a map's tile file: `maps` upserts carry it as `tilesUrl`. */
  mapTilesUrl?: (orgId: string, name: string) => string;
}

/** A definition served in a feed. */
type Served = ResourceDef & { feed: ResourceFeed };

const servedDefs = resourceDefs.filter((d): d is Served => d.feed !== undefined);

/** The served definitions with a feed of their own name, in the feeds' order. */
const FEEDS: ReadonlyMap<string, Served> = new Map(
  FEED_COLLECTIONS.map((name) => [name, servedDefs.find((d) => d.feed.name === name)!]),
);
/** The items of custom collections: one definition, a feed per collection. */
const CUSTOM = servedDefs.find((d) => d.feed.name === CUSTOM_FEED)!;

/**
 * A resource served through its entries: an edition's feed reads the entries (`le`) joined to the
 * event's item they name (`t`), at the entry's position. A write of the item touches its entries
 * (`odeon_participant_changed`, `odeon_place_changed`, `odeon_partner_changed`,
 * `odeon_promo_changed`). The item has no publication state of its own: it is public in the
 * edition while its entry is.
 */
const entryJoin = (def: Served & { entries: NonNullable<ResourceDef["entries"]> }) =>
  sql`${sql.raw(def.entries.table)} le
    JOIN ${sql.raw(def.tableName)} t ON t.id = le.${sql.raw(def.entries.column)}`;

const throughEntries = (
  def: Served,
): def is Served & { entries: { table: string; column: string } } => def.entries !== undefined;

/** The rows a feed reads, when not through entries: the table and the definition's joins. */
const rowsOf = (def: Served) =>
  def.feed.join
    ? sql`${sql.raw(def.tableName)} t ${def.feed.join}`
    : sql`${sql.raw(def.tableName)} t`;

/** The time of a row's last change: its own, an entry's with its item's, or its joins' too. */
const timeOf = (def: Served) =>
  throughEntries(def)
    ? sql`greatest(t.updated_at, le.updated_at)`
    : def.feed.touchedBy?.length
      ? sql.raw(
          `greatest(${["t", ...def.feed.touchedBy].map((a) => `${a}.updated_at`).join(", ")})`,
        )
      : sql`t.updated_at`;

type FeedRow = Row & {
  _epoch: string;
  _resume: boolean;
  /** The horizon the rows were read under. Absent from the markers' statement. */
  _xmin?: string;
  _xid: string;
  _seq: string;
  _public: boolean;
  _time: string;
  _beyond: boolean;
};

interface Scope extends FeedScope {
  collectionId: string | null;
  collectionSchema: Record<string, unknown> | null;
}

/** Where a feed's positions are: the table whose `(xid, seq)` orders it, and its rows of the scope. */
function positionsOf(def: Served, s: Omit<Scope, "collectionSchema">) {
  if (throughEntries(def))
    return {
      table: sql`${sql.raw(def.entries.table)} le`,
      alias: "le",
      where: sql`le.edition_id = ${s.editionId}`,
    };
  const scope = def.feed.scope;
  return {
    table: sql`${sql.raw(def.tableName)} t`,
    alias: "t",
    where:
      scope === "edition"
        ? sql`t.edition_id = ${s.editionId}`
        : scope === "event"
          ? sql`t.event_id = ${s.eventId}`
          : scope === "collection"
            ? sql`t.collection_id = ${s.collectionId}`
            : sql`t.org_id = ${s.orgId}`,
  };
}

/** The horizon and the feed epoch of the organization in `odeon.org_id`, from one snapshot. */
const SNAP = sql`SELECT pg_snapshot_xmin(pg_current_snapshot()) AS xmin,
  pg_snapshot_xmax(pg_current_snapshot()) AS xmax,
  greatest(
    coalesce((SELECT (value #>> '{}')::bigint FROM instance_settings
              WHERE key = 'feed.epoch'), 0),
    coalesce((SELECT feed_epoch FROM organizations
              WHERE id = current_setting('odeon.org_id', true)), 0)) AS epoch`;

/**
 * The head of every feed of an edition, by feed name: the cursor a read of the feed to its end
 * would answer now, for any locale. A client that holds it has every row the feed serves; one
 * that holds an earlier cursor, none, or one of another epoch, reads the feed.
 *
 * Like a feed read, it sees only rows behind the horizon, so a head never names a row a read
 * could not serve yet. Every custom collection of the event has its head, deleted ones included,
 * and so has the feed of one removed for good, which still serves its items' tombstones.
 * Call it inside `withOrg` of the edition's organization.
 *
 * `settled`: no transaction that writes was running in the cluster, so no row of any feed waited
 * behind the horizon, and a read made later finds these heads unless a change is announced.
 */
export async function feedHeads(
  tx: Tx,
  s: { orgId: string; eventId: string; editionId: string },
): Promise<{ heads: Record<string, string>; settled: boolean }> {
  // The later of a feed's last row and its last marker (a row removed for good).
  const last = (at: ReturnType<typeof positionsOf>, feed: SQL, scope: SQL) => {
    const p = sql.raw(at.alias);
    return sql`(SELECT x.xid::text || ' ' || x.seq::text FROM (
        (SELECT ${p}.xid, ${p}.seq FROM ${at.table}
          WHERE ${at.where} AND ${p}.xid < snap.xmin
          ORDER BY ${p}.xid DESC, ${p}.seq DESC LIMIT 1)
        UNION ALL
        (SELECT ft.xid, ft.seq FROM feed_tombstones ft
          WHERE ft.feed = ${feed} AND ft.scope = ${scope} AND ft.xid < snap.xmin
          ORDER BY ft.xid DESC, ft.seq DESC LIMIT 1)
      ) x ORDER BY x.xid DESC, x.seq DESC LIMIT 1)`;
  };
  const fixed = [...FEEDS].map(
    ([name, def]) =>
      sql`SELECT ${name}::text AS feed, ${last(
        positionsOf(def, { ...s, collectionId: null }),
        sql`${name}::text`,
        markerScope(def, s),
      )} AS pos`,
  );
  const rows = (
    await tx.execute(sql`
      WITH snap AS (${SNAP})
      SELECT snap.epoch::text AS epoch, snap.xmin = snap.xmax AS settled, h.feed, h.pos
      FROM snap, LATERAL (
        ${sql.join(fixed, sql` UNION ALL `)}
        UNION ALL
        SELECT k.feed, ${last(
          {
            table: sql`collection_items t`,
            alias: "t",
            where: sql`t.collection_id = (SELECT c.id FROM collections c
              WHERE c.event_id = ${s.eventId} AND 'collection:' || c.key = k.feed)`,
          },
          sql`k.feed`,
          markerScope(CUSTOM, s),
        )}
        FROM (
          SELECT 'collection:' || c.key AS feed FROM collections c WHERE c.event_id = ${s.eventId}
          UNION
          SELECT ft.feed FROM feed_tombstones ft
          WHERE ft.scope = ${s.eventId}::uuid::text AND ft.feed LIKE 'collection:%'
        ) k
      ) h`)
  ).rows as { epoch: string; settled: boolean; feed: string; pos: string | null }[];
  const heads: Record<string, string> = {};
  for (const r of rows) {
    const [xid, seq] = r.pos ? r.pos.split(" ") : ["0", "0"];
    heads[r.feed] = encodeCursor({ epoch: BigInt(r.epoch), xid: BigInt(xid!), seq: BigInt(seq!) });
  }
  return { heads, settled: rows.every((r) => r.settled) };
}

function selectRows(def: Served, s: Scope, since: FeedPosition, limit: number) {
  const feed = def.feed;
  let from: SQL;
  let isPublic: SQL;
  if (throughEntries(def)) {
    from = entryJoin(def);
    isPublic = sql`${publicNow("t", false)} AND ${publicNow("le", true)}`;
  } else {
    from = rowsOf(def);
    isPublic = publicNow("t", def.hasStatus);
    if (feed.editionField) {
      isPublic = sql`${isPublic} AND (t.edition_id IS NULL OR t.edition_id = ${s.editionId})`;
    }
  }
  if (feed.public) isPublic = sql`${isPublic} AND ${feed.public(s)}`;
  let extra = feed.select ? sql`, ${feed.select}` : sql``;
  if (feed.stored) {
    const column = sql.raw(`t.${feed.stored}`);
    isPublic = sql`${column} IS NOT NULL`;
    extra = sql`${extra}, ${column} AS _stored`;
  }
  const time = timeOf(def);
  const at = positionsOf(def, s);
  const where = at.where;
  const posTable = at.table;
  const p = sql.raw(at.alias);
  // One statement, so the xmin bound, the epoch and the rows come from the same snapshot. A cursor
  // from another epoch reads from the start (resume is false). `_beyond`: a committed row of the
  // scope waits behind the horizon, so a later read may serve a row this one could not.
  return sql`
    WITH snap AS (${SNAP}), pos AS (
      SELECT xmin, epoch, epoch = ${since.epoch.toString()}::bigint AS resume FROM snap
    )
    SELECT pos.epoch::text AS _epoch, pos.resume AS _resume, pos.xmin::text AS _xmin,
      EXISTS (SELECT 1 FROM ${posTable} WHERE ${where} AND ${p}.xid >= pos.xmin) AS _beyond,
      page.*
    FROM pos LEFT JOIN LATERAL (
      SELECT ${selectList(def)} ${extra}, ${p}.xid::text AS _xid, ${p}.seq::text AS _seq,
        (${isPublic}) AS _public,
        to_char((${time}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS _time
      FROM ${from}
      WHERE ${where}
        AND (${p}.xid, ${p}.seq) > (
          CASE WHEN pos.resume THEN ${since.xid.toString()}::xid8 ELSE '0'::xid8 END,
          CASE WHEN pos.resume THEN ${since.seq.toString()}::bigint ELSE 0 END)
        AND ${p}.xid < pos.xmin
      ORDER BY ${p}.xid, ${p}.seq
      LIMIT ${limit + 1}
    ) page ON true`;
}

/** The scope a feed's markers are kept under, as text (see `feed_tombstones`). */
function markerScope(def: Served, s: FeedScope) {
  const scope = def.feed.scope;
  return scope === "edition"
    ? sql`${s.editionId}::uuid::text`
    : scope === "org"
      ? sql`${s.orgId}::text`
      : sql`${s.eventId}::uuid::text`;
}

/**
 * The markers of a feed after `since`: the tombstones of rows removed for good, shaped as
 * `selectRows` shapes rows (`_public` is false). `horizon` is the bound the feed's rows were read
 * under, when they were read first: a marker is served under the same one, so the two statements
 * answer for the same set of finished transactions. A row removed between the two is then read
 * twice, as a row and as its marker, at one position and with one time.
 */
function selectGone(
  feed: string,
  scope: SQL,
  since: FeedPosition,
  limit: number,
  horizon: string | undefined,
) {
  const bound = horizon === undefined ? sql`snap.xmin` : sql`least(snap.xmin, ${horizon}::xid8)`;
  return sql`
    WITH snap AS (${SNAP}), pos AS (
      SELECT ${bound} AS xmin, epoch, epoch = ${since.epoch.toString()}::bigint AS resume FROM snap
    )
    SELECT pos.epoch::text AS _epoch, pos.resume AS _resume,
      EXISTS (SELECT 1 FROM feed_tombstones ft
        WHERE ft.feed = ${feed} AND ft.scope = ${scope} AND ft.xid >= pos.xmin) AS _beyond,
      page.*
    FROM pos LEFT JOIN LATERAL (
      SELECT ft.id, ft.xid::text AS _xid, ft.seq::text AS _seq, false AS _public,
        to_char(ft.deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS _time
      FROM feed_tombstones ft
      WHERE ft.feed = ${feed} AND ft.scope = ${scope}
        AND (ft.xid, ft.seq) > (
          CASE WHEN pos.resume THEN ${since.xid.toString()}::xid8 ELSE '0'::xid8 END,
          CASE WHEN pos.resume THEN ${since.seq.toString()}::bigint ELSE 0 END)
        AND ft.xid < pos.xmin
      ORDER BY ft.xid, ft.seq
      LIMIT ${limit + 1}
    ) page ON true`;
}

/**
 * Keeps the tombstones of rows about to be removed for good: one marker per feed, scope and id
 * the rows `column = value` of `def`'s table are served as, at each row's position and with the
 * time the feed gives its tombstone. Nothing for a table no feed reads positions from (a
 * participant is served through its lineup entries, which are removed, and kept, first). Call it
 * before the DELETE, in the same transaction.
 */
export async function keepTombstones(
  tx: Tx,
  def: ResourceDef,
  column: string,
  value: string,
): Promise<void> {
  let feed: SQL;
  let from: SQL;
  let alias = "t";
  let scope = "t.event_id::text";
  // The rows of an entries table are served as the items they name.
  const item = servedDefs.find((d) => d.entries?.table === def.tableName);
  const own = servedDefs.find((d) => d === def && !d.entries);
  const served = item ?? own;
  // Nothing for a table no feed reads positions from.
  if (!served) return;
  const time = timeOf(served);
  if (throughEntries(served)) {
    feed = sql`${served.feed.name}::text`;
    from = entryJoin(served);
    alias = "le";
    scope = "le.edition_id::text";
  } else if (served.feed.scope === "collection") {
    // A custom item's feed is its collection's, named by the collection's key.
    feed = sql`'collection:' || c.key`;
    from = sql`${sql.raw(served.tableName)} t JOIN collections c ON c.id = t.collection_id`;
  } else {
    feed = sql`${served.feed.name}::text`;
    from = rowsOf(served);
    if (served.feed.scope === "edition") scope = "t.edition_id::text";
    if (served.feed.scope === "org") scope = "t.org_id";
  }
  const p = sql.raw(alias);
  // One id can be served by several of the rows (two removed entries of one participant in an
  // edition): its marker is the later position, as it is against a marker already there.
  await tx.execute(sql`
    INSERT INTO feed_tombstones (org_id, feed, scope, id, deleted_at, xid, seq)
    SELECT DISTINCT ON (x.feed, x.scope, x.id) x.org_id, x.feed, x.scope, x.id, x.time, x.xid, x.seq
    FROM (
      SELECT ${p}.org_id, ${feed} AS feed, ${sql.raw(scope)} AS scope, t.id, (${time}) AS time,
        ${p}.xid, ${p}.seq
      FROM ${from} WHERE ${p}.${sql.raw(column)} = ${value}
    ) x
    ORDER BY x.feed, x.scope, x.id, x.xid DESC, x.seq DESC
    ON CONFLICT (org_id, feed, scope, id) DO UPDATE
      SET deleted_at = EXCLUDED.deleted_at, xid = EXCLUDED.xid, seq = EXCLUDED.seq
      WHERE (EXCLUDED.xid, EXCLUDED.seq) > (feed_tombstones.xid, feed_tombstones.seq)`);
}

/** Docs of public rows, with `updatedAt`. */
async function docsOf(tx: Tx, def: Served, rows: FeedRow[]): Promise<Doc[]> {
  const stamped = (raw: Doc[]) =>
    raw.map((d, i) => ({ ...parseDoc(def, d), updatedAt: trimInstant(rows[i]!._time) }));
  // The item is the document the row keeps, not its fields.
  if (def.feed.stored) return stamped(rows.map((r) => r._stored as Doc));
  const raw = rows.map((r) => rawDocFromRow(def, r));
  if (raw.length) await def.hooks?.readMany?.(tx, raw);
  return stamped(raw);
}

/** One page of a feed, with what the server needs to share it between clients. */
export interface FeedPage {
  feed: FeedResponse<Record<string, unknown>>;
  /** The live channel's scope of this feed: its changes are notified for this scope and id. */
  scope: { kind: FeedScopeKind; id: string };
  /**
   * No committed row of the feed's scope waited behind the horizon when the page was read, so
   * every row committed before the read is in it or before the cursor.
   */
  settled: boolean;
}

/**
 * Builds one page of a feed. Public: the edition id is the address, and the organization is found
 * with `odeon_public_edition`. Throws `ServiceError` for a bad request, or an unknown edition or
 * feed.
 */
export async function collectionFeed(
  db: Db,
  core: CoreBinding,
  req: FeedRequest,
): Promise<FeedResponse<Record<string, unknown>>> {
  return (await collectionFeedPage(db, core, req)).feed;
}

/** `collectionFeed`, with the page's live scope and whether it is settled. */
export async function collectionFeedPage(
  db: Db,
  core: CoreBinding,
  req: FeedRequest,
): Promise<FeedPage> {
  const limit = req.limit ?? FEED_LIMIT_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > FEED_LIMIT_MAX) {
    throw new ServiceError("invalid_limit", 400);
  }
  if (req.locale !== undefined && !localeTag.safeParse(req.locale).success) {
    throw new ServiceError("invalid_locale", 400);
  }
  const key = customFeedKey(req.collection);
  const def = key === null ? FEEDS.get(req.collection) : CUSTOM;
  if (feedSchemaFor(req.collection) === null || !def) {
    throw new ServiceError("feed_not_found", 404);
  }
  // No cursor: a first sync from the start. Epoch -1 matches no epoch.
  const since =
    req.since === undefined ? { epoch: -1n, xid: 0n, seq: 0n } : decodeCursor(req.since);
  if (!since) throw new ServiceError("invalid_cursor", 400);
  if (!uuid.safeParse(req.editionId).success) throw new ServiceError("edition_not_found", 404);

  // A suspended organization's feeds answer 503, checked in the same query.
  const [owner] = await publicLookup<{ org_id: string; event_id: string }>(
    db,
    sql`odeon_public_edition(${req.editionId})`,
  );
  if (!owner) throw new ServiceError("edition_not_found", 404);

  return withOrg(db, owner.org_id, async (tx) => {
    const [ev] = (
      await tx.execute(
        sql`SELECT default_locale, enabled_locales FROM events WHERE id = ${owner.event_id}`,
      )
    ).rows as { default_locale: string; enabled_locales: string[] }[];
    if (!ev) throw new ServiceError("edition_not_found", 404);
    const event: FeedEvent = {
      defaultLocale: ev.default_locale,
      enabledLocales: ev.enabled_locales,
    };
    const scope: Scope = {
      orgId: owner.org_id,
      eventId: owner.event_id,
      editionId: req.editionId,
      collectionId: null,
      collectionSchema: null,
    };
    // The collection of a custom feed. A deleted one keeps its feed, and the feed of one removed
    // for good is its items' markers alone.
    let collection = true;
    if (key !== null) {
      const [c] = (
        await tx.execute(
          sql`SELECT id, json_schema FROM collections WHERE event_id = ${owner.event_id} AND key = ${key}`,
        )
      ).rows as { id: string; json_schema: Record<string, unknown> }[];
      if (c) {
        scope.collectionId = c.id;
        scope.collectionSchema = c.json_schema;
      } else collection = false;
    }
    const feedName = key === null ? req.collection : `collection:${key}`;

    const rows = collection
      ? ((await tx.execute(selectRows(def, scope, since, limit))).rows as FeedRow[])
      : [];
    const gone = (
      await tx.execute(
        selectGone(feedName, markerScope(def, scope), since, limit, rows[0]?._xmin ?? undefined),
      )
    ).rows as FeedRow[];
    const markers = gone.filter((r) => r.id != null);
    if (!collection && !markers.length) {
      // No collection has this key, and none that had it left a tombstone behind `since`: the
      // feed exists only if one left any.
      const any = await tx.execute(sql`SELECT 1 FROM feed_tombstones
        WHERE feed = ${feedName} AND scope = ${markerScope(def, scope)} LIMIT 1`);
      if (!any.rows.length) throw new ServiceError("feed_not_found", 404);
    }
    const head = rows[0] ?? gone[0]!;
    const epoch = BigInt(head._epoch);
    // Rows and markers in one order, the feed's: by position.
    const at = (r: FeedRow) => [BigInt(r._xid), BigInt(r._seq)] as const;
    const inOrder = [...rows.filter((r) => r.id != null), ...markers].sort((a, b) => {
      const [ax, as] = at(a);
      const [bx, bs] = at(b);
      return ax < bx ? -1 : ax > bx ? 1 : as < bs ? -1 : as > bs ? 1 : 0;
    });
    const served = inOrder.length > limit ? inOrder.slice(0, limit) : inOrder;
    const last = served.at(-1);
    const next: FeedPosition = last
      ? { epoch, xid: BigInt(last._xid), seq: BigInt(last._seq) }
      : head._resume
        ? since
        : { epoch, xid: 0n, seq: 0n };

    const live = served.filter((r) => r._public);
    const tombstones: Tombstone[] = served
      .filter((r) => !r._public)
      .map((r) => ({ id: r.id as string, deletedAt: trimInstant(r._time) }));
    const locale = req.locale ?? event.defaultLocale;
    const docs = await docsOf(tx, def, live);
    const page: FeedPageContext = {
      tx,
      core,
      scope,
      rows: live,
      docs,
      locale,
      event,
      collectionSchema: scope.collectionSchema,
      ...(req.mediaUrl ? { mediaUrl: req.mediaUrl } : {}),
      ...(req.mapTilesUrl ? { mapTilesUrl: req.mapTilesUrl } : {}),
    };
    const { fields, required } = fieldsOf(def, def.entity.itemSchema);
    let upserts = def.feed.flatten
      ? def.feed.flatten(docs, page)
      : flattenDocs(core, docs, fields, required, locale, event);
    if (def.feed.finish) {
      const finished = await def.feed.finish(upserts, page);
      upserts = finished.items;
      // A public row whose item cannot be served is a tombstone at its time.
      for (const id of finished.gone ?? []) {
        const r = live.find((x) => x.id === id)!;
        tombstones.push({ id, deletedAt: trimInstant(r._time) });
      }
    }

    const schema = feedSchemaFor(req.collection)!;
    const feed = schema.parse({
      proto: req.proto,
      collection: key === null ? req.collection : customFeedName(key),
      cursor: encodeCursor(next),
      epoch: Number(epoch),
      full: !head._resume,
      more: inOrder.length > limit,
      upserts,
      tombstones,
    }) as unknown as FeedResponse<Record<string, unknown>>;
    const liveScope: FeedPage["scope"] =
      def.feed.scope === "edition"
        ? // Notifications carry ids as Postgres prints them: lowercase.
          { kind: "edition", id: req.editionId.toLowerCase() }
        : def.feed.scope === "org"
          ? { kind: "org", id: owner.org_id }
          : { kind: "event", id: owner.event_id };
    return { feed, scope: liveScope, settled: !rows[0]?._beyond && !gone[0]!._beyond };
  });
}
