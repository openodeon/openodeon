/**
 * Ticketing operations beside the catalog's resources, as the operation catalog lists them (MCP
 * gets a tool for each): putting a price list and a capacity on many sessions at once, and
 * copying an edition's catalog into another. Both need `tickets:write` and the event's `tickets`
 * product, and go through the resources' own create and update (checks, translation tracking,
 * audit), plus one entry of their own.
 *
 * Payment account credentials and checking a connection are not here on purpose: no tool may set
 * or read them, so they are plain routes.
 */
import type { Db, Tx } from "@openodeon/db";
import { PLACE_CAPACITY_MAX, uuid } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { defineOperations, type Operation, type Preview } from "../operation.ts";
import { assertProduct } from "../products/index.ts";
import type { Doc, ResourceDef, Row } from "../resources/define.ts";
import { resourceDef } from "../resources/defs.ts";
import { sessionFilters } from "../resources/festival.ts";
import type { Services } from "../resources/index.ts";
import { pgArray, rawDocFromRow, selectList, parseDoc } from "../resources/store.ts";
import { valueHash } from "../write/hash.ts";
import { runRead, runWrite, type WriteScope } from "../write/path.ts";

/** The most sessions one bulk apply changes. */
export const BULK_APPLY_MAX = 2000;

export const ticketsBulkApplySchema = z
  .object({
    edition: uuid.describe("The edition whose sessions it changes."),
    category: uuid.optional().describe("Only sessions of this category."),
    place: uuid.optional().describe("Only sessions at this place."),
    season: uuid.optional().describe("Only sessions whose festival day is within this season."),
    activity: uuid.optional().describe("Only sessions that name this activity."),
    sessionIds: z
      .array(uuid)
      .max(BULK_APPLY_MAX)
      .optional()
      .describe("Only these sessions, with the filters above."),
    priceListId: uuid
      .nullable()
      .optional()
      .describe("The price list the sessions name; null for none. Absent: left as it is."),
    capacity: z
      .int()
      .min(0)
      .max(PLACE_CAPACITY_MAX)
      .nullable()
      .optional()
      .describe("The sessions' capacity; null for no limit. Absent: left as it is."),
  })
  .meta({ id: "TicketsBulkApply" });
export type TicketsBulkApply = z.infer<typeof ticketsBulkApplySchema>;

export const ticketsBulkApplyResultSchema = z
  .object({
    created: z.array(uuid).describe("Sessions that had no sales and have them now."),
    updated: z.array(uuid).describe("Sessions whose sales changed."),
    unchanged: z.array(uuid),
  })
  .meta({ id: "TicketsBulkApplyResult" });

export const ticketsCopySchema = z
  .object({
    from: uuid.describe("The edition to copy from."),
    to: uuid.describe("The edition to copy into, of the same event, with no ticket type yet."),
  })
  .meta({ id: "TicketsCopy" });

export const ticketsCopyResultSchema = z
  .object({
    ticketTypes: z.int().describe("Ticket types copied, as drafts."),
    priceLists: z.int(),
    allocations: z.int().describe("Pools of the edition copied; sessions' pools are not."),
    settings: z.boolean().describe("Whether the ticket settings were copied."),
  })
  .meta({ id: "TicketsCopyResult" });

type TicketServices = { db: Db; services: Services };

export function ticketOperations(): Operation<TicketServices>[] {
  return defineOperations<TicketServices>("tickets", [
    {
      name: "tickets.bulkApply",
      permission: "tickets:write",
      confirm: true,
      input: ticketsBulkApplySchema,
      output: ticketsBulkApplyResultSchema,
      http: {
        method: "post",
        path: "/tickets/bulk-apply",
        status: 200,
        summary: "Put a price list and a capacity on many sessions",
        errors: [400, 401, 403, 404, 409, 422],
        body: true,
      },
      run: ({ db, services }, ctx, a) => bulkApply(db, services, ctx, a),
      preview: (s, ctx, a, action) => bulkApplyPreview(s.db, ctx, a, action),
    },
    {
      name: "tickets.copy",
      permission: "tickets:write",
      input: ticketsCopySchema,
      output: ticketsCopyResultSchema,
      http: {
        method: "post",
        path: "/tickets/copy",
        status: 200,
        summary: "Copy an edition's ticket catalog into another",
        errors: [400, 401, 403, 404, 409, 422],
        body: true,
      },
      run: ({ db, services }, ctx, a) => copyCatalog(db, services, ctx, a),
    },
  ]);
}

