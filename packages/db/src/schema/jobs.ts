/** Resumable batch jobs. */
import { bigint, integer, jsonb, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./auth.ts";
import { tz } from "./columns.ts";

/** Status of a resumable batch job. */
export type JobRunStatus = "queued" | "running" | "succeeded" | "failed";

// Resumable batch jobs. org_id is null for a run of the whole install. Tenant rows are
// visible only through withOrg; instance rows only outside it.
export const jobRuns = pgTable(
  "job_runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: text("org_id").references(() => organizations.id),
    kind: text().notNull(),
    key: text().notNull(),
    status: text().$type<JobRunStatus>().notNull().default("queued"),
    done: bigint({ mode: "number" }).notNull().default(0),
    total: bigint({ mode: "number" }),
    cursor: jsonb().$type<unknown>(),
    error: text(),
    attempts: integer().notNull().default(0),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
    startedAt: tz("started_at"),
    finishedAt: tz("finished_at"),
  },
  (t) => [unique().on(t.orgId, t.kind, t.key).nullsNotDistinct()],
);
