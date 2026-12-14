/**
 * The rules of pricing a hold's lines (`price.ts`), without a database: which types a request
 * may name, the account it sells under, each line's window, quantities and price, and the pools
 * it draws from. `price.ts` reads the catalog and hands it here.
 */
import {
  passSaleUntil,
  poolsOf,
  priceLine,
  sessionSales,
  type AppliedCode,
  type CodeLine,
  type PriceListRow,
  type SaleEdition,
  type SalePool,
  type SaleType,
  type SessionTicketOverride,
} from "@openodeon/schema";
import { ServiceError } from "../../errors.ts";
import { trimInstant } from "../../time.ts";

export interface TypeRow {
  id: string;
  edition_id: string;
  event_id: string;
  scope: "edition" | "days" | "session";
  days: string[];
  name: Record<string, string>;
  price: number;
  tax_rate: number | null;
  status: "draft" | "published";
  public: boolean;
  sale_from: string | null;
  sale_until: string | null;
  min_per_order: number | null;
  max_per_order: number | null;
  hidden: boolean | null;
  requires_code: boolean | null;
  personalized: boolean | null;
}

/** A line of a request, priced, with the pools it draws from. */
export interface PricedRequestLine {
  index: number;
  ticketTypeId: string;
  sessionId: string | null;
  quantity: number;
  listPrice: number;
  price: number;
  tax: number;
  taxRate: number;
  /** The pools it takes stock from: none for a test order. */
  pools: string[];
  /** The pools its tickets draw from, which a code's scope matches, test order or not. */
  scopePools: string[];
  /** Its type is hidden or needs a code. */
  locked: boolean;
}

/** `lines` as `applyCode` reads them. */
export const codeLines = (lines: readonly PricedRequestLine[]): CodeLine[] =>
  lines.map((l) => ({
    ticketTypeId: l.ticketTypeId,
    ...(l.sessionId ? { sessionId: l.sessionId } : {}),
    pools: l.scopePools,
    listPrice: l.listPrice,
    taxRate: l.taxRate,
    quantity: l.quantity,
    locked: l.locked,
  }));

/** The refusal of a code that did not apply, naming the request's line. */
export function codeRefusal(
  applied: Exclude<AppliedCode, { ok: true }>,
  lines: readonly PricedRequestLine[],
): ServiceError {
  const index = lines[applied.index]!.index;
  return applied.reason === "code_required"
    ? new ServiceError("code_required", 422, { index })
    : new ServiceError("code_limit", 409, { index, available: applied.available });
}

const at = (v: string | null | undefined) => (v ? Date.parse(v) : undefined);

/** The lines a hold asks for. */
export type RequestLines = readonly {
  ticketTypeId: string;
  sessionId?: string | undefined;
  quantity: number;
}[];

/** A session's sale: its times, its price list and its overrides. */
export interface SessionSale {
  session: { id: string; startsAt?: string; endsAt?: string; cancelledAt?: string };
  prices: PriceListRow[];
  overrides: SessionTicketOverride[];
}

/**
 * The edition `lines` are of: each names a type of `types` that is public and of the event (422
 * `ticket_type_unavailable`), with a session exactly when its scope is `session`, and all are of
 * one edition (400 `invalid_body`).
 */
export function requestEdition(
  lines: RequestLines,
  types: ReadonlyMap<string, Pick<TypeRow, "edition_id" | "event_id" | "scope" | "public">>,
  eventId: string,
): string {
  lines.forEach((l, index) => {
    const t = types.get(l.ticketTypeId);
    if (!t || t.event_id !== eventId || !t.public) {
      throw new ServiceError("ticket_type_unavailable", 422, { index });
    }
    if ((t.scope === "session") !== (l.sessionId !== undefined)) {
      throw new ServiceError("invalid_body", 400, { field: `lines.${index}.sessionId` });
    }
  });
  const editionId = types.get(lines[0]!.ticketTypeId)!.edition_id;
  if ([...types.values()].some((t) => t.edition_id !== editionId)) {
    throw new ServiceError("invalid_body", 400, { field: "lines" });
  }
  return editionId;
}

/**
 * The payment account an order sells under: the edition's test account for a test order (409
 * `test_mode_unavailable` without one), else its live account, with sales open (409
 * `sales_closed`).
 */
