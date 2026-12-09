/**
 * What differs for push notifications: their state and results are written by the send
 * path only (`serverSet`, read here from their columns), and only a draft changes.
 */
import type { Tx } from "@openodeon/db";
import { PUSH_STATES, type PushLink } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { loadAppVersionBody } from "../site/store.ts";
import { isoSql, trimInstant } from "../time.ts";
import type { ListFilterSpec, ResourceHooks } from "./define.ts";

export const pushNotificationFilters: Record<string, ListFilterSpec> = {
  state: {
    type: PUSH_STATES,
    description: "Only notifications in this state.",
    where: (v) => sql`t.state = ${v}`,
  },
};

/** Fields the send path writes; the generic write path never does. */
export const PUSH_SERVER_SET = ["state", "results", "startedAt", "finishedAt", "error"] as const;

export const pushNotificationHooks: ResourceHooks = {
  select: sql`t.state AS _state, t.targeted AS _targeted, t.sent AS _sent, t.failed AS _failed,
    t.invalid AS _invalid, ${isoSql("t.started_at")} AS _started_at,
    ${isoSql("t.finished_at")} AS _finished_at, t.error AS _error`,
  read(row, doc) {
    doc.state = row._state;
    if (row._targeted !== null) {
      doc.results = {
        targeted: row._targeted,
        sent: row._sent,
        failed: row._failed,
        invalid: row._invalid,
      };
    }
    if (row._started_at) doc.startedAt = trimInstant(row._started_at as string);
    if (row._finished_at) doc.finishedAt = trimInstant(row._finished_at as string);
    if (row._error) doc.error = row._error;
  },
  async prepare({ doc }) {
    doc.state ??= "draft";
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "update" && prev?.state !== "draft") {
      throw new ServiceError("notification_not_draft", 409);
    }
    if (op === "delete" && (doc.state === "scheduled" || doc.state === "sending")) {
      throw new ServiceError("notification_active", 409);
    }
    const link = doc.link as PushLink | undefined;
    if (
      (op === "create" || op === "update") &&
      link?.kind === "screen" &&
      link.screenId &&
      owner.eventId
    ) {
      await checkScreen(w.tx, owner.eventId, link.screenId);
    }
  },
};

/** A `screen` link names a screen of the event's live app document. */
async function checkScreen(tx: Tx, eventId: string, screenId: string): Promise<void> {
  const [row] = (await tx.execute(sql`SELECT live_version FROM apps WHERE event_id = ${eventId}`))
    .rows as { live_version: number | null }[];
  const body = row?.live_version ? await loadAppVersionBody(tx, eventId, row.live_version) : null;
  if (!body?.app.screens.some((s) => s.id === screenId)) {
    throw new ServiceError("screen_not_found", 422, { field: "link" });
  }
}
