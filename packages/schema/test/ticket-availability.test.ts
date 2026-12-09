// Runs packages/schema/vectors/ticket-availability.json: the availability of native ticket sales,
// which the server derives for the sessions feed and `GET /v1/events/{id}/availability`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  availabilityAt,
  editionTypeAvailability,
  minorToDecimal,
  passSaleUntil,
  poolState,
  sessionAvailabilityAt,
  sessionSales,
  stockState,
  type SaleEdition,
  type SalePool,
  type SaleType,
  type SessionAvailability,
  type SessionSaleInput,
  type StockPool,
  type StockState,
} from "../src/index.ts";

interface Doc {
  pools: { name: string; pool: StockPool; previous?: SessionAvailability; expected: string }[];
  stock: { name: string; pools: StockPool[]; previous?: SessionAvailability; expected: string }[];
  at: {
    name: string;
    sale: { stock: StockState | "ended"; onSaleAt?: string; saleUntil?: string };
    now: string;
    expected: string;
  }[];
  sessions: {
    name: string;
    input: SessionSaleInput;
    expected: unknown;
    at: { now: string; cancelled: boolean; expected: unknown }[];
  }[];
  saleEnds: { name: string; type: SaleType; edition: SaleEdition; expected: string | null }[];
  editionTypes: {
    name: string;
    type: SaleType;
    edition: SaleEdition;
    pools: SalePool[];
    now: string;
    expected: string;
  }[];
  money: { amount: number; currency: string; expected: number }[];
}

const doc = JSON.parse(
  readFileSync(new URL("../vectors/ticket-availability.json", import.meta.url), "utf8"),
) as Doc;

describe("ticket availability", () => {
  it.each(doc.pools.map((c) => [c.name, c] as const))("pool: %s", (_, c) => {
    expect(poolState(c.pool, c.previous)).toBe(c.expected);
  });

  it.each(doc.stock.map((c) => [c.name, c] as const))("stock: %s", (_, c) => {
    expect(stockState(c.pools, c.previous)).toBe(c.expected);
  });

  it.each(doc.at.map((c) => [c.name, c] as const))("at: %s", (_, c) => {
    expect(availabilityAt(c.sale, Date.parse(c.now))).toBe(c.expected);
  });

  it.each(doc.sessions.map((c) => [c.name, c] as const))("session: %s", (_, c) => {
    const sale = sessionSales(c.input);
    expect(sale).toEqual(c.expected);
    for (const a of c.at) {
      expect(sessionAvailabilityAt(sale, a.cancelled, Date.parse(a.now))).toEqual(a.expected);
    }
  });

  it.each(doc.saleEnds.map((c) => [c.name, c] as const))("sale end: %s", (_, c) => {
    expect(passSaleUntil(c.type, c.edition) ?? null).toBe(c.expected);
  });

  it.each(doc.editionTypes.map((c) => [c.name, c] as const))("edition type: %s", (_, c) => {
    expect(editionTypeAvailability(c.type, c.edition, c.pools, Date.parse(c.now))).toBe(c.expected);
  });

  it.each(doc.money.map((c) => [`${c.amount} ${c.currency}`, c] as const))("money: %s", (_, c) => {
    expect(minorToDecimal(c.amount, c.currency)).toBe(c.expected);
  });
});
