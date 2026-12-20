// Pricing a hold's lines, without a database: the types a request may name, the account it sells
// under, each line's window, quantities and price, and the pools it draws from.
import type { SalePool } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { ServiceError } from "../src/index.ts";
import {
  priceLines,
  requestEdition,
  saleAccount,
  type SessionSale,
  type TypeRow,
} from "../src/tickets/orders/price-rules.ts";

const NOW = Date.parse("2026-07-01T12:00:00Z");
const EVENT = "event";
const EDITION = "edition";

const type = (id: string, over: Partial<TypeRow> = {}): TypeRow => ({
  id,
  edition_id: EDITION,
  event_id: EVENT,
  scope: "edition",
  days: [],
  name: { en: id },
  price: 5000,
  tax_rate: null,
  status: "published",
  public: true,
  sale_from: null,
  sale_until: null,
  min_per_order: null,
  max_per_order: null,
  hidden: null,
  requires_code: null,
  personalized: null,
  ...over,
});

const edition = { endsOn: "2026-08-02", timeZone: "Europe/Prague" };

function catalog(
  types: TypeRow[],
  over: { sales?: [string, SessionSale][]; pools?: SalePool[] } = {},
) {
  return {
    types: new Map(types.map((t) => [t.id, t])),
    sales: new Map(over.sales ?? []),
    pools: over.pools ?? [],
    currency: "EUR",
    edition,
  };
}

/** The `ServiceError` `fn` throws, as its code, status and details. */
function refusal(fn: () => unknown): [string, number, unknown] {
  try {
    fn();
  } catch (err) {
    if (err instanceof ServiceError) return [err.code, err.status, err.details];
    throw err;
  }
  throw new Error("expected a ServiceError");
}

describe("the edition a request's lines are of", () => {
  const types = new Map([
    ["pass", type("pass")],
    ["seat", type("seat", { scope: "session" })],
    ["draft", type("draft", { public: false })],
    ["elsewhere", type("elsewhere", { event_id: "another" })],
    ["next", type("next", { edition_id: "next-edition" })],
  ]);

  it("refuses a type that is unknown, not public or of another event, naming the line", () => {
    for (const ticketTypeId of ["missing", "draft", "elsewhere"]) {
      const lines = [
        { ticketTypeId: "pass", quantity: 1 },
        { ticketTypeId, quantity: 1 },
      ];
      expect(refusal(() => requestEdition(lines, types, EVENT))).toEqual([
        "ticket_type_unavailable",
        422,
        { index: 1 },
      ]);
    }
  });

  it("refuses types of two editions", () => {
    const lines = [
      { ticketTypeId: "pass", quantity: 1 },
      { ticketTypeId: "next", quantity: 1 },
    ];
    const two = new Map([
      ["pass", types.get("pass")!],
      ["next", types.get("next")!],
    ]);
    expect(refusal(() => requestEdition(lines, two, EVENT))).toEqual([
      "invalid_body",
      400,
      { field: "lines" },
    ]);
  });
});

describe("the account an order sells under", () => {
  const settings = { sales_open: true, live_account_id: "live", test_account_id: "test" };

  it("is none with sales closed or no live account", () => {
    for (const s of [
      { ...settings, sales_open: false },
      { ...settings, sales_open: null },
      { ...settings, live_account_id: null },
    ]) {
      expect(refusal(() => saleAccount(s, false))).toEqual(["sales_closed", 409, {}]);
    }
  });
});

describe("pricing lines", () => {
  const price = (
    types: TypeRow[],
    lines: { ticketTypeId: string; sessionId?: string; quantity: number }[],
    over: Parameters<typeof catalog>[1] & { test?: boolean; now?: number } = {},
  ) => priceLines(lines, catalog(types, over), over.test ?? false, over.now ?? NOW);

  it("prices each ticket at its type's price, its tax inside", () => {
    const [line] = price(
      [type("pass", { price: 11900, tax_rate: 19 })],
      [{ ticketTypeId: "pass", quantity: 3 }],
    );
    expect(line).toMatchObject({
      index: 0,
      ticketTypeId: "pass",
      sessionId: null,
      quantity: 3,
      listPrice: 11900,
      price: 11900,
      tax: 1900,
      taxRate: 19,
      locked: false,
    });
  });

  it("opens a type's window at its start and closes it at its end", () => {
    const t = type("pass", {
      sale_from: "2026-07-01T12:00:00.000Z",
      sale_until: "2026-07-01T13:00:00.000Z",
    });
    const lines = [{ ticketTypeId: "pass", quantity: 1 }];
    expect(refusal(() => price([t], lines, { now: NOW - 1 }))).toEqual([
      "not_on_sale",
      409,
      { index: 0 },
    ]);
    expect(price([t], lines, { now: NOW })).toHaveLength(1);
    expect(price([t], lines, { now: NOW + 3_600_000 - 1 })).toHaveLength(1);
    expect(refusal(() => price([t], lines, { now: NOW + 3_600_000 }))).toEqual([
      "sale_ended",
      409,
      { index: 0 },
    ]);
  });

  it("locks a line whose type is hidden or needs a code", () => {
    const lines = price(
      [type("open"), type("hidden", { hidden: true }), type("coded", { requires_code: true })],
      [
        { ticketTypeId: "open", quantity: 1 },
        { ticketTypeId: "hidden", quantity: 1 },
        { ticketTypeId: "coded", quantity: 1 },
      ],
    );
    expect(lines.map((l) => l.locked)).toEqual([false, true, true]);
  });
});
