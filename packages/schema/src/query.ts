/**
 * DataQuery: what a data block shows. The Rust core resolves it on every platform, with these
 * semantics (shared test vectors check them):
 *
 * 1. Take the items of `source` in stored order. `custom` reads the custom collection named by
 *    `collection` (its feed is `collection:<key>`). An unknown source, or `custom` without a valid
 *    `collection`, yields no items.
 *    `edition` names the edition whose feed is read: the one the snapshot reads (`event.editionId`)
 *    when absent or equal to it, else another edition of the event, which the snapshot lists in
 *    `event.editions` with the time zone and `dayStartsAt` the query is resolved in. An edition
 *    the snapshot does not list yields no items. The resolver itself reads no `edition`: its
 *    caller hands it the collection of that edition's feed, and that edition's context. Every
 *    source takes one; `categories`, `seasons`, `tags`, `pages` and `media` serve the same items in
 *    every edition.
 * 2. Apply each filter key that means something for the source and ignore the others, as well as
 *    unknown keys and values of the wrong type.
 *    For `sessions`:
 *    - `day`: the session belongs to that festival day. A session's festival day is the calendar
 *      date, in the edition's IANA time zone, of `startsAt` minus the context's `dayStartsAt`
 *      (`HH:MM`, default `00:00`), compared on the wall clock: with `dayStartsAt: "06:00"`, a set
 *      at 02:00 on Saturday belongs to Friday, and one at 06:00 to Saturday. Exactly: day `D`
 *      starts at the first instant the clock shows `D` at `dayStartsAt` or later, and a session
 *      belongs to the day that started last at or before its start. On a night the clocks change
 *      that means a boundary inside the skipped hour falls when the clocks jump, and a boundary
 *      inside the repeated hour falls on its first pass only. A session without `startsAt`
 *      belongs to its `day`; one with neither belongs to no day. A session that runs past the
 *      boundary belongs to the day it starts.
 *    - `from`, `to`: dates (`YYYY-MM-DD`), inclusive: the session's festival day (the rule of
 *      `day`) is on or after `from` and on or before `to`. Either may come alone. A session with
 *      no festival day matches neither, and `from` after `to` matches nothing.
 *    - `seasonId`: the session's festival day is within the season, from its `startsOn` to its
 *      `endsOn`, as `from` and `to` would have it. The seasons are the context's `seasons`
 *      (the snapshot's `event.seasons`): a season it does not hold, unknown or deleted, matches
 *      nothing. With `from` or `to` as well, every bound applies.
 *    - `placeId`, `categoryId`: exact match.
 *    - `participantId`: one of `participants` has that `participantId` (the sessions that name a
 *      participant; with those of their activities, `activityId`, a participant's sessions).
 *    - `activityId`: `activityIds` holds it (an activity's sessions).
 *    - `when`, against the current time `now` (UTC):
 *      `upcoming`: `endsAt > now`, or `startsAt > now` for a session without `endsAt` (includes
 *      sessions in progress);
 *      `now`: `startsAt <= now < endsAt`;
 *      `next`: `startsAt > now` (combine with `limit` for "up next");
 *      `today`: the session belongs to the festival day of `now` (the same rule as `day`);
 *      `thisWeek`: `upcoming`, and the session's festival day is in the ISO week (Monday to
 *      Sunday) of the festival day of `now`;
 *      `thisMonth`: `upcoming`, and the session's festival day is in the calendar month of the
 *      festival day of `now`;
 *      `past`: a session with `startsAt` that is not `upcoming` (it has ended, or has started
 *      when it has no `endsAt`).
 *      A session without `startsAt` matches only `today`, through its `day`. `now` and `next`
 *      skip cancelled and postponed sessions (those with `cancelledAt` or `postponedAt`): neither
 *      is happening at the time it shows. `upcoming`, `today`, `thisWeek`, `thisMonth` and `past`
 *      keep them, and clients show them marked as cancelled or postponed.
 *    A `startsAt` that does not parse counts as absent, and `endsAt` counts only with `startsAt`.
 *    For several sources:
 *    - `tagId` (sessions, participants, activities, places, partners, articles, faqs): `tagIds`
 *      holds it. A served session's `tagIds` hold its own, its activities' and its participants'
 *      (`sessionItem`), so the schedule's tag filter finds a session by what is on.
 *    - `activityTypeId` (activities): exact match; an activity without a type never matches.
 *    - `kind` (places, tags): exact match.
 *    - `rank` (participants): exact match, an integer from 1 (`1` for the headliners).
 *    - `data` (custom): each pair `{ property: value }`, with a string, number or boolean value,
 *      matches the item's top-level `data[property]` when it equals the value (numbers by value)
 *      or is an array holding it. Every pair must match. Other values are ignored.
 * 3. `sort`, when it means something for the source (otherwise stored order):
 *    - `start` (sessions): sessions with a festival day first, by day. Within a day, timed
 *      sessions by `startsAt`, then title, and after them the untimed ones by `position`
 *      (absent last), then id. Sessions with no day last, by `position`, then id.
 *      (seasons): by `startsOn`, then id.
 *    - `startDesc` (sessions): `start` with the days and the start times reversed, for an
 *      archive: days newest first; within a day, timed sessions by `startsAt` latest first, then
 *      title (ascending), and after them the untimed ones by `position`, then id. Sessions with
 *      no day still last, by `position`, then id. (seasons): by `startsOn` newest first, then id.
 *    - `title`: the lowercased display name, then for sessions `startsAt` (absent last). The
 *      display name is `title` for sessions (the served, derived title), activities, articles and
 *      pages, `sortName` or else `name` for
 *      participants, `name` for places, categories, seasons, tags and partners, and `question` for
 *      faqs.
 *      Media and custom items have none.
 *    - `position` (every source but articles, media and seasons): ascending, absent last, then id.
 *    - `rank` (participants): ascending, absent last, then `position`, then id.
 *    - `published` (articles): `pinned` first, then `publishedAt` newest first (absent last),
 *      then id.
 *    Strings compare by Unicode code point, ids too. Ties not broken above keep stored order.
 *    Titles are the flattened titles of the requested locale. Without `sort`, stored order.
 * 4. `limit` keeps the first N.
 *
 * Left out on purpose: sorting custom items by a `data` property, a filter on several tags and a
 * `pinned` filter. Each rule has to give the same answer on every platform, and no block needs
 * these.
 */
