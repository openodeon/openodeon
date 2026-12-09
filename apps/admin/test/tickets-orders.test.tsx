/**
 * Codes and orders in the admin: whether a code can be used now, the key a refund is sent with
 * (one per refund meant, a new one after Stripe refused), an action the role does not hold said
 * in words, and the orders hidden from a role that cannot read them.
 */
import { basketId } from "@openodeon/schema";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { codeState } from "../src/tickets/codes.tsx";
import { newRequestKey } from "../src/tickets/files.ts";
import { OrderScreen } from "../src/tickets/order.tsx";
import { edition, renderInApp } from "./render.tsx";

describe("a code", () => {
  const now = Date.parse("2027-06-01T12:00:00Z");
  it("is usable between its dates while uses are left", () => {
    expect(codeState({ used: 0 }, now)).toBe("valid");
    expect(codeState({ validFrom: "2027-06-02T00:00:00Z", used: 0 }, now)).toBe("notYet");
    expect(codeState({ validUntil: "2027-06-01T12:00:00Z", used: 0 }, now)).toBe("ended");
    expect(codeState({ maxUses: 2, used: 2 }, now)).toBe("usedUp");
    expect(codeState({ maxUses: 2, used: 1 }, now)).toBe("valid");
  });
});

describe("a request key", () => {
  it("is random and long enough for the API", () => {
    const a = newRequestKey();
    expect(basketId.safeParse(a).success).toBe(true);
    expect(newRequestKey()).not.toBe(a);
  });
});

const ORDER = "00000000-0000-4000-8000-0000000000f1";
const TICKET = "00000000-0000-4000-8000-0000000000f2";
const at = "2027-01-01T00:00:00Z";
const detail = {
  order: {
    id: ORDER,
    eventId: "e1",
    editionId: edition.id,
    code: "ABC234",
    state: "paid",
    paymentStatus: "paid",
    source: "web",
    test: false,
    email: "ana@example.com",
    name: "Ana",
    answers: {},
    currency: "EUR",
    total: 1200,
    paid: 1200,
    refunded: 0,
    refundable: 1200,
    tokenVersion: 1,
    needsReview: false,
    tickets: 1,
    createdAt: at,
    paidAt: at,
  },
  lines: [],
  tickets: [
    {
      id: TICKET,
      orderId: ORDER,
      lineId: "l1",
      editionId: edition.id,
      ticketTypeId: "t1",
      name: "Adult",
      listPrice: 1200,
      discount: 0,
      price: 1200,
      tax: 109,
      taxRate: 10,
      state: "valid",
      stockReleased: false,
      test: false,
      tokenVersion: 1,
      createdAt: at,
    },
  ],
  sessions: [],
  payments: [
    {
      id: "p1",
      orderId: ORDER,
      provider: "stripe",
      amount: 1200,
      currency: "EUR",
      state: "confirmed",
      paymentIntentId: "pi_1",
      createdAt: at,
    },
  ],
  refunds: [],
  attempts: [],
  disputes: [],
  ledger: [],
  audit: [],
};

/** The order's API: Stripe refuses the first refund, takes the second. */
function serve() {
  const refunds: { requestKey: string; manual?: boolean }[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (url.pathname.endsWith("/refunds")) {
      refunds.push(JSON.parse(String(init?.body)));
      return refunds.length === 1
        ? json(
            { error: { code: "refund_refused", refundId: "r1", providerCode: "card_declined" } },
            502,
          )
        : json(
            {
              id: "r2",
              orderId: ORDER,
              amount: 1200,
              currency: "EUR",
              state: "succeeded",
              source: "staff",
              manual: false,
              ticketIds: [TICKET],
              createdAt: at,
            },
            201,
          );
    }
    if (url.pathname === `/v1/orders/${ORDER}`) return json(detail);
    if (url.pathname === "/v1/ticket-settings")
      return json({
        items: [
          {
            id: "s1",
            editionId: edition.id,
            currency: "EUR",
            schemaVersion: 1,
            createdAt: at,
            updatedAt: at,
          },
        ],
        nextCursor: null,
      });
    return json({ items: [], nextCursor: null });
  }) as typeof fetch;
  return refunds;
}

describe("an order", () => {
  it("refunds through Stripe with one key per refund meant, and says why Stripe refused", async () => {
    const refunds = serve();
    renderInApp(<OrderScreen orderId={ORDER} />, { role: "sales", router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    const send = await screen.findByRole("button", { name: "Refund €12.00" });
    await user.click(send);
    expect(await screen.findByText(/Stripe refused this refund \(card_declined\)/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Refund €12.00" }));
    await waitFor(() => expect(refunds).toHaveLength(2));
    expect(refunds[0]!.requestKey).not.toBe(refunds[1]!.requestKey);
    expect(refunds[0]!.manual).toBeUndefined();
  });

  it("says what a role that only reads orders cannot do", async () => {
    serve();
    renderInApp(<OrderScreen orderId={ORDER} />, {
      role: "sales",
      router: true,
      permissions: ["content:read", "orders:read"],
    });
    expect(await screen.findByText(/Your role can see this order but not:/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refund" })).toBeNull();
  });

  it("is not shown to a role without orders", async () => {
    serve();
    renderInApp(<OrderScreen orderId={ORDER} />, { role: "editor", router: true });
    expect(await screen.findByText(/Your role does not let you see orders/)).toBeTruthy();
  });
});
