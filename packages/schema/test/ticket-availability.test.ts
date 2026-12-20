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
  it("pools and stock", () => {
    for (const c of doc.pools) expect(poolState(c.pool, c.previous), c.name).toBe(c.expected);
    for (const c of doc.stock) expect(stockState(c.pools, c.previous), c.name).toBe(c.expected);
  });

  it("a sale at a moment, and when a pass's sale ends", () => {
    for (const c of doc.at) {
      expect(availabilityAt(c.sale, Date.parse(c.now)), c.name).toBe(c.expected);
    }
    for (const c of doc.saleEnds) {
      expect(passSaleUntil(c.type, c.edition) ?? null, c.name).toBe(c.expected);
    }
    for (const c of doc.editionTypes) {
      const got = editionTypeAvailability(c.type, c.edition, c.pools, Date.parse(c.now));
      expect(got, c.name).toBe(c.expected);
    }
  });

  it("sessions", () => {
    for (const c of doc.sessions) {
      const sale = sessionSales(c.input);
      expect(sale, c.name).toEqual(c.expected);
      for (const a of c.at) {
        const got = sessionAvailabilityAt(sale, a.cancelled, Date.parse(a.now));
        expect(got, `${c.name} at ${a.now}`).toEqual(a.expected);
      }
    }
  });

  it("money as a decimal", () => {
    for (const c of doc.money) {
      expect(minorToDecimal(c.amount, c.currency), `${c.amount} ${c.currency}`).toBe(c.expected);
    }
  });
});