/** The live edition `id` with its event, or 404 `edition_not_found`. */
async function edition(
  tx: Tx,
  id: string,
): Promise<{ id: string; event_id: string; starts_on: string | null }> {
  const [r] = (
    await tx.execute(sql`SELECT id, event_id, starts_on::text AS starts_on FROM editions
      WHERE id = ${id} AND deleted_at IS NULL`)
  ).rows as { id: string; event_id: string; starts_on: string | null }[];
  if (!r) throw new ServiceError("edition_not_found", 404);
  return r;
}

/** The live sessions of the edition that the filters of `a` keep, by id. */
async function matchingSessions(tx: Tx, a: TicketsBulkApply): Promise<string[]> {
  const where: SQL[] = [sql`t.edition_id = ${a.edition}`, sql`t.deleted_at IS NULL`];
  if (a.category) where.push(sessionFilters.category!.where!(a.category));
  if (a.place) where.push(sessionFilters.place!.where!(a.place));
  if (a.activity) where.push(sessionFilters.activity!.where!(a.activity));
  if (a.season) where.push(await sessionFilters.season!.whereIn!(tx, a.season));
  if (a.sessionIds) where.push(sql`t.id = ANY(${pgArray(a.sessionIds)}::uuid[])`);
  const rows = (
    await tx.execute(sql`SELECT t.id FROM sessions t WHERE ${sql.join(where, sql` AND `)}
      ORDER BY coalesce(t.starts_at, t.day::timestamptz, 'infinity'::timestamptz), t.id
      LIMIT ${BULK_APPLY_MAX + 1}`)
  ).rows as { id: string }[];
  if (rows.length > BULK_APPLY_MAX) {
    throw new ServiceError("too_many_sessions", 422, { max: BULK_APPLY_MAX });
  }
  return rows.map((r) => r.id);
}

function parseBulk(input: unknown): TicketsBulkApply {
  const parsed = ticketsBulkApplySchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  if (parsed.data.priceListId === undefined && parsed.data.capacity === undefined) {
    throw new ServiceError("invalid_body", 400, { field: "priceListId" });
  }
  return parsed.data;
}

async function bulkApplyPreview(
  db: Db,
  ctx: CallerContext,
  input: unknown,
  action: string,
): Promise<Preview> {
  const a = parseBulk(input);
  const sessions = await runRead(
    db,
    ctx,
    async (tx) => {
      await edition(tx, a.edition);
      const ids = await matchingSessions(tx, a);
      return (
        await tx.execute(sql`SELECT s.id, s.updated_at::text AS session_at,
            st.updated_at::text AS sales_at
          FROM sessions s LEFT JOIN session_tickets st ON st.session_id = s.id
            AND st.deleted_at IS NULL
          WHERE s.id = ANY(${pgArray(ids)}::uuid[]) ORDER BY s.id`)
      ).rows as { id: string; session_at: string; sales_at: string | null }[];
    },
    "tickets:write",
  );
  return {
    preview: {
      action,
      sessions: sessions.length,
      changes: {
        ...(a.priceListId !== undefined ? { priceListId: { to: a.priceListId } } : {}),
        ...(a.capacity !== undefined ? { capacity: { to: a.capacity } } : {}),
      },
    },
    state: valueHash(sessions),
    apply: { ...a, sessionIds: sessions.map((s) => s.id) },
  };
}

/**
 * Puts `priceListId` and `capacity` on each live session of the edition the filters keep: on its
 * sales, made when it has none. One write; each session's sales are created or updated through
 * the `session-tickets` resource, plus one `tickets.bulk_apply` entry.
 */
