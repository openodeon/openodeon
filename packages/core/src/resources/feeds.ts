/**
 * What each served resource's feed does besides the generic read (`feed.ts`): the `FeedSpec`
 * fields `defs.ts` puts on its definition, without the feed's name.
 *
 * - Sessions name something public, and are served as `sessionItem` makes them. One that sells
 *   natively shows its derived ticket sales (`tickets/derive.ts`).
 * - Participants, activities, places, partners and promos carry what their entry in the edition
 *   holds (`ENTRY_POSITION`, ...), read from the entry (`le`).
 * - A map feature is public with its map and its target.
 * - A page is the live version's, kept in `live_item`.
 * - Activity types and forms hold translatable text below their top level.
 * - Maps and media carry addresses the server makes.
 * - A custom item's `data` is flattened against its collection's schema.
 */
import type { Tx } from "@openodeon/db";
import {
  activityItem,
  participantItem,
  partnerItem,
  placeItem,
  PROMO_WEIGHT_DEFAULT,
  sessionItem,
  type ActivityItem,
  type ParticipantItem,
  type PartnerItem,
  type PlaceItem,
  type PromoItem,
  type PromoPlacement,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { flattenData, picker } from "../feed-items.ts";
import { addMapStyles } from "../map-styles.ts";
import { isoSql, trimInstant } from "../time.ts";
import type { FeedItems, FeedPageContext, FeedSpec } from "./define.ts";
import { FORM_TRANSLATABLE_PATHS } from "./forms.ts";
import { NATIVE_SALE_FIELDS, nativeSales } from "../tickets/derive.ts";
import { pgArray } from "./store.ts";

type Feed = Omit<FeedSpec, "name">;
type Item = Record<string, unknown>;

/** `x` is public now: live, and published with its time come (when it has a status). */
export const publicNow = (alias: string, status: boolean) =>
  sql.raw(
    `${alias}.deleted_at IS NULL` +
      (status
        ? ` AND ${alias}.status = 'published' AND (${alias}.published_at IS NULL OR ${alias}.published_at <= now())`
        : ""),
  );

// Sessions

/**
 * A session names something: its label, or an activity or a participant public in its edition
 * (one whose entry there is).
 */
const NAMES_SOMETHING = sql`(t.label <> '{}' OR EXISTS (
  SELECT 1 FROM session_activities sa
  JOIN activities a ON a.id = sa.activity_id
  JOIN activity_entries ae ON ae.activity_id = a.id AND ae.edition_id = t.edition_id
  WHERE sa.session_id = t.id AND ${publicNow("a", false)} AND ${publicNow("ae", true)})
  OR EXISTS (
  SELECT 1 FROM session_participants sp
  JOIN participants p ON p.id = sp.participant_id
  JOIN lineup_entries le ON le.participant_id = p.id AND le.edition_id = t.edition_id
  WHERE sp.session_id = t.id AND ${publicNow("p", false)} AND ${publicNow("le", true)}))`;

/**
 * The public activities and participants named by sessions of `editionId`, as their feed items
 * carry what a session item takes from them: an activity's title, picture and tags (its own, then
 * its entry's), a participant's name, picture and tags (its own, then its lineup entry's).
 *
 * Every session is of `editionId` (the feed's scope), so the entries are matched on that id
 * rather than through a join on `sessions`: without planner statistics (a table just filled by an
 * import, before autovacuum analyzes it) that join was planned as lineup x sessions and took 20 s
 * for one 500-item page.
 */
async function namedBySessions(tx: Tx, sessionIds: string[], page: FeedPageContext) {
  const editionId = page.scope.editionId;
  const ids = pgArray(sessionIds);
  type Named = {
    id: string;
    name: unknown;
    image_id: string | null;
    tag_ids: string[];
    entry_tag_ids: string[];
  };
  const activities = (
    await tx.execute(sql`
      SELECT DISTINCT a.id, a.title AS name, a.image_id, to_jsonb(a.tag_ids) AS tag_ids,
        to_jsonb(ae.tag_ids) AS entry_tag_ids
      FROM session_activities sa
      JOIN activities a ON a.id = sa.activity_id
      JOIN activity_entries ae ON ae.activity_id = a.id AND ae.edition_id = ${editionId}
      WHERE sa.session_id = ANY(${ids}::uuid[]) AND ${publicNow("a", false)} AND ${publicNow("ae", true)}`)
  ).rows as Named[];
  const participants = (
    await tx.execute(sql`
      SELECT DISTINCT p.id, p.name, p.image_id, to_jsonb(p.tag_ids) AS tag_ids,
        to_jsonb(le.tag_ids) AS entry_tag_ids
      FROM session_participants sp
      JOIN participants p ON p.id = sp.participant_id
      JOIN lineup_entries le ON le.participant_id = p.id AND le.edition_id = ${editionId}
      WHERE sp.session_id = ANY(${ids}::uuid[]) AND ${publicNow("p", false)} AND ${publicNow("le", true)}`)
  ).rows as Named[];
  const text = picker(page.core, page.locale, page.event);
  const item = (r: Named) => {
    const tagIds = [...new Set([...r.tag_ids, ...r.entry_tag_ids])];
    return {
      id: r.id,
      ...(r.image_id ? { imageId: r.image_id } : {}),
      ...(tagIds.length ? { tagIds } : {}),
      text: text.required(r.name),
    };
  };
  return {
    activities: activities.map((r) => {
      const { text: title, ...rest } = item(r);
      return { ...rest, title };
    }),
    participants: participants.map((r) => {
      const { text: name, ...rest } = item(r);
      return { ...rest, name };
    }),
  };
}

export const sessionFeed: Feed = {
  public: () => NAMES_SOMETHING,
  /**
   * Session items (`sessionItem`): the activities and participants public in the edition, the
   * derived title and picture, and the tags of what is on. A session left with no title is not
   * served. `sellsNatively` says whether it sells natively; one that does has its price range,
   * currency, `onSaleAt`, `availability` and `saleUntil` from its derived sales, in place of its
   * stored ones, and no link of kind `tickets`: every client leads to the event's checkout.
   */
  async finish(flat, page): Promise<FeedItems> {
    if (!flat.length) return { items: [], gone: [] };
    const named = await namedBySessions(
      page.tx,
      flat.map((i) => i.id as string),
      page,
    );
    const activities = new Map(named.activities.map((a) => [a.id, a]));
    const participants = new Map(named.participants.map((p) => [p.id, p]));
    const native = await nativeSales(
      page.tx,
      flat.map((i) => i.id as string),
    );
    const items: Item[] = [];
    const gone: string[] = [];
    for (const s of flat) {
      const item = sessionItem(
        s as Parameters<typeof sessionItem>[0],
        activities,
        participants,
        page.locale,
      ) as Item | null;
      if (!item) {
        gone.push(s.id as string);
        continue;
      }
      const sale = native.get(s.id as string);
      if (sale) {
        for (const f of NATIVE_SALE_FIELDS) delete item[f];
        Object.assign(item, sale);
        const links = (item.links as { kind: string }[] | undefined)?.filter(
          (l) => l.kind !== "tickets",
        );
        if (links?.length) item.links = links;
        else delete item.links;
      }
      item.sellsNatively = sale !== undefined;
      items.push(item);
    }
    return { items, gone };
  },
};

// Served through their entries

const ENTRY_POSITION = sql`le.position AS _le_position`;
const ENTRY_TAGS = sql`to_jsonb(le.tag_ids) AS _le_tag_ids`;

export const participantFeed: Feed = {
  select: sql`${ENTRY_POSITION}, le.rank AS _le_rank, ${ENTRY_TAGS}`,
  finish: (flat, page) => ({
    items: flat.map((p, i) => {
      const r = page.rows[i]!;
      const tagIds = r._le_tag_ids as string[];
      const item = participantItem(p as Omit<ParticipantItem, "position" | "rank">, {
        position: r._le_position as number,
        ...(r._le_rank != null ? { rank: r._le_rank as number } : {}),
        ...(tagIds.length ? { tagIds } : {}),
      });
      return { ...item, updatedAt: p.updatedAt };
    }),
  }),
};

export const activityFeed: Feed = {
  select: sql`${ENTRY_POSITION}, ${ENTRY_TAGS}`,
  /**
   * Activity items (`activityItem`): the activity flattened, its `data` flattened against its
   * type's schema (a required translatable value falls back as a required field does), its
   * participants only those public in the edition, and its entry's position and tags.
   */
  async finish(flat, page): Promise<FeedItems> {
    if (!flat.length) return { items: [] };
    const { tx } = page;
    const typeIds = [...new Set(flat.map((a) => a.activityTypeId).filter((x): x is string => !!x))];
    const schemas = new Map(
      (typeIds.length
        ? ((
            await tx.execute(sql`SELECT id, json_schema FROM activity_types
              WHERE id = ANY(${pgArray(typeIds)}::uuid[])`)
          ).rows as { id: string; json_schema: Record<string, unknown> | null }[])
        : []
      ).map((t) => [t.id, t.json_schema]),
    );
    const publicParticipants = new Set(
      (
        (
          await tx.execute(sql`
            SELECT DISTINCT ap.participant_id FROM activity_participants ap
            JOIN participants p ON p.id = ap.participant_id
            JOIN lineup_entries le ON le.participant_id = p.id
              AND le.edition_id = ${page.scope.editionId}
            WHERE ap.activity_id = ANY(${pgArray(flat.map((a) => a.id as string))}::uuid[])
              AND ${publicNow("p", false)} AND ${publicNow("le", true)}`)
        ).rows as { participant_id: string }[]
      ).map((r) => r.participant_id),
    );
    const text = picker(page.core, page.locale, page.event);
    const items = flat.map((a, i) => {
      const r = page.rows[i]!;
      const out: Item = { ...a };
      const schema = a.activityTypeId ? (schemas.get(a.activityTypeId as string) ?? null) : null;
      if (a.data !== undefined) {
        out.data = flattenData(schema, a.data as Record<string, unknown>, text);
      }
      const participants = (
        (a.participants as { participantId: string }[] | undefined) ?? []
      ).filter((p) => publicParticipants.has(p.participantId));
      if (participants.length) out.participants = participants;
      else delete out.participants;
      const tagIds = r._le_tag_ids as string[];
      const item = activityItem(out as Omit<ActivityItem, "position">, {
        position: r._le_position as number,
        ...(tagIds.length ? { tagIds } : {}),
      });
      return { ...item, updatedAt: a.updatedAt };
    });
    return { items };
  },
};

export const placeFeed: Feed = {
  select: ENTRY_POSITION,
  finish: (flat, page) => ({
    items: flat.map((p, i) => ({
      ...placeItem(p as Omit<PlaceItem, "position">, {
        position: page.rows[i]!._le_position as number,
      }),
      updatedAt: p.updatedAt,
    })),
  }),
};

export const partnerFeed: Feed = {
  select: sql`${ENTRY_POSITION}, ${ENTRY_TAGS}`,
  finish: (flat, page) => ({
    items: flat.map((p, i) => {
      const r = page.rows[i]!;
      const tagIds = r._le_tag_ids as string[];
      const item = partnerItem(p as Omit<PartnerItem, "position">, {
        position: r._le_position as number,
        ...(tagIds.length ? { tagIds } : {}),
      });
      return { ...item, updatedAt: p.updatedAt };
    }),
  }),
};

/** A promo is served whatever its entry's dates, which clients apply. */
export const promoFeed: Feed = {
  select: sql`le.placements AS _le_placements, ${isoSql("le.starts_at")} AS _le_starts_at,
    ${isoSql("le.ends_at")} AS _le_ends_at`,
  /**
   * Promo items: the image of the item's locale (else the default locale's, as flattened) with
   * the media item's size, alt text in the same locales and URL, the link of the first locale of
   * the chain that has one (the core's flatten takes strings and lists only, and a link is an
   * object), and the entry's placements (every weight filled) and dates. A promo without an image,
   * or whose image is no live media item with a size, is not served.
   */
  async finish(flat, page): Promise<FeedItems> {
    const { core, mediaUrl } = page;
    const imageOf = (p: Item) => (typeof p.imageId === "string" ? p.imageId.toLowerCase() : null);
    const ids = [...new Set(flat.map(imageOf).filter((id): id is string => id !== null))];
    const media = new Map(
      (ids.length
        ? ((
            await page.tx.execute(sql`SELECT id::text AS id, file_id::text AS file_id, width,
                height, alt
              FROM media WHERE id = ANY(${pgArray(ids)}::uuid[]) AND deleted_at IS NULL`)
          ).rows as {
            id: string;
            file_id: string;
            width: number | null;
            height: number | null;
            alt: Record<string, string> | null;
          }[])
        : []
      ).map((m) => [m.id, m]),
    );
    const chain = core.localeChain(page.locale, page.event.defaultLocale);
    const items: Item[] = [];
    const gone: string[] = [];
    flat.forEach((p, i) => {
      const r = page.rows[i]!;
      const links = (page.docs[i]!.link ?? {}) as Record<string, PromoItem["link"]>;
      const link = chain.map((l) => links[l]).find((x) => x && typeof x === "object");
      const image = imageOf(p);
      const m = image === null ? undefined : media.get(image);
      if (!m || !m.width || !m.height) {
        gone.push(p.id as string);
        return;
      }
      const alt =
        m.alt && Object.keys(m.alt).length ? core.pick(JSON.stringify(m.alt), chain) : null;
      const placements = ((r._le_placements as PromoPlacement[] | null) ?? []).map((pl) => ({
        ...pl,
        weight: pl.weight ?? PROMO_WEIGHT_DEFAULT,
      }));
      const item: PromoItem & { updatedAt: unknown } = {
        id: p.id as string,
        image: {
          id: m.id,
          ...(mediaUrl
            ? { url: mediaUrl({ orgId: page.scope.orgId, id: m.id, fileId: m.file_id }) }
            : {}),
          width: m.width,
          height: m.height,
          ...(alt ? { alt } : {}),
        },
        ...(link ? { link } : {}),
        placements,
        ...(r._le_starts_at ? { startsAt: trimInstant(r._le_starts_at as string) } : {}),
        ...(r._le_ends_at ? { endsAt: trimInstant(r._le_ends_at as string) } : {}),
        updatedAt: p.updatedAt,
      };
      items.push(item);
    });
    return { items, gone };
  },
};

// The map

/**
 * A map feature (`t`) is served at its own position: a change of its map's or its target's public
 * state touches it (`odeon_map_target_changed`), as a participant's write touches its lineup
 * entries. Its `updatedAt` is the latest of those rows'.
 */
export const mapFeatureFeed: Feed = {
  /**
   * Its map (`m`) and its target, a place (`tp`, with its entry in the feature's edition, `tpe`)
   * or a custom item (`tc`, its collection `tcc`). The joins are on primary keys, and the entry's
   * on its unique index.
   */
  join: sql`JOIN maps m ON m.id = t.map_id
    LEFT JOIN places tp ON t.target_entity = 'place' AND tp.id = t.target_id
    LEFT JOIN place_entries tpe ON tpe.place_id = tp.id AND tpe.edition_id = t.edition_id
      AND tpe.deleted_at IS NULL
    LEFT JOIN collection_items tc ON t.target_entity <> 'place' AND tc.id = t.target_id
    LEFT JOIN collections tcc ON tcc.id = tc.collection_id`,
  /**
   * Its map and its target are public. The target is a place public in the feature's edition (its
   * entry there is), or an item of the collection its entity names, in the event, with no edition
   * or this one (as the item's own feed serves it).
   */
  public: ({ eventId }) => sql`${publicNow("m", true)}
    AND (t.target_id IS NULL
      OR (t.target_entity = 'place' AND tp.id IS NOT NULL AND ${publicNow("tp", false)}
        AND tpe.id IS NOT NULL AND ${publicNow("tpe", true)})
      OR (t.target_entity <> 'place' AND tc.id IS NOT NULL AND ${publicNow("tc", true)}
        AND tcc.event_id = ${eventId} AND 'collection:' || tcc.key = t.target_entity
        AND (tc.edition_id IS NULL OR tc.edition_id = t.edition_id)))`,
  touchedBy: ["m", "tp", "tpe", "tc"],
};

export const mapFeed: Feed = {
  /** `styles`, the names of the map's styles, built and stored here, and its tile file's URL. */
  async finish(items, page): Promise<FeedItems> {
    const { orgId, eventId } = page.scope;
    await addMapStyles(page.tx, items, {
      orgId,
      eventId,
      locale: page.locale,
      ...(page.mediaUrl ? { mediaUrl: page.mediaUrl } : {}),
    });
    if (page.mapTilesUrl) {
      for (const u of items) {
        const name = (u.tiles as { name?: string } | undefined)?.name;
        if (name) u.tilesUrl = page.mapTilesUrl(orgId, name);
      }
    }
    return { items };
  },
};

// Pages

/**
 * Pages are served as the live version of the site holds them, which a publish, a rollback or an
 * unpublish writes to `live_item`: a row with one is an upsert, a deleted one included until the
 * next publish; any other row is a tombstone.
 */
export const pageFeed: Feed = { stored: "live_item" };

// Text below the top level

export const activityTypeFeed: Feed = {
  /**
   * Each role's label flattened: a required label falls back as a required field does, and to its
   * key when no enabled locale holds it.
   */
  finish(items, page) {
    const text = picker(page.core, page.locale, page.event);
    return {
      items: items.map((t) => {
        const roles = t.roles as { key: string; label: Record<string, string> }[] | undefined;
        if (!roles) return t;
        return {
          ...t,
          roles: roles.map((r) => ({ key: r.key, label: text.required(r.label) || r.key })),
        };
      }),
    };
  },
};

/** The translatable values of a form below its top level: the labels inside `fields`. */
const FORM_LABEL_PATHS = FORM_TRANSLATABLE_PATHS.filter((p) => p.includes(".")).map(
  (p) => `*.${p}`,
);

export const formFeed: Feed = {
  /**
   * Flattens the labels inside the `fields` of form items. A label is required, so it falls back
   * to the event's other enabled locales as required fields do; one no enabled locale holds is
   * served as the field's key (an option's as its value) rather than failing the feed.
   */
  finish(items, page) {
    if (!items.length) return { items };
    const { wider } = picker(page.core, page.locale, page.event);
    const flat = JSON.parse(
      page.core.flattenPaths(JSON.stringify(items), FORM_LABEL_PATHS, wider),
    ) as Item[];
    type Labelled = { key?: string; value?: string; label?: string; options?: Labelled[] };
    for (const item of flat) {
      for (const f of (item.fields as Labelled[] | undefined) ?? []) {
        f.label ??= f.key;
        for (const o of f.options ?? []) o.label ??= o.value;
      }
    }
    return { items: flat };
  },
};

// Media

export const mediaFeed: Feed = {
  /** `url`, the item's public address, when media has a public origin. */
  finish(items, page) {
    if (page.mediaUrl) {
      for (const u of items) {
        u.url = page.mediaUrl({
          orgId: page.scope.orgId,
          id: u.id as string,
          fileId: u.fileId as string,
        });
      }
    }
    return { items };
  },
};

// Custom collection items

export const collectionItemFeed: Feed = {
  /** An item has no translatable field of its own: its `data` holds them, by the collection's schema. */
  flatten(docs, page) {
    const text = picker(page.core, page.locale, page.event);
    return docs.map((d) => ({
      ...d,
      data: flattenData(page.collectionSchema, d.data as Record<string, unknown>, text),
    }));
  },
};
