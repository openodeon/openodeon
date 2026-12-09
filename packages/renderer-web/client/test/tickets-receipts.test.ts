// @vitest-environment jsdom
// The order page's receipts (E4), drawn by the page's script from the order: the order's receipt,
// then each refund that went through with its own number, the receipt it refunds, its tickets and
// the tax reversed per rate; a cancelled order that was paid keeps them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { startOrder } from "../tickets/order.ts";
import { renderOrderPage } from "../../src/index.ts";
import {
  fixtureFeeds,
  fixtureSnapshot,
  NOW,
  resolver,
  translator,
  URLS,
} from "../../test/harness.ts";
import { memoryData } from "../../test/memory-data.ts";

const TOKEN = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA";

const receipt = {
  number: 41,
  issuedAt: "2026-01-01T10:00:00Z",
  seller: { legalName: "Fest SL", streetAddress: "Calle 1, Madrid", taxId: "ESB12345678" },
  lines: [{ description: "Festival pass", quantity: 2, price: 5000, total: 10000, taxRate: 21 }],
  taxes: [{ rate: 21, gross: 10000, tax: 1736, net: 8264 }],
  total: 10000,
  tax: 1736,
  currency: "EUR",
};
const refund = {
  id: "0b000000-0000-4000-8000-0000000000f1",
  number: 57,
  refunds: 41,
  issuedAt: "2026-01-03T10:00:00Z",
  lines: [{ description: "Festival pass", quantity: 1, price: 5000, total: 5000, taxRate: 21 }],
  taxes: [{ rate: 21, gross: 5000, tax: 868, net: 4132 }],
  amount: 5000,
  tax: 868,
  currency: "EUR",
};

const order = (extra: Record<string, unknown> = {}) => ({
  id: "0b000000-0000-4000-8000-000000000001",
  eventId: "e",
  code: "ABC234",
  state: "paid",
  paymentStatus: "partlyRefunded",
  test: false,
  answers: {},
  currency: "EUR",
  total: 10000,
  createdAt: "2026-01-01T00:00:00Z",
  canPay: false,
  settling: false,
  lines: [],
  tickets: [],
  sessions: [],
  receipt,
  refunds: [refund],
  ...extra,
});

async function open(body: unknown) {
  const html = renderOrderPage({
    snapshot: fixtureSnapshot("en", (s) => {
      s.event.name = "Fest";
    }),
    data: memoryData({ feeds: fixtureFeeds("en"), resolve: resolver(NOW) }),
    api: "/_/api/v1/events/e",
    orderBase: "/order",
    ticketBase: "/ticket",
    checkout: "/tickets",
    now: NOW,
    urls: URLS,
    t: translator("en"),
    token: TOKEN,
    eventId: "e",
  }).html;
  document.documentElement.innerHTML = /<html[^>]*>([\s\S]*)<\/html>/.exec(html)![1]!;
  window.history.replaceState(null, "", `/order/${TOKEN}`);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  );
  startOrder(document);
  await vi.waitFor(() => {
    expect(document.querySelector("[data-tp-order]")!.getAttribute("aria-busy")).toBeNull();
  });
  return [...document.querySelectorAll<HTMLElement>(".tp-receipt")];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("receipts", () => {
  it("draws each refund's receipt under the order's, naming the receipt it refunds", async () => {
    const [own, back] = await open(order());
    expect(own!.textContent).toContain("Receipt number 41");
    expect(back!.querySelector("h2")!.textContent).toBe("Refund receipt");
    const text = back!.textContent!;
    expect(text).toContain("Receipt number 57");
    expect(text).toContain("Refunds receipt number 41");
    expect(text).toContain("1 × Festival pass");
    expect(text).toContain("Refunded€50");
    expect(text).toContain("Tax refunded at 21 %: €8.68 of €50");
    // One button prints them all.
    expect(back!.querySelector("button")).toBeNull();
  });

  it("keeps the receipts of a cancelled order that was paid, and draws none without one", async () => {
    const receipts = await open(order({ state: "cancelled", paymentStatus: "refunded" }));
    expect(receipts).toHaveLength(2);
    expect(await open(order({ receipt: undefined, refunds: undefined }))).toHaveLength(0);
  });
});