export async function bulkApply(
  db: Db,
  services: Services,
  ctx: CallerContext,
  input: unknown,
): Promise<z.infer<typeof ticketsBulkApplyResultSchema>> {
  const a = parseBulk(input);
  const sales = services.resource("session-tickets");
  return runWrite(db, ctx, "tickets:write", async (w) => {
    const ed = await edition(w.tx, a.edition);
    await assertProduct(w.tx, ed.event_id, "tickets");
    const ids = await matchingSessions(w.tx, a);
    const existing = new Map(
      (
        (
          await w.tx.execute(sql`SELECT id, session_id FROM session_tickets
            WHERE session_id = ANY(${pgArray(ids)}::uuid[]) AND deleted_at IS NULL`)
        ).rows as { id: string; session_id: string }[]
      ).map((r) => [r.session_id, r.id]),
    );
    const patch: Record<string, unknown> = {
      ...(a.priceListId !== undefined ? { priceListId: a.priceListId } : {}),
      ...(a.capacity !== undefined ? { capacity: a.capacity } : {}),
    };
    // The sessions' own pools whose size changes, locked by id first (stock.ts): updated in the
    // sessions' order, they would lock pools out of the order holds take them in.
    if (a.capacity !== undefined && existing.size) {
      await w.tx.execute(sql`SELECT id FROM allocations
        WHERE id IN (SELECT room_allocation_id FROM session_tickets
          WHERE id = ANY(${pgArray([...existing.values()])}::uuid[]))
        ORDER BY id FOR UPDATE`);
    }
    const created: string[] = [];
    const updated: string[] = [];
    const unchanged: string[] = [];
    for (const sessionId of ids) {
      const id = existing.get(sessionId);
      if (id === undefined) {
        const fresh = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null));
        await sales.createWith(w, { ...fresh, editionId: a.edition, sessionId });
        created.push(sessionId);
        continue;
      }
      const before = await sales.updateWith(w, id, {});
      const after = await sales.updateWith(w, id, patch);
      (after.updatedAt === before.updatedAt ? unchanged : updated).push(sessionId);
    }
    w.audit({
      action: "tickets.bulk_apply",
      entityType: "edition",
      entityId: a.edition,
      summary: {
        filters: {
          ...(a.category ? { category: a.category } : {}),
          ...(a.place ? { place: a.place } : {}),
          ...(a.season ? { season: a.season } : {}),
          ...(a.activity ? { activity: a.activity } : {}),
          ...(a.sessionIds ? { sessions: a.sessionIds.length } : {}),
        },
        ...patch,
        created: created.length,
        updated: updated.length,
      },
    });
    return { created, updated, unchanged };
  });
}

/** The live rows of `def` of `editionId`, as documents. */
async function docsOf(
  tx: Tx,
  def: ResourceDef,
  editionId: string,
  extra: SQL = sql``,
): Promise<Doc[]> {
  const rows = (
    await tx.execute(
      sql`SELECT ${selectList(def)} FROM ${sql.raw(def.tableName)} t
        WHERE t.edition_id = ${editionId} AND t.deleted_at IS NULL ${extra}
        ORDER BY ${sql.raw(def.hasPosition ? "t.position, " : "")}t.created_at, t.id`,
    )
  ).rows as Row[];
  return rows.map((r) => parseDoc(def, rawDocFromRow(def, r)));
}

/** `day` moved by `days` days. */
const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const shiftInstant = (at: string, days: number) =>
  new Date(Date.parse(at) + days * 86_400_000).toISOString().replace(".000Z", "Z");

/** Fields a copy leaves out: the server's, the owner, and what is said again in the copy. */
const LEFT_OUT = new Set(["id", "schemaVersion", "shortId", "editionId", "status", "publishedAt"]);

const copyOf = (doc: Doc) =>
  Object.fromEntries(Object.entries(doc).filter(([k]) => !LEFT_OUT.has(k)));

/**
 * Copies the catalog of edition `from` into edition `to` of the same event: its ticket types as
 * drafts, in their order, its price lists, its own pools of stock (sessions' are not copied,
 * sessions being the edition's own), and its ticket settings with sales closed when `to` has
 * none. When both editions have a first day, days and sale windows move by the days between
 * them; otherwise a type keeps its days and loses its sale window. 409 `tickets_exist` when `to`
 * already has a live ticket type.
 */
