/** An edition's ticket settings: the currencies they accept. */
import { describe, expect, it } from "vitest";
import { TICKET_CURRENCIES, TicketSettings, currencyExponent } from "../src/index.ts";

const ID = "018f3f2e-7b1a-7c3e-9d2a-000000000001";
const ok = (v: Record<string, unknown>) =>
  TicketSettings.schema.safeParse({ id: ID, schemaVersion: 1, currency: "EUR", ...v }).success;

describe("ticket settings", () => {
  it("accept the listed currencies and no other", () => {
    for (const currency of TICKET_CURRENCIES) expect(ok({ currency })).toBe(true);
    expect(ok({ currency: "BIF" })).toBe(false);
    expect(ok({ currency: "EUX" })).toBe(false);
    expect(ok({ currency: "eur" })).toBe(false);
  });

  it("list each currency once, with decimals the prices can be typed in", () => {
    expect(new Set(TICKET_CURRENCIES).size).toBe(TICKET_CURRENCIES.length);
    for (const c of TICKET_CURRENCIES) expect([0, 2]).toContain(currencyExponent(c));
  });
});
