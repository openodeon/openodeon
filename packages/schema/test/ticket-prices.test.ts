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
  it.each(doc.exponents)("exponent of $currency", (v) => {
    expect(currencyExponent(v.currency)).toBe(v.expected);
  });
  it.each(doc.discounts)("discount: $name", (v) => {
    expect(applyDiscount(v.listPrice, v.discount)).toBe(v.expected);
  });
  it.each(doc.taxes)("tax: $name", (v) => {
    expect(taxOf(v.price, v.taxRate)).toBe(v.expected);
  });
  it.each(doc.tickets)("ticket: $name", (v) => {
    expect(ticketPrice(v.listPrice, v.taxRate, v.discount)).toEqual(v.expected);
  });
  it.each(doc.lines)("line: $name", (v) => {
    expect(priceLine(v.listPrice, v.quantity, v.taxRate, v.discount)).toEqual(v.expected);
  });
  it.each(doc.receipts)("receipt: $name", (v) => {
    expect(receiptTotals(v.tickets)).toEqual(v.expected);
  });
  it.each(doc.formats)("format $amount $currency", (v) => {
    expect(formatMinor(v.amount, v.currency)).toBe(v.expected);
  });
  it.each(doc.codes)("code: $name", (v) => {
    expect(applyCode(v.lines, v.code, v.usesLeft)).toEqual(v.expected);
  });
  it.each(doc.minimums)("minimum charge of $currency", (v) => {
    expect(minimumCharge(v.currency)).toBe(v.expected);
  });
});
