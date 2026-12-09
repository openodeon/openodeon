/**
 * The ticket catalog's resources beyond their definitions (`resources/defs.ts`): the checks no
 * schema or reference can make, the pool a session's sales are made with, and the refresh of what
 * sessions that sell natively show (`derive.ts`) after every write.
 *
 * - A ticket type is served in the `ticket-types` feed once published, never while hidden, a pass
 *   or day ticket with the end of its sale (`passSaleUntil`). A `days` type needs an edition with dates, and its days within them (a ticket's secret names
 *   its days from the edition's first).
 * - A price list, a session's overrides and a pass's booking rules name live session-scope types
 *   of their edition.
 * - A session's sales make the session's own pool (`allTypes`), sized by `capacity`: on creation
 *   the capacity of the session's place when none is given, and its own check-in list; open sales
 *   with a published pass or day ticket make the edition's own check-in list.
 * - An edition's ticket settings name a live account as their live account and a test account as
 *   their test one, and open sales only with a live account whose credentials are set and an
 *   install that sends mail.
 * - What another row names is not deleted: a price list or a payment account in use, a session's
 *   own pool (409 `in_use`).
 */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { notifyDraft } from "../app/store-app.ts";
import { ServiceError } from "../errors.ts";
import type { FeedSpec, ListFilterSpec, ResourceHooks } from "../resources/define.ts";
import { pgArray } from "../resources/store.ts";
import { changed } from "../resources/festival.ts";
import { ensureEditionList, ensureSessionList } from "./checkin.ts";
import { refreshLater, saleEdition, withSaleEnd } from "./derive.ts";
import { forgetSoldOut } from "./stock.ts";

type Feed = Omit<FeedSpec, "name">;

/**
 * A ticket type is public while published, and never while hidden. A pass's or day ticket's item
 * says when its sale ends as the server sells it: its `saleUntil`, at the latest when the edition
 * or its last day ends (`passSaleUntil`), so every client leaves it out from then on.
 */
export const ticketTypeFeed: Feed = {
  public: () => sql`t.hidden IS NOT TRUE`,
  async finish(items, page) {
    const edition = await saleEdition(page.tx, page.scope.editionId);
    if (edition) for (const item of items) withSaleEnd(item, edition);
    return { items };
  },
};

/**
 * 422 `edition_dates_required` on `days` when a `days` type's edition has no first day, and
 * `ticket_days_outside_edition` when one of its days is before it or after its last day.
 */
async function checkTypeDays(tx: Tx, editionId: string, days: unknown): Promise<void> {
  if (!Array.isArray(days) || !days.length) return;
  const [e] = (
    await tx.execute(sql`SELECT starts_on::text AS starts_on, ends_on::text AS ends_on
      FROM editions WHERE id = ${editionId}`)
  ).rows as { starts_on: string | null; ends_on: string | null }[];
  if (!e?.starts_on) throw new ServiceError("edition_dates_required", 422, { field: "days" });
  const last = e.ends_on ?? e.starts_on;
  if ((days as string[]).some((d) => d < e.starts_on! || d > last)) {
    throw new ServiceError("ticket_days_outside_edition", 422, { field: "days" });
  }
}

export const ticketTypeHooks: ResourceHooks = {
  // Its short id is the server's (odeon_assign_short_id).
  select: sql`t.short_id AS _short_id`,
  read(row, doc) {
    if (row._short_id !== null && row._short_id !== undefined) doc.shortId = row._short_id;
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    if (doc.scope === "days" && (op !== "update" || changed(prev?.days, doc.days))) {
      await checkTypeDays(w.tx, owner.editionId!, doc.days);
    }
    // A pass books live session-scope types of its edition.
    const booking = doc.booking as { ticketTypeIds?: string[] } | undefined;
    if (booking?.ticketTypeIds && (op !== "update" || changed(prev?.booking, doc.booking))) {
      await checkSessionTypes(w.tx, owner.editionId!, booking.ticketTypeIds, "booking");
    }
  },
  async after({ w, op, owner, doc }) {
    // A pass or day ticket published while sales are open gives the edition its own list (H1).
    if (op !== "delete" && doc.scope !== "session" && doc.status === "published") {
      await ensureEditionList(w.tx, w.ctx.orgId, {
        eventId: owner.eventId!,
        editionId: owner.editionId!,
      });
    }
    refreshLater(w, { edition: owner.editionId! });
  },
};

