/**
 * Reports of ticketing (K7), with `orders:read`. Test orders are left out of every one.
 *
 * - The orders of an edition as CSV.
 * - The door list: the valid tickets of a session, or of a festival day (the `days` tickets that
 *   list it and the passes, `edition` tickets; a session's tickets are on its own list, as at
 *   check-in), as CSV or as a printable HTML page, the door's fallback when scanning fails.
 * - Sales: tickets and money by type, session, day and tax rate, read from the ledger alone.
 *
 * A CSV cell a spreadsheet would run as a formula gets a leading apostrophe, as the forms' and the
 * codes' exports do. The CSV exports are audited; the sales report is not.
 */
import type { Db, Tx } from "@openodeon/db";
import { orderPaymentStatus, uuid, type SalesReport } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { isoSql, trimInstant } from "../time.ts";
import { writeCsv } from "../translation/csv.ts";
import { auditIn, runRead } from "../write/path.ts";
import { pickText } from "./orders.ts";

/** A cell a spreadsheet would run as a formula gets a leading apostrophe. */
export const csvCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const cell = (v: string | number | boolean | null | undefined) =>
  v === null || v === undefined
    ? ""
    : typeof v === "number" || typeof v === "boolean"
      ? String(v)
      : csvCell(v);

const isUuid = (v: unknown): v is string => typeof v === "string" && uuid.safeParse(v).success;

interface EditionRow {
  id: string;
  event_id: string;
  time_zone: string;
  starts_on: string | null;
  ends_on: string | null;
  day_starts_at: string | null;
  default_locale: string;
  name: Record<string, string>;
  currency: string | null;
}

async function edition(tx: Tx, id: unknown): Promise<EditionRow> {
  if (!isUuid(id)) throw new ServiceError("edition_not_found", 404);
  const [r] = (
    await tx.execute(sql`SELECT e.id, e.event_id, e.time_zone, e.starts_on::text AS starts_on,
        e.ends_on::text AS ends_on, e.day_starts_at, ev.default_locale, ev.name, st.currency
      FROM editions e JOIN events ev ON ev.id = e.event_id
      LEFT JOIN ticket_settings st ON st.edition_id = e.id AND st.deleted_at IS NULL
      WHERE e.id = ${id} AND e.deleted_at IS NULL`)
  ).rows as unknown as EditionRow[];
  if (!r) throw new ServiceError("edition_not_found", 404);
  return r;
}

export interface DoorListQuery {
  edition?: string | undefined;
  session?: string | undefined;
  day?: string | undefined;
}

export interface DoorList {
  title: string;
  subtitle: string;
  rows: { holder: string; buyer: string; type: string; order: string }[];
}

export interface ReportService {
  /** The orders of an edition as CSV. */
  ordersCsv(ctx: CallerContext, editionId: unknown): Promise<string>;
  /** The valid tickets of a session or a day. */
  doorList(ctx: CallerContext, q: DoorListQuery): Promise<DoorList>;
  doorListCsv(ctx: CallerContext, q: DoorListQuery): Promise<string>;
  /** Tickets and money by type, session, day and tax rate, from the ledger. */
  sales(ctx: CallerContext, editionId: unknown): Promise<SalesReport>;
}

