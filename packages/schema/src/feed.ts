/**
 * Data feeds: `GET /v1/feeds/{collection}?since=<cursor>`. A response holds the upserts and
 * tombstones since the cursor, flattened to one locale (translatable fields are plain values).
 * `cursor` is opaque; clients send it back as `since` and never read anything out of it. Cursors
 * compare by length, then bytewise, and only move forward. `more` says the feed holds records
 * after this response: a client asks again with the new cursor while it is true. A response may
 * hold fewer records than `limit` and still say `more`.
 *
 * `epoch` is the feed epoch the cursor belongs to, which `odeon restore` raises: a cursor of
 * another epoch is answered from the start, in the current epoch. `full` says the response reads
 * the feed from the start: the request had no `since`, or one of another epoch. Clients that
 * replace their copy after a restore (the offline store) go by these two fields.
 *
 * Every collection has the same response shape; only the item differs. Feeds serve public items
 * only (`isPublic`); an item that stops being public is served as a tombstone. Every upsert
 * carries `updatedAt`, the time of the change that produced it. Sync merges keep the upsert with
 * the latest `updatedAt` per id, so the server makes it strictly increase per item.
 */
import { z } from "zod";
import { customFeedKey } from "./collections.ts";
import { utcInstant } from "./common.ts";
import type { SessionItem } from "./entities.ts";
import { ENTRY_ITEMS, itemSchemaOf } from "./entity-defs.ts";
import {
  CUSTOM_ENTITY,
  CUSTOM_FEED,
  FEED_ENTITIES,
  isFeedCollection,
  type EntityOfFeed,
  type FeedCollection,
  type ServedEntity,
} from "./entity-list.ts";
import { named } from "./fields.ts";

export const tombstoneSchema = named(
  "Tombstone",
  z.object({
    id: z.string().min(1),
    deletedAt: utcInstant,
  }),
);
export type Tombstone = z.infer<typeof tombstoneSchema>;

export function feedResponseSchema<I extends z.ZodType>(collection: z.ZodType<string>, item: I) {
  return z.object({
    proto: z.int().min(1),
    collection,
    cursor: z.string().min(1),
    epoch: z.int().min(0),
    full: z.boolean(),
    more: z.boolean(),
    upserts: z.array(item),
    tombstones: z.array(tombstoneSchema),
  });
}

function feed<I extends z.ZodObject>(e: ServedEntity, item: I) {
  const upsert = named(
    `${e.feed.singular ?? e.name}Upsert`,
    item.extend({ updatedAt: utcInstant }),
  );
  const response = named(
    `${e.feed.plural}Feed`,
    feedResponseSchema(
      e.feed.name === CUSTOM_FEED ? z.string().regex(/^collection:/) : z.literal(e.feed.name),
      upsert,
    ),
  );
  return { upsert, response };
}

/** The item schema of a feed, as typed as its entity's item is. */
type ItemOf<F extends FeedCollection> =
  EntityOfFeed<F> extends keyof typeof ENTRY_ITEMS
    ? (typeof ENTRY_ITEMS)[EntityOfFeed<F>]
    : z.ZodObject;
type FeedSchemas<I extends z.ZodObject> = ReturnType<typeof feed<I>>;

/**
 * Upsert and response schemas of every feed of the entity list, in the feeds' order, and of any
 * custom collection (`custom`: `collection:<key>`). `upsert` is the item plus `updatedAt`. Named
 * `<Item>Upsert` and `<Items>Feed` for codegen.
 */
export const feeds = Object.fromEntries([
  ...FEED_ENTITIES.map((e) => [e.feed.name, feed(e, itemSchemaOf(e.name))]),
  ["custom", feed(CUSTOM_ENTITY, itemSchemaOf(CUSTOM_ENTITY.name))],
]) as { [F in FeedCollection]: FeedSchemas<ItemOf<F>> } & { custom: FeedSchemas<z.ZodObject> };

/** The response schema of a feed by name (`sessions`, `collection:exhibitors`), or null. */
export function feedSchemaFor(name: string): z.ZodObject | null {
  if (isFeedCollection(name)) return feeds[name].response;
  return customFeedKey(name) === null ? null : feeds.custom.response;
}

/** A feed response with items of type `T`. */
export interface FeedResponse<T> {
  proto: number;
  collection: string;
  cursor: string;
  epoch: number;
  full: boolean;
  more: boolean;
  upserts: (T & { updatedAt: string })[];
  tombstones: Tombstone[];
}

export const sessionUpsertSchema = feeds.sessions.upsert;
export type SessionUpsert = SessionItem & { updatedAt: string };

export const sessionsFeedSchema = feeds.sessions.response as unknown as z.ZodType<SessionsFeed>;
export type SessionsFeed = FeedResponse<SessionItem> & { collection: "sessions" };