/** 422 `reference_not_found` on `field` unless every id is a live session-scope type of the edition. */
async function checkSessionTypes(
  tx: Tx,
  editionId: string,
  ids: readonly string[],
  field: string,
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return;
  const [r] = (
    await tx.execute(sql`SELECT count(*)::int AS n FROM ticket_types
      WHERE id = ANY(${pgArray(wanted)}::uuid[]) AND edition_id = ${editionId}
        AND scope = 'session' AND deleted_at IS NULL`)
  ).rows as { n: number }[];
  if (r!.n !== wanted.length) throw new ServiceError("reference_not_found", 422, { field });
}

export const allocationFilters: Record<string, ListFilterSpec> = {
  session: {
    type: "uuid",
    description: "Only the pools of this session (uuid).",
    where: (v) => sql`t.session_id = ${v}`,
  },
  scope: {
    type: ["edition", "session"],
    description: "`edition`: the edition's own pools. `session`: the pools of its sessions.",
    where: (v) => (v === "edition" ? sql`t.session_id IS NULL` : sql`t.session_id IS NOT NULL`),
  },
};

export const sessionTicketsFilters: Record<string, ListFilterSpec> = {
  session: {
    type: "uuid",
    description: "The sales of this session (uuid): one item at most, or none.",
    where: (v) => sql`t.session_id = ${v}`,
  },
  priceList: {
    type: "uuid",
    description: "Only the sessions that name this price list (uuid).",
    where: (v) => sql`t.price_list_id = ${v}`,
  },
};

/** 409 `in_use` when `query` finds a row. */
async function refuseInUse(tx: Tx, query: ReturnType<typeof sql>): Promise<void> {
  if ((await tx.execute(query)).rows.length) throw new ServiceError("in_use", 409);
}

/**
 * `allTypes` is the server's: the session's own pool is made with its sales and deleted with
 * nothing else. Neither a pool's session nor its being the session's own changes.
 */
export const allocationHooks: ResourceHooks = {
  select: sql`t.all_types AS _all_types`,
  read(row, doc) {
    if (row._all_types === true) doc.allTypes = true;
  },
  async check({ w, op, doc }) {
    if (op === "delete") {
      await refuseInUse(
        w.tx,
        sql`SELECT 1 FROM session_tickets WHERE room_allocation_id = ${doc.id as string}
          AND deleted_at IS NULL`,
      );
    }
  },
  async after({ w, owner, doc }) {
    // A pool found full may have room now.
    forgetSoldOut([doc.id as string]);
    if (doc.sessionId) refreshLater(w, { sessions: [doc.sessionId as string] });
    else refreshLater(w, { edition: owner.editionId! });
  },
};

export const priceListHooks: ResourceHooks = {
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") {
      await refuseInUse(
        w.tx,
        sql`SELECT 1 FROM session_tickets WHERE price_list_id = ${doc.id as string}
          AND deleted_at IS NULL`,
      );
      return;
    }
    const before = new Set(
      ((prev?.prices as { ticketTypeId: string }[] | undefined) ?? []).map((p) => p.ticketTypeId),
    );
    const added = (doc.prices as { ticketTypeId: string }[])
      .map((p) => p.ticketTypeId)
      .filter((id) => !before.has(id));
    await checkSessionTypes(w.tx, owner.editionId!, added, "prices");
  },
  async after({ w, doc }) {
    const sessions = (
      (
        await w.tx.execute(sql`SELECT session_id FROM session_tickets
          WHERE price_list_id = ${doc.id as string} AND deleted_at IS NULL`)
      ).rows as { session_id: string }[]
    ).map((r) => r.session_id);
    refreshLater(w, { sessions });
  },
};