import { z } from "zod";
import { ianaTimeZone, isoDate, localTime, slug, utcInstant } from "./common.ts";
import { QUERY_SOURCES, type QuerySource } from "./entity-list.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";

export const QUERY_WHEN = [
  "upcoming",
  "now",
  "next",
  "today",
  "thisWeek",
  "thisMonth",
  "past",
] as const;
export type QueryWhen = (typeof QUERY_WHEN)[number];

export const QUERY_SORTS = [
  "start",
  "startDesc",
  "title",
  "position",
  "rank",
  "published",
] as const;
export type QuerySort = (typeof QUERY_SORTS)[number];

export const QUERY_LIMIT_MAX = 500;

const queryDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

const scalarValues = (m: Record<string, unknown>) =>
  Object.values(m).every((v) => ["string", "number", "boolean"].includes(typeof v));

export const dataQueryFilterSchema = named(
  "DataQueryFilter",
  z
    .object({
      day: field(queryDate, {
        kind: "date",
        label: msg("field.dataQueryFilter.day.label", "Day"),
        help: msg("field.dataQueryFilter.day.help", "A day in the edition's time zone."),
      }),
      from: field(queryDate, {
        kind: "date",
        label: msg("field.dataQueryFilter.from.label", "From"),
        help: msg("field.dataQueryFilter.from.help", "The first day shown, included."),
      }),
      to: field(queryDate, {
        kind: "date",
        label: msg("field.dataQueryFilter.to.label", "To"),
        help: msg("field.dataQueryFilter.to.help", "The last day shown, included."),
      }),
      seasonId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.seasonId.label", "Season"),
      }),
      placeId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.placeId.label", "Place"),
      }),
      categoryId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.categoryId.label", "Category"),
      }),
      participantId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.participantId.label", "Participant"),
      }),
      activityId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.activityId.label", "Activity"),
      }),
      activityTypeId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.activityTypeId.label", "Activity type"),
      }),
      when: field(named("QueryWhen", z.enum(QUERY_WHEN)).optional(), {
        kind: "enum",
        label: msg("field.dataQueryFilter.when.label", "When"),
        help: msg(
          "field.dataQueryFilter.when.help",
          "Relative to the time on the visitor's device.",
        ),
        options: [
          { value: "upcoming", label: msg("enum.QueryWhen.upcoming", "Not finished yet") },
          { value: "now", label: msg("enum.QueryWhen.now", "Happening now") },
          { value: "next", label: msg("enum.QueryWhen.next", "Not started yet") },
          { value: "today", label: msg("enum.QueryWhen.today", "Today") },
          { value: "thisWeek", label: msg("enum.QueryWhen.thisWeek", "This week") },
          { value: "thisMonth", label: msg("enum.QueryWhen.thisMonth", "This month") },
          { value: "past", label: msg("enum.QueryWhen.past", "Past") },
        ],
      }),
      tagId: field(z.string().min(1).optional(), {
        kind: "id",
        label: msg("field.dataQueryFilter.tagId.label", "Tag"),
      }),
      kind: field(z.string().min(1).optional(), {
        kind: "text",
        label: msg("field.dataQueryFilter.kind.label", "Kind"),
        help: msg("field.dataQueryFilter.kind.help", "For places and tags."),
      }),
      rank: field(z.int().min(1).optional(), {
        kind: "number",
        label: msg("field.dataQueryFilter.rank.label", "Billing rank"),
        help: msg("field.dataQueryFilter.rank.help", "1 for the headliners."),
        min: 1,
      }),
      // Generic JSON in generated code; the schema admits string, number and boolean values.
      data: field(z.record(z.string(), z.unknown()).refine(scalarValues).optional(), {
        kind: "json",
        label: msg("field.dataQueryFilter.data.label", "Content"),
        help: msg(
          "field.dataQueryFilter.data.help",
          "For a custom collection: items whose properties have these values.",
        ),
      }),
    })
    // A window from a day to an earlier one would show nothing.
    .refine((f) => f.from === undefined || f.to === undefined || f.to >= f.from, {
      path: ["to"],
    }),
);
export type DataQueryFilter = z.infer<typeof dataQueryFilterSchema>;