const ORDER_COLUMNS = [
  "code",
  "createdAt",
  "state",
  "paymentStatus",
  "source",
  "email",
  "name",
  "locale",
  "currency",
  "total",
  "paid",
  "refunded",
  "tickets",
  "receiptNumber",
  "paidAt",
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function createReportService(deps: { db: Db }): ReportService {
  const { db } = deps;

  async function doorRows(tx: Tx, q: DoorListQuery): Promise<DoorList> {
    if (q.session !== undefined) {
      if (!isUuid(q.session)) throw new ServiceError("not_found", 404);
      const [s] = (
        await tx.execute(sql`SELECT s.id, s.label, ${isoSql("s.starts_at")} AS starts_at,
            e.time_zone, ev.default_locale, ev.name
          FROM sessions s JOIN editions e ON e.id = s.edition_id
          JOIN events ev ON ev.id = s.event_id
          WHERE s.id = ${q.session} AND s.deleted_at IS NULL`)
      ).rows as {
        id: string;
        label: Record<string, string>;
        starts_at: string | null;
        time_zone: string;
        default_locale: string;
        name: Record<string, string>;
      }[];
      if (!s) throw new ServiceError("not_found", 404);
      const loc = s.default_locale;
      const when = s.starts_at
        ? new Intl.DateTimeFormat(loc, {
            dateStyle: "full",
            timeStyle: "short",
            timeZone: s.time_zone,
          }).format(new Date(s.starts_at))
        : "";
      return {
        title: pickText(s.label, loc, loc) || pickText(s.name, loc, loc),
        subtitle: when,
        rows: await ticketRows(tx, sql`t.session_id = ${s.id}`, loc),
      };
    }
    const e = await edition(tx, q.edition);
    if (q.day === undefined || !DAY.test(q.day) || Number.isNaN(Date.parse(q.day))) {
      throw new ServiceError("invalid_query", 400, {
        field: q.day === undefined ? "session" : "day",
      });
    }
    const loc = e.default_locale;
    return {
      title: pickText(e.name, loc, loc),
      subtitle: new Intl.DateTimeFormat(loc, { dateStyle: "full", timeZone: "UTC" }).format(
        new Date(`${q.day}T12:00:00Z`),
      ),
      rows: await ticketRows(
        tx,
        sql`t.edition_id = ${e.id} AND t.session_id IS NULL
          AND (tt.scope = 'edition' OR (tt.scope = 'days' AND ${q.day} = ANY(tt.days)))`,
        loc,
      ),
    };
  }

  async function ticketRows(tx: Tx, where: SQL, loc: string): Promise<DoorList["rows"]> {
    const rows = (
      await tx.execute(sql`SELECT t.holder_name, o.name AS buyer, tt.name AS type, o.code
        FROM tickets t JOIN orders o ON o.id = t.order_id
        JOIN ticket_types tt ON tt.id = t.ticket_type_id
        WHERE ${where} AND t.state = 'valid' AND o.state = 'paid' AND NOT t.test
        ORDER BY lower(coalesce(t.holder_name, o.name, '')), o.code, t.position`)
    ).rows as {
      holder_name: string | null;
      buyer: string | null;
      type: Record<string, string>;
      code: string;
    }[];
    return rows.map((r) => ({
      holder: r.holder_name ?? r.buyer ?? "",
      buyer: r.buyer ?? "",
      type: pickText(r.type, loc, loc),
      order: r.code,
    }));
  }

  return {
    ordersCsv(ctx, editionId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const e = await edition(tx, editionId);
          const rows = (
            await tx.execute(sql`SELECT o.code, ${isoSql("o.created_at")} AS created_at, o.state,
                o.source, o.email, o.name, o.locale, o.currency, o.total,
                o.receipt_number::int AS receipt_number, ${isoSql("o.paid_at")} AS paid_at,
                (SELECT coalesce(sum(amount), 0)::int FROM order_payments
                  WHERE order_id = o.id AND state = 'confirmed') AS paid,
                (SELECT coalesce(sum(amount), 0)::int FROM order_refunds
                  WHERE order_id = o.id AND state = 'succeeded') AS refunded,
                (SELECT count(*)::int FROM tickets
                  WHERE order_id = o.id AND state = 'valid') AS tickets
              FROM orders o
              WHERE o.edition_id = ${e.id} AND NOT o.test
                AND o.state IN ('pending', 'paid', 'cancelled')
              ORDER BY o.created_at, o.id`)
          ).rows as Record<string, any>[];
          await auditIn(tx, ctx, {
            action: "order.export",
            entityType: "edition",
            entityId: e.id,
            summary: { count: rows.length },
          });
          return writeCsv(
            [
              ORDER_COLUMNS,
              ...rows.map((r) => [
                cell(r.code),
                cell(trimInstant(r.created_at)),
                cell(r.state),
                cell(orderPaymentStatus(r.total, r.paid, r.refunded)),
                cell(r.source),
                cell(r.email),
                cell(r.name),
                cell(r.locale),
                cell(r.currency),
                cell(r.total),
                cell(r.paid),
                cell(r.refunded),
                cell(r.tickets),
                cell(r.receipt_number),
                cell(r.paid_at ? trimInstant(r.paid_at) : null),
              ]),
            ],
            { bom: true },
          );
        },
        "orders:read",
      );
    },

    doorList(ctx, q) {
      return runRead(db, ctx, (tx) => doorRows(tx, q), "orders:read");
    },

    doorListCsv(ctx, q) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const list = await doorRows(tx, q);
          await auditIn(tx, ctx, {
            action: "order.door_list",
            ...(q.session !== undefined
              ? { entityType: "session", entityId: q.session }
              : { entityType: "edition", entityId: String(q.edition) }),
            summary: { count: list.rows.length, ...(q.day ? { day: q.day } : {}) },
          });
          return writeCsv(
            [
              ["holder", "buyer", "type", "order", "checked"],
              ...list.rows.map((r) => [
                cell(r.holder),
                cell(r.buyer),
                cell(r.type),
                cell(r.order),
                "",
              ]),
            ],
            { bom: true },
          );
        },
        "orders:read",
      );
    },

    sales(ctx, editionId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const e = await edition(tx, editionId);
          const SUMS = sql`count(*) FILTER (WHERE kind = 'sold')::int AS sold,
            count(*) FILTER (WHERE kind = 'cancelled')::int AS cancelled,
            coalesce(sum(amount) FILTER (WHERE kind = 'sold'), 0)::int AS gross,
            coalesce(-sum(amount) FILTER (WHERE kind = 'refunded'), 0)::int AS refunded,
            coalesce(sum(tax) FILTER (WHERE kind IN ('sold', 'refunded')), 0)::int AS tax`;
          const base = sql`FROM ticket_ledger WHERE edition_id = ${e.id} AND NOT test`;
          const group = async (key: SQL, by: SQL) =>
            (await tx.execute(sql`SELECT ${key}, ${SUMS} ${base} GROUP BY ${by} ORDER BY ${by}`))
              .rows as Record<string, any>[];
          const row = (r: Record<string, any>) => ({
            sold: r.sold,
            cancelled: r.cancelled,
            valid: r.sold - r.cancelled,
            gross: r.gross,
            refunded: r.refunded,
            revenue: r.gross - r.refunded,
            tax: r.tax,
          });
          const [total] = (await tx.execute(sql`SELECT ${SUMS} ${base}`)).rows as Record<
            string,
            any
          >[];
          const byType = await group(sql`ticket_type_id AS k`, sql`ticket_type_id`);
          const bySession = await group(sql`session_id AS k`, sql`session_id`);
          const byDay = await group(
            sql`to_char(created_at AT TIME ZONE ${e.time_zone}, 'YYYY-MM-DD') AS k`,
            sql`1`,
          );
          const byRate = await group(sql`tax_rate AS k`, sql`tax_rate`);
          const loc = e.default_locale;
          const typeIds = byType.flatMap((r) => (r.k ? [r.k as string] : []));
          const typeNames = new Map(
            typeIds.length
              ? (
                  (
                    await tx.execute(sql`SELECT id, name FROM ticket_types
                      WHERE id = ANY(${`{${typeIds.join(",")}}`}::uuid[])`)
                  ).rows as { id: string; name: Record<string, string> }[]
                ).map((t) => [t.id, pickText(t.name, loc, loc)])
              : [],
          );
          const sessionIds = bySession.flatMap((r) => (r.k ? [r.k as string] : []));
          const sessionRows = new Map(
            sessionIds.length
              ? (
                  (
                    await tx.execute(sql`SELECT id, label, ${isoSql("starts_at")} AS starts_at
                      FROM sessions WHERE id = ANY(${`{${sessionIds.join(",")}}`}::uuid[])`)
                  ).rows as {
                    id: string;
                    label: Record<string, string>;
                    starts_at: string | null;
                  }[]
                ).map((s) => [s.id, s])
              : [],
          );
          return {
            editionId: e.id,
            currency: e.currency,
            timeZone: e.time_zone,
            total: row(total!),
            byType: byType.map((r) => ({
              ticketTypeId: r.k ?? null,
              ...(r.k && typeNames.get(r.k) ? { name: typeNames.get(r.k)! } : {}),
              ...row(r),
            })),
            bySession: bySession.map((r) => {
              const s = r.k ? sessionRows.get(r.k) : undefined;
              const label = s ? pickText(s.label, loc, loc) : "";
              return {
                sessionId: r.k ?? null,
                ...(label ? { label } : {}),
                ...(s?.starts_at ? { startsAt: trimInstant(s.starts_at) } : {}),
                ...row(r),
              };
            }),
            byDay: byDay.map((r) => ({ day: r.k as string, ...row(r) })),
            byTaxRate: byRate.map((r) => ({
              taxRate: r.k === null ? null : Number(r.k),
              ...row(r),
            })),
          };
        },
        "orders:read",
      );
    },
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/**
 * The door list as a page to print: the event or session, the day, and a table of holder, type,
 * order code and an empty box to tick. Everything in it is escaped; it holds no script.
 */
