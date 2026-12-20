// Refunds, without a database: what is left to refund, what a refund's change of state writes,
// its ledger rows, when a provider's refund returns all an order kept, and what a staff refund
// returns and of which payment.
import { describe, expect, it } from "vitest";
import { ServiceError } from "../src/index.ts";
import {
  refundable,
  refundEffect,
  refundLedgerRows,
  staffRefund,
  type OrderMoney,
  type RefundSource,
  type RefundState,
} from "../src/tickets/refund-rules.ts";

const money = (m: Partial<OrderMoney>): OrderMoney => ({
  confirmed: 0,
  refunded: 0,
  pending: 0,
  automatic: 0,
  ...m,
});

/** The `ServiceError` `fn` throws. */
function refusal(fn: () => unknown): ServiceError {
  try {
    fn();
  } catch (err) {
    if (err instanceof ServiceError) return err;
    throw err;
  }
  throw new Error("expected a ServiceError");
}

describe("what is left to refund", () => {
  it("is the confirmed money less refunds that went through or are under way", () => {
    expect(refundable(money({ confirmed: 5000 }))).toBe(5000);
    expect(refundable(money({ confirmed: 5000, refunded: 1500, pending: 1000 }))).toBe(2500);
  });
});

describe("a refund's change of state", () => {
  const states: RefundState[] = ["pending", "succeeded", "failed", "canceled"];
  const sources: RefundSource[] = ["provider", "automatic", "staff"];

  it("writes nothing when the state does not change: a webhook after the answer, a retried job", () => {
    for (const s of states) for (const src of sources) expect(refundEffect(s, s, src)).toBe("none");
  });

  it("books a staff refund that went through: its tickets' ledger rows and the buyer's mail", () => {
    expect(refundEffect("pending", "succeeded", "staff")).toBe("book_staff");
  });

  it("frees the tickets of a pending refund that failed or was cancelled", () => {
    for (const src of sources) {
      expect(refundEffect("pending", "failed", src)).toBe("free_tickets");
      expect(refundEffect("pending", "canceled", src)).toBe("free_tickets");
    }
  });
});

describe("the ledger rows of a refund", () => {
  const order = {
    id: "order",
    org_id: "org",
    event_id: "event",
    edition_id: "edition",
    currency: "EUR",
    test: false,
  };
  const ticket = (id: string, price: number, tax: number, taxRate = 19) => ({
    id,
    ticket_type_id: "type",
    session_id: null,
    price,
    tax,
    tax_rate: taxRate,
    test: false,
  });

  it("reverse each ticket's price and tax exactly", () => {
    const rows = refundLedgerRows(order, { id: "refund", amount: 3000 }, [
      ticket("a", 2000, 319),
      ticket("b", 1000, 65, 7),
    ]);
    expect(rows).toEqual([
      expect.objectContaining({ ticketId: "a", amount: -2000, tax: -319, taxRate: 19 }),
      expect.objectContaining({ ticketId: "b", amount: -1000, tax: -65, taxRate: 7 }),
    ]);
    for (const r of rows) {
      expect(r).toMatchObject({
        orgId: "org",
        eventId: "event",
        editionId: "edition",
        orderId: "order",
        kind: "refunded",
        discount: 0,
        currency: "EUR",
        refundId: "refund",
        test: false,
      });
    }
  });
});

describe("what a staff refund returns", () => {
  const paid = { state: "paid" };
  const tickets = [
    { id: "a", price: 2000, refund_id: null },
    { id: "b", price: 1500, refund_id: null },
    { id: "c", price: 1000, refund_id: "earlier" },
  ];

  it("is at most what is left to refund", () => {
    const m = money({ confirmed: 4500, refunded: 1000, pending: 2500 });
    expect(staffRefund(paid, tickets, ["a"], m).amount).toBe(1000);
  });

  it("refuses a ticket refunded already, naming it", () => {
    const e = refusal(() => staffRefund(paid, tickets, ["a", "c"], money({ confirmed: 4500 })));
    expect([e.code, e.status, e.details]).toEqual(["ticket_refunded", 409, { ticketId: "c" }]);
  });
});
