// Runs packages/schema/vectors/ticket-prices.json: the money of a ticket sale, which the server,
// the website and the apps compute alike.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyCode,
  applyDiscount,
  currencyExponent,
  formatMinor,
  minimumCharge,
  priceLine,
  receiptTotals,
  taxOf,
  ticketPrice,
  type CodeLine,
  type CodeTerms,
  type TicketDiscount,
} from "../src/index.ts";

const doc = JSON.parse(
  readFileSync(new URL("../vectors/ticket-prices.json", import.meta.url), "utf8"),
) as {
  exponents: { currency: string; expected: number }[];
  discounts: { name: string; listPrice: number; discount?: TicketDiscount; expected: number }[];
  taxes: { name: string; price: number; taxRate?: number; expected: number }[];
  tickets: {
    name: string;
    listPrice: number;
    taxRate?: number;
    discount?: TicketDiscount;
    expected: unknown;
  }[];
  lines: {
    name: string;
    listPrice: number;
    quantity: number;
    taxRate?: number;
    discount?: TicketDiscount;
    expected: unknown;
  }[];
  receipts: {
    name: string;
    tickets: { price: number; tax: number; taxRate: number }[];
    expected: unknown;
  }[];
  formats: { amount: number; currency: string; expected: string }[];
  minimums: { currency: string; expected: number }[];
  codes: {
    name: string;
    lines: CodeLine[];
    code: CodeTerms | null;
    usesLeft: number | null;
    expected: unknown;
  }[];
};

describe("ticket prices", () => {
  it("currencies: exponent, minimum charge and format", () => {
    for (const v of doc.exponents) {
      expect(currencyExponent(v.currency), v.currency).toBe(v.expected);
    }
    for (const v of doc.minimums) expect(minimumCharge(v.currency), v.currency).toBe(v.expected);
    for (const v of doc.formats) {
      expect(formatMinor(v.amount, v.currency), `${v.amount} ${v.currency}`).toBe(v.expected);
    }
  });

  it("discounts and taxes", () => {
    for (const v of doc.discounts) {
      expect(applyDiscount(v.listPrice, v.discount), v.name).toBe(v.expected);
    }
    for (const v of doc.taxes) expect(taxOf(v.price, v.taxRate), v.name).toBe(v.expected);
  });

  it("tickets, lines and receipts", () => {
    for (const v of doc.tickets) {
      expect(ticketPrice(v.listPrice, v.taxRate, v.discount), v.name).toEqual(v.expected);
    }
    for (const v of doc.lines) {
      const line = priceLine(v.listPrice, v.quantity, v.taxRate, v.discount);
      expect(line, v.name).toEqual(v.expected);
    }
    for (const v of doc.receipts) expect(receiptTotals(v.tickets), v.name).toEqual(v.expected);
  });

  it("codes", () => {
    for (const v of doc.codes) {
      expect(applyCode(v.lines, v.code, v.usesLeft), v.name).toEqual(v.expected);
    }
  });
});