export async function copyCatalog(
  db: Db,
  services: Services,
  ctx: CallerContext,
  input: unknown,
): Promise<z.infer<typeof ticketsCopyResultSchema>> {
  const parsed = ticketsCopySchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  const { from, to } = parsed.data;
  return runWrite(db, ctx, "tickets:write", async (w: WriteScope) => {
    const source = await edition(w.tx, from);
    const target = await edition(w.tx, to);
    if (source.event_id !== target.event_id || from === to) {
      throw new ServiceError("edition_not_found", 404, { field: "to" });
    }
    await assertProduct(w.tx, target.event_id, "tickets");
    const [taken] = (
      await w.tx.execute(sql`SELECT 1 FROM ticket_types WHERE edition_id = ${to}
        AND deleted_at IS NULL LIMIT 1`)
    ).rows;
    if (taken) throw new ServiceError("tickets_exist", 409);
    const shift =
      source.starts_on && target.starts_on
        ? Math.round(
            (Date.parse(`${target.starts_on}T00:00:00Z`) -
              Date.parse(`${source.starts_on}T00:00:00Z`)) /
              86_400_000,
          )
        : null;

    const types = services.resource("ticket-types");
    const ids = new Map<string, string>();
    for (const doc of await docsOf(w.tx, resourceDef("ticket-types"), from)) {
      const copy = copyOf(doc);
      if (shift === null) {
        delete copy.saleFrom;
        delete copy.saleUntil;
      } else {
        if (copy.days) copy.days = (copy.days as string[]).map((d) => shiftDay(d, shift));
        if (copy.saleFrom) copy.saleFrom = shiftInstant(copy.saleFrom as string, shift);
        if (copy.saleUntil) copy.saleUntil = shiftInstant(copy.saleUntil as string, shift);
      }
      const created = await types.createWith(w, { ...copy, editionId: to, status: "draft" });
      ids.set(doc.id as string, created.id as string);
    }

    let priceLists = 0;
    for (const doc of await docsOf(w.tx, resourceDef("price-lists"), from)) {
      const prices = (doc.prices as { ticketTypeId: string; price: number }[]).flatMap((p) =>
        ids.has(p.ticketTypeId) ? [{ ...p, ticketTypeId: ids.get(p.ticketTypeId)! }] : [],
      );
      await services
        .resource("price-lists")
        .createWith(w, { ...copyOf(doc), prices, editionId: to });
      priceLists++;
    }

    let allocations = 0;
    for (const doc of await docsOf(
      w.tx,
      resourceDef("allocations"),
      from,
      sql`AND t.session_id IS NULL`,
    )) {
      const { allTypes: _all, ...copy } = copyOf(doc);
      const typeIds = ((doc.ticketTypeIds as string[] | undefined) ?? []).flatMap((id) =>
        ids.has(id) ? [ids.get(id)!] : [],
      );
      await services.resource("allocations").createWith(w, {
        ...copy,
        ...(typeIds.length ? { ticketTypeIds: typeIds } : { ticketTypeIds: undefined }),
        editionId: to,
      });
      allocations++;
    }

    let settings = false;
    const [own] = (
      await w.tx.execute(sql`SELECT 1 FROM ticket_settings WHERE edition_id = ${to}
        AND deleted_at IS NULL`)
    ).rows;
    const [theirs] = await docsOf(w.tx, resourceDef("ticket-settings"), from);
    if (theirs && !own) {
      const { salesOpen: _open, ...copy } = copyOf(theirs);
      await services.resource("ticket-settings").createWith(w, { ...copy, editionId: to });
      settings = true;
    }

    w.audit({
      action: "tickets.copy",
      entityType: "edition",
      entityId: to,
      summary: { from, ticketTypes: ids.size, priceLists, allocations, settings },
    });
    return { ticketTypes: ids.size, priceLists, allocations, settings };
  });
}