export const dataQuerySchema = named(
  "DataQuery",
  z
    .object({
      edition: field(z.uuid().optional(), {
        kind: "relation",
        ref: "edition",
        label: msg("field.dataQuery.edition.label", "Edition"),
        help: msg(
          "field.dataQuery.edition.help",
          "Leave empty for the current edition. Name another to show what it held: last year's lineup, a past programme.",
        ),
      }),
      source: field(named("QuerySource", z.enum(QUERY_SOURCES)), {
        kind: "enum",
        label: msg("field.dataQuery.source.label", "Source"),
        options: [
          { value: "sessions", label: msg("enum.QuerySource.sessions", "Sessions") },
          { value: "participants", label: msg("enum.QuerySource.participants", "Lineup") },
          { value: "activities", label: msg("enum.QuerySource.activities", "Activities") },
          { value: "places", label: msg("enum.QuerySource.places", "Places") },
          { value: "categories", label: msg("enum.QuerySource.categories", "Categories") },
          { value: "seasons", label: msg("enum.QuerySource.seasons", "Seasons") },
          { value: "tags", label: msg("enum.QuerySource.tags", "Tags") },
          { value: "partners", label: msg("enum.QuerySource.partners", "Partners") },
          { value: "articles", label: msg("enum.QuerySource.articles", "News") },
          { value: "faqs", label: msg("enum.QuerySource.faqs", "FAQ") },
          { value: "pages", label: msg("enum.QuerySource.pages", "Pages") },
          { value: "media", label: msg("enum.QuerySource.media", "Media") },
          { value: "custom", label: msg("enum.QuerySource.custom", "Custom collection") },
        ],
      }),
      // A field of its own, not a `collection:<key>` source: codegen has no string-pattern
      // unions, and an enum value beside a slug decodes on every platform.
      collection: field(slug.optional(), {
        kind: "slug",
        label: msg("field.dataQuery.collection.label", "Collection"),
        help: msg("field.dataQuery.collection.help", "The key of the custom collection."),
      }),
      filter: field(dataQueryFilterSchema.optional(), {
        kind: "object",
        label: msg("field.dataQuery.filter.label", "Filter"),
      }),
      sort: field(named("QuerySort", z.enum(QUERY_SORTS)).optional(), {
        kind: "enum",
        label: msg("field.dataQuery.sort.label", "Sort by"),
        options: [
          { value: "start", label: msg("enum.QuerySort.start", "Start time") },
          {
            value: "startDesc",
            label: msg("enum.QuerySort.startDesc", "Start time, latest first"),
          },
          { value: "title", label: msg("enum.QuerySort.title", "Title") },
          { value: "position", label: msg("enum.QuerySort.position", "Manual order") },
          { value: "rank", label: msg("enum.QuerySort.rank", "Billing rank") },
          { value: "published", label: msg("enum.QuerySort.published", "Pinned, then newest") },
        ],
      }),
      limit: field(z.int().min(0).max(QUERY_LIMIT_MAX).optional(), {
        kind: "number",
        label: msg("field.dataQuery.limit.label", "Limit"),
        min: 0,
        max: QUERY_LIMIT_MAX,
      }),
    })
    // A custom collection is named by its key; no other source takes one.
    .refine((q) => (q.source === "custom") === (q.collection !== undefined), {
      path: ["collection"],
    }),
);
export type DataQuery = z.infer<typeof dataQuerySchema>;

