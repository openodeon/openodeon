/** What a hold asks for, checked and priced against the catalog. Reads only: no row is locked. */
import type { Tx } from "@openodeon/db";
import {
  applyCode,
  type FormField,
  type PriceListRow,
  type SalePool,
  type SessionTicketOverride,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { codeTerms, usableCode, type CodeRow } from "../codes.ts";
import { saleEdition } from "../derive.ts";
import { testKeyMatches } from "../test-key.ts";
import {
  codeLines,
  codeRefusal,
  priceLines,
  requestEdition,
  saleAccount,
  type PricedRequestLine,
  type RequestLines,
  type SessionSale,
  type TypeRow,
} from "./price-rules.ts";

export { codeLines, codeRefusal, type PricedRequestLine, type TypeRow } from "./price-rules.ts";

interface SettingsRow {
  currency: string;
  sales_open: boolean | null;
  live_account_id: string | null;
  test_account_id: string | null;
  test_key_version: number;
  questions: FormField[] | null;
}

/** A hold's lines priced, with what they are sold under. */
export interface PricedRequest {
  editionId: string;
  settings: SettingsRow;
  accountId: string;
  code: CodeRow | null;
  lines: PricedRequestLine[];
}

/**
 * Checks and prices the lines of a hold against the catalog at `now`: one edition of the event,
 * sales open (or, for a test order, the edition's test key and a test account), the code, which
 * takes effect now, each type published, its scope's session given, its window open, its session
 * not cancelled, within its fewest and most per order (per session for a session type), a hidden
 * type or one that needs a code covered by the code.
 */
export async function priceRequest(
  tx: Tx,
  eventId: string,
  body: { lines: RequestLines; code?: string | undefined; testKey?: string | undefined },
  test: boolean,
  secret: string,
  now: number,
): Promise<PricedRequest> {
  const lines = body.lines;
  const { types, editionId } = await requestTypes(tx, eventId, lines);
  const [product] = (
    await tx.execute(sql`SELECT (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS on`)
  ).rows as { on: boolean }[];
  if (!product?.on) throw new ServiceError("product_disabled", 403, { product: "tickets" });
  const [settings] = (
    await tx.execute(sql`SELECT currency, sales_open, live_account_id, test_account_id,
        test_key_version, questions
      FROM ticket_settings WHERE edition_id = ${editionId} AND deleted_at IS NULL`)
  ).rows as unknown as SettingsRow[];
  if (!settings) throw new ServiceError("sales_closed", 409);
  const edition = (await saleEdition(tx, editionId))!;
  if (test) {
    if (!body.testKey) throw new ServiceError("test_key_required", 403);
    if (!testKeyMatches(secret, editionId, settings.test_key_version, body.testKey)) {
      throw new ServiceError("test_key_invalid", 403);
    }
  }
  const accountId = saleAccount(settings, test);
  let code: CodeRow | null = null;
  if (body.code !== undefined) {
    code = await usableCode(tx, editionId, body.code, now);
    if (!code) throw new ServiceError("code_invalid", 422, { field: "code" });
  }

  // Sessions: their sales, price lists, times and pools.
  const sessionIds = [...new Set(lines.flatMap((l) => (l.sessionId ? [l.sessionId] : [])))];
  const sales = await sessionSalesOf(tx, editionId, sessionIds);
  const pools = await salePools(tx, editionId, sessionIds);
  const out = priceLines(
    lines,
    { types, sales, pools, currency: settings.currency, edition },
    test,
    now,
  );
  // A locked line without a code that covers it, or beyond what the code allows one order.
  const applied = applyCode(codeLines(out), code ? codeTerms(code) : null, null);
  if (!applied.ok) throw codeRefusal(applied, out);
  return { editionId, settings, accountId, code, lines: out };
}

/**
 * The ticket types `lines` name, by id, and their edition: each public and of the event, its
 * scope's session given, all of one edition.
 */
async function requestTypes(
  tx: Tx,
  eventId: string,
  lines: RequestLines,
): Promise<{ types: Map<string, TypeRow>; editionId: string }> {
  const typeIds = [...new Set(lines.map((l) => l.ticketTypeId))];
  const types = new Map(
    (
      (
        await tx.execute(sql`SELECT id, edition_id, event_id, scope, to_jsonb(days) AS days, name,
            price, tax_rate, status,
            (status = 'published' AND (published_at IS NULL OR published_at <= now())) AS public,
            ${isoSql("sale_from")} AS sale_from, ${isoSql("sale_until")} AS sale_until,
            min_per_order, max_per_order, hidden, requires_code, personalized
          FROM ticket_types WHERE id = ANY(${`{${typeIds.join(",")}}`}::uuid[])
            AND deleted_at IS NULL`)
      ).rows as unknown as TypeRow[]
    ).map((t) => [t.id, t]),
  );
  const editionId = requestEdition(lines, types, eventId);
  return { types, editionId };
}

/** The sales of the edition's published sessions among `sessionIds`, by session. */
async function sessionSalesOf(
  tx: Tx,
  editionId: string,
  sessionIds: readonly string[],
): Promise<Map<string, SessionSale>> {
  const sales = new Map<string, SessionSale>();
  if (sessionIds.length) {
    const rows = (
      await tx.execute(sql`SELECT s.id, ${isoSql("s.starts_at")} AS starts_at,
          ${isoSql("s.ends_at")} AS ends_at, ${isoSql("s.cancelled_at")} AS cancelled_at,
          st.overrides, pl.prices
        FROM sessions s
        JOIN session_tickets st ON st.session_id = s.id AND st.deleted_at IS NULL
        LEFT JOIN price_lists pl ON pl.id = st.price_list_id AND pl.deleted_at IS NULL
        WHERE s.id = ANY(${`{${sessionIds.join(",")}}`}::uuid[]) AND s.deleted_at IS NULL
          AND s.edition_id = ${editionId} AND s.status = 'published'
          AND (s.published_at IS NULL OR s.published_at <= now())`)
    ).rows as {
      id: string;
      starts_at: string | null;
      ends_at: string | null;
      cancelled_at: string | null;
      overrides: SessionTicketOverride[] | null;
      prices: PriceListRow[] | null;
    }[];
    for (const r of rows) {
      sales.set(r.id, {
        session: {
          id: r.id,
          ...(r.starts_at ? { startsAt: trimInstant(r.starts_at) } : {}),
          ...(r.ends_at ? { endsAt: trimInstant(r.ends_at) } : {}),
          ...(r.cancelled_at ? { cancelledAt: trimInstant(r.cancelled_at) } : {}),
        },
        prices: r.prices ?? [],
        overrides: r.overrides ?? [],
      });
    }
  }
  return sales;
}

/** The edition's pools: its own and those of `sessionIds`. */
async function salePools(
  tx: Tx,
  editionId: string,
  sessionIds: readonly string[],
): Promise<SalePool[]> {
  return (
    (
      await tx.execute(sql`SELECT id, session_id, size, taken, all_types,
          to_jsonb(ticket_type_ids) AS ticket_type_ids
        FROM allocations WHERE edition_id = ${editionId} AND deleted_at IS NULL
          AND (session_id IS NULL OR session_id = ANY(${`{${sessionIds.join(",")}}`}::uuid[]))`)
    ).rows as {
      id: string;
      session_id: string | null;
      size: number | null;
      taken: number;
      all_types: boolean | null;
      ticket_type_ids: string[];
    }[]
  ).map((r): SalePool => ({
    id: r.id,
    ...(r.session_id ? { sessionId: r.session_id } : {}),
    size: r.size,
    taken: r.taken,
    ...(r.all_types ? { allTypes: true } : {}),
    ...(r.ticket_type_ids.length ? { ticketTypeIds: r.ticket_type_ids } : {}),
  }));
}