export function doorListHtml(
  list: DoorList,
  locale: string,
  labels: Record<string, string>,
): string {
  const rows = list.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.holder)}</td><td>${esc(r.type)}</td><td class="code">${esc(r.order)}</td><td class="box"></td></tr>`,
    )
    .join("\n");
  return [
    "<!doctype html>",
    `<html lang="${esc(locale)}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${esc(list.title)}</title>`,
    "<style>",
    "body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;margin:24px;color:#000;background:#fff}",
    "h1{font-size:20px;margin:0 0 4px}p{margin:0 0 16px;color:#444}",
    "table{border-collapse:collapse;width:100%;font-size:13px}",
    "th,td{border-bottom:1px solid #999;padding:6px 8px;text-align:left}",
    "th{border-bottom:2px solid #000}thead{display:table-header-group}tr{break-inside:avoid}",
    ".code{font-family:ui-monospace,Menlo,monospace}",
    ".box{width:28px}.box::after{content:'';display:inline-block;width:14px;height:14px;border:1.5px solid #000}",
    "</style>",
    "</head>",
    "<body>",
    `<h1>${esc(list.title)}</h1>`,
    `<p>${esc(list.subtitle)}${list.subtitle ? " · " : ""}${esc(labels.count ?? "")}</p>`,
    "<table>",
    `<thead><tr><th>${esc(labels.holder ?? "")}</th><th>${esc(labels.type ?? "")}</th><th>${esc(labels.order ?? "")}</th><th></th></tr></thead>`,
    `<tbody>${rows}</tbody>`,
    "</table>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