/** The keys of `DataQuery.filter`. */
export const QUERY_FILTER_KEYS = [
  "day",
  "from",
  "to",
  "seasonId",
  "placeId",
  "categoryId",
  "participantId",
  "activityId",
  "activityTypeId",
  "when",
  "tagId",
  "kind",
  "rank",
  "data",
] as const satisfies readonly (keyof DataQueryFilter)[];
export type QueryFilterKey = (typeof QUERY_FILTER_KEYS)[number];

/** What a query of one source can filter and sort on. Every source takes `limit`. */
export interface QuerySourceCapabilities {
  filters: readonly QueryFilterKey[];
  sorts: readonly QuerySort[];
}

/**
 * The filters and sorts that mean something for each source, as the resolver applies them (steps 2
 * and 3 above). The resolver ignores any other key, so an editor offers only these (the site
 * editor's `query` widget). `crates/bindings-node/test/query-capabilities.test.js` checks the table
 * against the Rust resolver and the query vectors.
 */
export const QUERY_CAPABILITIES = {
  sessions: {
    filters: [
      "day",
      "from",
      "to",
      "seasonId",
      "placeId",
      "categoryId",
      "participantId",
      "activityId",
      "when",
      "tagId",
    ],
    sorts: ["start", "startDesc", "title", "position"],
  },
  participants: { filters: ["tagId", "rank"], sorts: ["title", "position", "rank"] },
  activities: { filters: ["tagId", "activityTypeId"], sorts: ["title", "position"] },
  places: { filters: ["tagId", "kind"], sorts: ["title", "position"] },
  categories: { filters: [], sorts: ["title", "position"] },
  seasons: { filters: [], sorts: ["start", "startDesc", "title"] },
  tags: { filters: ["kind"], sorts: ["title", "position"] },
  partners: { filters: ["tagId"], sorts: ["title", "position"] },
  articles: { filters: ["tagId"], sorts: ["title", "published"] },
  faqs: { filters: ["tagId"], sorts: ["title", "position"] },
  pages: { filters: [], sorts: ["title", "position"] },
  media: { filters: [], sorts: [] },
  custom: { filters: ["data"], sorts: ["position"] },
} as const satisfies Record<QuerySource, QuerySourceCapabilities>;

/**
 * What a query is resolved against: the current time, the edition's time zone and the local time a
 * festival day starts (the snapshot's `event.timeZone` and `event.dayStartsAt`, or those of the
 * edition the query names in `event.editions`), and the event's seasons (the snapshot's
 * `event.seasons`, its days only). `now` may also be milliseconds since the epoch. Passed to the
 * core as JSON; not generated.
 */
export const queryContextSchema = z.object({
  now: z.union([utcInstant, z.int()]),
  timeZone: ianaTimeZone,
  /** Absent means `00:00`. */
  dayStartsAt: localTime.optional(),
  /** Season id to its first and last day. Absent: none, and `seasonId` matches nothing. */
  seasons: z.record(z.string(), z.object({ startsOn: isoDate, endsOn: isoDate })).optional(),
});
export type QueryContext = z.infer<typeof queryContextSchema>;

/** A block as the helpers below read it: stored or on the wire. */
interface QueryBlock {
  props?: Record<string, unknown>;
  children?: readonly QueryBlock[];
}

/** The queries a block holds: its props that are objects with a `source`. */
export function blockQueries(block: QueryBlock): DataQuery[] {
  return Object.values(block.props ?? {}).filter(
    (v): v is DataQuery =>
      typeof v === "object" &&
      v !== null &&
      !Array.isArray(v) &&
      typeof (v as { source?: unknown }).source === "string",
  );
}

/** The editions the queries of `blocks` name (`DataQuery.edition`), children included. */
export function queryEditions(blocks: readonly QueryBlock[]): Set<string> {
  const out = new Set<string>();
  const walk = (list: readonly QueryBlock[]) => {
    for (const block of list) {
      for (const q of blockQueries(block)) if (typeof q.edition === "string") out.add(q.edition);
      if (block.children) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}