/** The capacity of the place a session is at, which its sales take by default. */
async function placeCapacity(tx: Tx, sessionId: string): Promise<number | undefined> {
  const [r] = (
    await tx.execute(sql`SELECT p.capacity FROM sessions s JOIN places p ON p.id = s.place_id
      WHERE s.id = ${sessionId} AND p.deleted_at IS NULL`)
  ).rows as { capacity: number | null }[];
  return r?.capacity ?? undefined;
}

/** `capacity` is the size of the session's own pool, `allocationId` that pool. */
export const sessionTicketsHooks: ResourceHooks = {
  select: sql`t.room_allocation_id AS _room_allocation_id,
    (SELECT a.size FROM allocations a WHERE a.id = t.room_allocation_id) AS _capacity`,
  read(row, doc) {
    if (row._room_allocation_id) doc.allocationId = row._room_allocation_id;
    if (row._capacity !== null && row._capacity !== undefined) doc.capacity = row._capacity;
  },
  // On creation (no pool yet), the place's capacity when none is given.
  async prepare({ w, doc }) {
    if (doc.allocationId !== undefined || doc.capacity !== undefined) return;
    if (typeof doc.sessionId !== "string") return;
    const capacity = await placeCapacity(w.tx, doc.sessionId);
    if (capacity !== undefined) doc.capacity = capacity;
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    const before = new Set(
      ((prev?.overrides as { ticketTypeId: string }[] | undefined) ?? []).map(
        (o) => o.ticketTypeId,
      ),
    );
    const added = ((doc.overrides as { ticketTypeId: string }[] | undefined) ?? [])
      .map((o) => o.ticketTypeId)
      .filter((id) => !before.has(id));
    await checkSessionTypes(w.tx, owner.editionId!, added, "overrides");
  },
  async after({ w, op, owner, doc, prev }) {
    const sessionId = doc.sessionId as string;
    const size = (doc.capacity as number | undefined) ?? null;
    if (op === "create") {
      const [pool] = (
        await w.tx.execute(sql`INSERT INTO allocations (org_id, event_id, edition_id, session_id,
            all_types, size, schema_version)
          VALUES (${w.ctx.orgId}, ${owner.eventId}, ${owner.editionId}, ${sessionId}, true,
            ${size}, 1)
          RETURNING id`)
      ).rows as { id: string }[];
      await w.tx.execute(
        sql`UPDATE session_tickets SET room_allocation_id = ${pool!.id} WHERE id = ${doc.id as string}`,
      );
    } else if (op === "update" && changed(prev?.capacity, doc.capacity)) {
      forgetSoldOut([doc.allocationId as string]);
      await w.tx.execute(sql`UPDATE allocations
        SET size = ${size}, updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
        WHERE id = ${doc.allocationId as string}`);
    }
    // A session that sells has its own check-in list (H1).
    if (op === "create" || op === "restore") {
      await ensureSessionList(
        w.tx,
        w.ctx.orgId,
        { eventId: owner.eventId!, editionId: owner.editionId! },
        sessionId,
      );
    }
    // Starting or stopping to sell natively changes the session's item whatever it shows.
    if (op === "create" || op === "delete" || op === "restore") {
      refreshLater(w, { touch: [sessionId] });
      // openodeon Go's drafts list the sessions that sell in test mode.
      await notifyDraft(w.tx, owner.eventId!);
    } else refreshLater(w, { sessions: [sessionId] });
  },
};

/** 422 `payment_account_mode` on `field` unless account `id` is live and of `mode`. */
async function checkAccount(
  tx: Tx,
  id: unknown,
  mode: "live" | "test",
  field: string,
): Promise<void> {
  if (typeof id !== "string") return;
  const [r] = (
    await tx.execute(sql`SELECT mode FROM payment_accounts WHERE id = ${id} AND deleted_at IS NULL`)
  ).rows as { mode: string }[];
  if (r && r.mode !== mode) throw new ServiceError("payment_account_mode", 422, { field, mode });
}