export function saleAccount(
  settings: {
    sales_open: boolean | null;
    live_account_id: string | null;
    test_account_id: string | null;
  },
  test: boolean,
): string {
  const accountId = test ? settings.test_account_id : settings.live_account_id;
  if (test && !accountId) throw new ServiceError("test_mode_unavailable", 409);
  if (!test && (!settings.sales_open || !accountId)) throw new ServiceError("sales_closed", 409);
  return accountId!;
}

/** A ticket type's row as an order or a booking prices a session with it: its price and window. */
export function saleTypeOf(t: {
  id: string;
  scope: SaleType["scope"];
  price: number;
  status: SaleType["status"];
  sale_from: string | null;
  sale_until: string | null;
}): SaleType {
  return {
    id: t.id,
    scope: t.scope,
    price: t.price,
    status: t.status,
    ...(t.sale_from ? { saleFrom: trimInstant(t.sale_from) } : {}),
    ...(t.sale_until ? { saleUntil: trimInstant(t.sale_until) } : {}),
  };
}

/**
 * `lines` priced against `catalog` at `now`: each line once, its window open, its session on
 * sale and not cancelled, within its type's fewest and most per order.
 */
export function priceLines(
  lines: RequestLines,
  catalog: {
    types: Map<string, TypeRow>;
    sales: Map<string, SessionSale>;
    pools: SalePool[];
    currency: string;
    edition: SaleEdition;
  },
  test: boolean,
  now: number,
): PricedRequestLine[] {
  const { types, sales, pools, edition } = catalog;
  const saleTypes = [...types.values()].map(saleTypeOf);

  const seen = new Set<string>();
  return lines.map((l, index): PricedRequestLine => {
    const t = types.get(l.ticketTypeId)!;
    const key = `${l.ticketTypeId}:${l.sessionId ?? ""}`;
    if (seen.has(key)) throw new ServiceError("invalid_body", 400, { field: `lines.${index}` });
    seen.add(key);
    let listPrice = t.price;
    let from = at(t.sale_from);
    // A pass's or day ticket's sale ends with the edition or its last day, at the latest.
    let until = at(
      passSaleUntil(
        {
          scope: t.scope,
          ...(t.days.length ? { days: t.days } : {}),
          ...(t.sale_until ? { saleUntil: trimInstant(t.sale_until) } : {}),
        },
        edition,
      ),
    );
    if (l.sessionId) {
      const sale = sales.get(l.sessionId);
      if (!sale) throw new ServiceError("ticket_type_unavailable", 422, { index });
      if (sale.session.cancelledAt) throw new ServiceError("session_cancelled", 409, { index });
      const sold = sessionSales({
        session: sale.session,
        currency: catalog.currency,
        prices: sale.prices,
        overrides: sale.overrides,
        types: saleTypes,
        pools,
      }).types.find((x) => x.ticketTypeId === l.ticketTypeId);
      if (!sold) throw new ServiceError("ticket_type_unavailable", 422, { index });
      listPrice = sold.price;
      from = at(sold.saleFrom);
      until = at(sold.saleUntil);
    }
    if (from !== undefined && from > now) throw new ServiceError("not_on_sale", 409, { index });
    if (until !== undefined && until <= now) throw new ServiceError("sale_ended", 409, { index });
    if (t.min_per_order !== null && l.quantity < t.min_per_order) {
      throw new ServiceError("quantity_below_minimum", 422, { index, min: t.min_per_order });
    }
    if (t.max_per_order !== null && l.quantity > t.max_per_order) {
      throw new ServiceError("quantity_above_maximum", 422, { index, max: t.max_per_order });
    }
    const priced = priceLine(listPrice, l.quantity, t.tax_rate ?? undefined);
    const scopePools = poolsOf(pools, l.ticketTypeId, l.sessionId).map((p) => p.id);
    return {
      index,
      ticketTypeId: l.ticketTypeId,
      sessionId: l.sessionId ?? null,
      quantity: l.quantity,
      listPrice,
      price: priced.price,
      tax: priced.tax,
      taxRate: priced.taxRate,
      pools: test ? [] : scopePools,
      scopePools,
      locked: t.hidden === true || t.requires_code === true,
    };
  });
}
