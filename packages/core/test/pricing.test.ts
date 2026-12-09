// Pricing a hold's lines, without a database: the types a request may name, the account it sells
// under, each line's window, quantities and price, and the pools it draws from.
import type { SalePool } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { ServiceError } from "../src/index.ts";
import {
  codeLines,
  codeRefusal,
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

  it("is the one edition of its types", () => {
    const lines = [
      { ticketTypeId: "pass", quantity: 1 },
      { ticketTypeId: "seat", sessionId: "s1", quantity: 2 },
    ];
    expect(requestEdition(lines, new Map([...types].filter(([id]) => id !== "next")), EVENT)).toBe(
      EDITION,
    );
  });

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

  it("refuses a session type without a session, and a session on any other type", () => {
    expect(
      refusal(() => requestEdition([{ ticketTypeId: "seat", quantity: 1 }], types, EVENT)),
    ).toEqual(["invalid_body", 400, { field: "lines.0.sessionId" }]);
    expect(
      refusal(() =>
        requestEdition([{ ticketTypeId: "pass", sessionId: "s1", quantity: 1 }], types, EVENT),
      ),
    ).toEqual(["invalid_body", 400, { field: "lines.0.sessionId" }]);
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

  it("is the live account while sales are open", () => {
    expect(saleAccount(settings, false)).toBe("live");
  });

  it("is none with sales closed or no live account", () => {
    for (const s of [
      { ...settings, sales_open: false },
      { ...settings, sales_open: null },
      { ...settings, live_account_id: null },
    ]) {
      expect(refusal(() => saleAccount(s, false))).toEqual(["sales_closed", 409, {}]);
    }
  });

  it("is the test account for a test order, sales open or not", () => {
    expect(saleAccount({ ...settings, sales_open: false, live_account_id: null }, true)).toBe(
      "test",
    );
    expect(refusal(() => saleAccount({ ...settings, test_account_id: null }, true))).toEqual([
      "test_mode_unavailable",
      409,
      {},
    ]);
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

  it("names the pools a line draws from, and takes none of them for a test order", () => {
    const pools: SalePool[] = [
      { id: "all", size: 100, taken: 0, ticketTypeIds: ["pass", "vip"] },
      { id: "vip-only", size: 10, taken: 0, ticketTypeIds: ["vip"] },
    ];
    const types = [type("pass"), type("vip")];
    const lines = [
      { ticketTypeId: "pass", quantity: 1 },
      { ticketTypeId: "vip", quantity: 1 },
    ];
    const live = price(types, lines, { pools });
    expect(live.map((l) => l.pools)).toEqual([["all"], ["all", "vip-only"]]);
    const test = price(types, lines, { pools, test: true });
    expect(test.map((l) => l.pools)).toEqual([[], []]);
    expect(test.map((l) => l.scopePools)).toEqual([["all"], ["all", "vip-only"]]);
  });

  it("refuses the same type and session twice", () => {
    expect(
      refusal(() =>
        price(
          [type("pass")],
          [
            { ticketTypeId: "pass", quantity: 1 },
            { ticketTypeId: "pass", quantity: 2 },
          ],
        ),
      ),
    ).toEqual(["invalid_body", 400, { field: "lines.1" }]);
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

  it("ends a pass's sale with the edition's last day, whatever its own end", () => {
    const t = type("pass", { sale_until: "2026-12-31T00:00:00Z" });
    const lines = [{ ticketTypeId: "pass", quantity: 1 }];
    // The edition ends on 2 August in Prague: the day after starts at 22:00 UTC.
    const end = Date.parse("2026-08-02T22:00:00Z");
    expect(price([t], lines, { now: end - 1 })).toHaveLength(1);
    expect(refusal(() => price([t], lines, { now: end }))[0]).toBe("sale_ended");
  });

  it("ends a day ticket's sale with its last day", () => {
    const t = type("day", { scope: "days", days: ["2026-07-10", "2026-07-11"] });
    const lines = [{ ticketTypeId: "day", quantity: 1 }];
    const end = Date.parse("2026-07-11T22:00:00Z");
    expect(price([t], lines, { now: end - 1 })).toHaveLength(1);
    expect(refusal(() => price([t], lines, { now: end }))[0]).toBe("sale_ended");
  });

  it("keeps a line within its type's fewest and most per order", () => {
    const t = type("group", { min_per_order: 2, max_per_order: 4 });
    const of = (quantity: number) => [{ ticketTypeId: "group", quantity }];
    expect(refusal(() => price([t], of(1)))).toEqual([
      "quantity_below_minimum",
      422,
      { index: 0, min: 2 },
    ]);
    expect(price([t], of(2))).toHaveLength(1);
    expect(price([t], of(4))).toHaveLength(1);
    expect(refusal(() => price([t], of(5)))).toEqual([
      "quantity_above_maximum",
      422,
      { index: 0, max: 4 },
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

  describe("of a session", () => {
    const seat = type("seat", { scope: "session", price: 2000 });
    const reduced = type("reduced", { scope: "session", price: 1500 });
    const sale = (over: Partial<SessionSale> = {}): [string, SessionSale] => [
      "s1",
      {
        session: {
          id: "s1",
          startsAt: "2026-07-10T18:00:00Z",
          endsAt: "2026-07-10T20:00:00Z",
        },
        prices: [{ ticketTypeId: "seat", price: 2500 }],
        overrides: [],
        ...over,
      },
    ];
    const line = (ticketTypeId = "seat") => [{ ticketTypeId, sessionId: "s1", quantity: 2 }];

    it("takes the price of the session's price list over the type's", () => {
      const [l] = price([seat, reduced], line(), { sales: [sale()] });
      expect(l).toMatchObject({ sessionId: "s1", listPrice: 2500, price: 2500 });
    });

    it("takes an override's price over the list's", () => {
      const [l] = price([seat], line(), {
        sales: [sale({ overrides: [{ ticketTypeId: "seat", price: 3000 }] })],
      });
      expect(l!.listPrice).toBe(3000);
    });

    it("refuses a session that sells no tickets or is not of the edition", () => {
      expect(refusal(() => price([seat], line()))).toEqual([
        "ticket_type_unavailable",
        422,
        { index: 0 },
      ]);
    });

    it("refuses a type the session does not sell", () => {
      expect(refusal(() => price([seat, reduced], line("reduced"), { sales: [sale()] }))).toEqual([
        "ticket_type_unavailable",
        422,
        { index: 0 },
      ]);
    });

    it("refuses a cancelled session", () => {
      const cancelled = sale();
      cancelled[1].session.cancelledAt = "2026-06-30T09:00:00Z";
      expect(refusal(() => price([seat], line(), { sales: [cancelled] }))).toEqual([
        "session_cancelled",
        409,
        { index: 0 },
      ]);
    });

    it("sells until the session ends, and no longer", () => {
      const end = Date.parse("2026-07-10T20:00:00Z");
      expect(price([seat], line(), { sales: [sale()], now: end - 1 })).toHaveLength(1);
      expect(refusal(() => price([seat], line(), { sales: [sale()], now: end }))[0]).toBe(
        "sale_ended",
      );
    });

    it("draws from the session's pools", () => {
      const pools: SalePool[] = [
        { id: "hall", sessionId: "s1", size: 200, taken: 0, allTypes: true },
        { id: "other-hall", sessionId: "s2", size: 200, taken: 0, allTypes: true },
        { id: "edition", size: 500, taken: 0, ticketTypeIds: ["seat"] },
      ];
      const [l] = price([seat], line(), { sales: [sale()], pools });
      expect(l!.pools).toEqual(["hall", "edition"]);
    });
  });
});

describe("a code over priced lines", () => {
  const lines = priceLines(
    [
      { ticketTypeId: "pass", quantity: 2 },
      { ticketTypeId: "coded", quantity: 1 },
    ],
    catalog([type("pass"), type("coded", { requires_code: true, tax_rate: 7 })], {
      pools: [{ id: "all", size: 10, taken: 0, ticketTypeIds: ["pass", "coded"] }],
    }),
    true,
    NOW,
  );

  it("reads each line's type, price, tax rate, lock and the pools its scope matches", () => {
    expect(codeLines(lines)).toEqual([
      {
        ticketTypeId: "pass",
        pools: ["all"],
        listPrice: 5000,
        taxRate: 0,
        quantity: 2,
        locked: false,
      },
      {
        ticketTypeId: "coded",
        pools: ["all"],
        listPrice: 5000,
        taxRate: 7,
        quantity: 1,
        locked: true,
      },
    ]);
  });

  it("is refused naming the request's line", () => {
    const required = codeRefusal({ ok: false, reason: "code_required", index: 1 }, lines);
    expect([required.code, required.status, required.details]).toEqual([
      "code_required",
      422,
      { index: 1 },
    ]);
    const limit = codeRefusal({ ok: false, reason: "code_limit", index: 0, available: 1 }, lines);
    expect([limit.code, limit.status, limit.details]).toEqual([
      "code_limit",
      409,
      { index: 0, available: 1 },
    ]);
  });
});
