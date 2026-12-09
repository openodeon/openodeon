/** Insights counters. */
import { bigint, date, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

import { tz } from "./columns.ts";

// Insights. Tenant tables of counters; none is a feed table. `kind` and `refId` are ''
// for a metric of the whole event.

/** The counters of an event, surface, UTC hour, metric, kind and ref id. */
export const statHours = pgTable(
  "stat_hours",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    surface: text().$type<"app" | "web">().notNull(),
    hour: tz("hour").notNull(),
    metric: text().notNull(),
    kind: text().notNull().default(""),
    refId: text("ref_id").notNull().default(""),
    count: bigint({ mode: "number" }).notNull().default(0),
    dailyUniques: bigint("daily_uniques", { mode: "number" }).notNull().default(0),
    newUniques: bigint("new_uniques", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.surface, t.hour, t.metric, t.kind, t.refId] })],
);

/** A website visitor of a day, as a salted hash; kept for today and yesterday only. */
export const statVisitors = pgTable(
  "stat_visitors",
  {
    orgId: text("org_id").notNull(),
    siteId: uuid("site_id").notNull(),
    day: date().notNull(),
    hash: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.day, t.hash] })],
);