export const ticketSettingsHooks: ResourceHooks = {
  async check({ w, op, doc, prev, host }) {
    if (op === "delete") return;
    if (changed(prev?.liveAccountId, doc.liveAccountId)) {
      await checkAccount(w.tx, doc.liveAccountId, "live", "liveAccountId");
    }
    if (changed(prev?.testAccountId, doc.testAccountId)) {
      await checkAccount(w.tx, doc.testAccountId, "test", "testAccountId");
    }
    const opening =
      doc.salesOpen === true &&
      (prev?.salesOpen !== true || changed(prev?.liveAccountId, doc.liveAccountId));
    if (!opening) return;
    if (typeof doc.liveAccountId !== "string") {
      throw new ServiceError("payment_account_required", 409, { field: "liveAccountId" });
    }
    // Connected: the key and the webhook's signing secret, or the Stripe App.
    const [credentials] = (
      await w.tx.execute(sql`SELECT 1 FROM payment_account_credentials
        WHERE payment_account_id = ${doc.liveAccountId}
          AND (webhook IS NOT NULL OR connection = 'app')`)
    ).rows;
    if (!credentials) {
      throw new ServiceError("payment_account_not_connected", 409, { field: "liveAccountId" });
    }
    if (!host?.mailConfigured) throw new ServiceError("mail_not_configured", 409);
  },
  async after({ w, op, owner, doc, prev }) {
    // Sales open with a pass or day ticket published give the edition its own list (H1).
    if (op !== "delete" && doc.salesOpen === true) {
      await ensureEditionList(w.tx, w.ctx.orgId, {
        eventId: owner.eventId!,
        editionId: owner.editionId!,
      });
    }
    // Opening and closing sales, or changing the currency, changes every selling session's item.
    const all =
      op !== "update" ||
      changed(prev?.salesOpen, doc.salesOpen) ||
      changed(prev?.currency, doc.currency);
    refreshLater(w, all ? { touchEdition: owner.editionId! } : { edition: owner.editionId! });
    // openodeon Go's drafts sell through the test account in its currency.
    if (
      op !== "update" ||
      changed(prev?.testAccountId, doc.testAccountId) ||
      changed(prev?.currency, doc.currency)
    ) {
      await notifyDraft(w.tx, owner.eventId!);
    }
  },
};

/**
 * `connected` is whether the account's key and webhook signing secret are both set, or the
 * install's Stripe App is installed on its Stripe account.
 */
export const paymentAccountHooks: ResourceHooks = {
  select: sql`EXISTS (SELECT 1 FROM payment_account_credentials c
    WHERE c.payment_account_id = t.id
      AND (c.webhook IS NOT NULL OR c.connection = 'app')) AS _connected`,
  read(row, doc) {
    doc.connected = row._connected === true;
  },
  async check({ w, op, doc }) {
    if (op !== "delete") return;
    await refuseInUse(
      w.tx,
      sql`SELECT 1 FROM ticket_settings WHERE deleted_at IS NULL
        AND (live_account_id = ${doc.id as string} OR test_account_id = ${doc.id as string})`,
    );
  },
  // Its credentials and the provider's events it received go with it, and once that is
  // committed the webhook endpoint the server made in Stripe, best effort. An account orders were
  // paid into is kept: they name it.
  async purge({ w, doc, host, afterCommit }) {
    await refuseInUse(
      w.tx,
      sql`SELECT 1 FROM orders WHERE payment_account_id = ${doc.id as string} LIMIT 1`,
    );
    const removal = await host?.paymentWebhookRemoval?.(w.tx, w.ctx.orgId, doc.id as string);
    if (removal) afterCommit(removal);
    await w.tx.execute(
      sql`DELETE FROM payment_account_credentials WHERE payment_account_id = ${doc.id as string}`,
    );
    await w.tx.execute(
      sql`DELETE FROM payment_events WHERE payment_account_id = ${doc.id as string}`,
    );
  },
};
