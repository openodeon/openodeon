// Refunds, without a database: what is left to refund, what a refund's change of state writes,
// its ledger rows, when a provider's refund returns all an order kept, and what a staff refund
// returns and of which payment.
import { describe, expect, it } from "vitest";
import { ServiceError } from "../src/index.ts";
import {
  refundable,
  refundEffect,
  refundLedgerRows,
  refundPayment,
  returnsAllKept,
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

  it("is never negative", () => {
    expect(refundable(money({ confirmed: 2000, refunded: 2000, pending: 500 }))).toBe(0);
    expect(refundable(money({}))).toBe(0);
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

  it("books a provider's refund that went through as a dashboard refund", () => {
    expect(refundEffect("pending", "succeeded", "provider")).toBe("book_provider");
  });

  it("keeps an automatic refund out of the ledger", () => {
    expect(refundEffect("pending", "succeeded", "automatic")).toBe("none");
  });

  it("books a refund the provider first failed and then put through", () => {
    expect(refundEffect("failed", "succeeded", "staff")).toBe("book_staff");
    expect(refundEffect("canceled", "succeeded", "provider")).toBe("book_provider");
  });

  it("frees the tickets of a pending refund that failed or was cancelled", () => {
    for (const src of sources) {
      expect(refundEffect("pending", "failed", src)).toBe("free_tickets");
      expect(refundEffect("pending", "canceled", src)).toBe("free_tickets");
    }
  });

  it("frees nothing when a refund that is not pending fails", () => {
    expect(refundEffect("succeeded", "failed", "staff")).toBe("none");
    expect(refundEffect("failed", "canceled", "staff")).toBe("none");
    expect(refundEffect("succeeded", "pending", "provider")).toBe("none");
  });
});

describe("a provider's refund returning all the order kept", () => {
  it("does once the refunds that went through reach the confirmed money", () => {
    expect(returnsAllKept({ confirmed: 4000, refunded: 4000, automatic: 0 }, 0)).toBe(true);
    expect(returnsAllKept({ confirmed: 4000, refunded: 4500, automatic: 0 }, 0)).toBe(true);
  });

  it("does not for a part of it", () => {
    expect(returnsAllKept({ confirmed: 4000, refunded: 3999, automatic: 0 }, 0)).toBe(false);
  });

  it("leaves a second payment sent back automatically out of both sides", () => {
    // Paid twice (8000), the duplicate sent back (4000): the order kept 4000.
    const m = { confirmed: 8000, automatic: 4000 };
    expect(returnsAllKept({ ...m, refunded: 4000 }, 4000)).toBe(false);
    expect(returnsAllKept({ ...m, refunded: 6000 }, 4000)).toBe(false);
    expect(returnsAllKept({ ...m, refunded: 8000 }, 4000)).toBe(true);
    // The automatic refund still pending: the dashboard's refund of 4000 returns all it kept.
    expect(returnsAllKept({ ...m, refunded: 4000 }, 0)).toBe(true);
  });

  it("never does for an order that kept nothing", () => {
    expect(returnsAllKept({ confirmed: 0, refunded: 0, automatic: 0 }, 0)).toBe(false);
    expect(returnsAllKept({ confirmed: 4000, refunded: 4000, automatic: 4000 }, 4000)).toBe(false);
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

  it("add a row without a ticket or tax for an amount below the tickets' prices", () => {
    // 3000 of tickets, 2500 left to refund: 500 goes back on.
    const rows = refundLedgerRows(order, { id: "refund", amount: 2500 }, [
      ticket("a", 2000, 319),
      ticket("b", 1000, 160),
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ amount: 500, tax: 0, refundId: "refund" });
    expect(rows[2]).not.toHaveProperty("ticketId");
    expect(rows.reduce((n, r) => n + r.amount, 0)).toBe(-2500);
  });

  it("are one row without a ticket for a refund that names none", () => {
    expect(refundLedgerRows(order, { id: "refund", amount: 1200 }, [])).toEqual([
      expect.objectContaining({ amount: -1200, tax: 0, test: false }),
    ]);
  });

  it("are none for a refund of nothing", () => {
    expect(refundLedgerRows(order, { id: "refund", amount: 0 }, [])).toEqual([]);
  });

  it("carry each ticket's test flag, and the order's on the row without a ticket", () => {
    const rows = refundLedgerRows({ ...order, test: true }, { id: "refund", amount: 1500 }, [
      { ...ticket("a", 1000, 0), test: true },
    ]);
    expect(rows.map((r) => r.test)).toEqual([true, true]);
  });
});

describe("what a staff refund returns", () => {
  const paid = { state: "paid" };
  const tickets = [
    { id: "a", price: 2000, refund_id: null },
    { id: "b", price: 1500, refund_id: null },
    { id: "c", price: 1000, refund_id: "earlier" },
  ];

  it("is every ticket no refund returned, without ids", () => {
    const r = staffRefund(paid, tickets, undefined, money({ confirmed: 4500, refunded: 1000 }));
    expect(r.tickets.map((t) => t.id)).toEqual(["a", "b"]);
    expect(r.amount).toBe(3500);
  });

  it("is the tickets named, whatever the case of their ids", () => {
    const r = staffRefund(paid, tickets, ["B"], money({ confirmed: 4500 }));
    expect(r.tickets.map((t) => t.id)).toEqual(["b"]);
    expect(r.amount).toBe(1500);
  });

  it("is at most what is left to refund", () => {
    const m = money({ confirmed: 4500, refunded: 1000, pending: 2500 });
    expect(staffRefund(paid, tickets, ["a"], m).amount).toBe(1000);
  });

  it("is of a paid or cancelled order only", () => {
    const m = money({ confirmed: 4500 });
    expect(staffRefund({ state: "cancelled" }, tickets, undefined, m).amount).toBe(3500);
    for (const state of ["held", "pending", "expired"]) {
      const e = refusal(() => staffRefund({ state }, tickets, undefined, m));
      expect([e.code, e.status]).toEqual(["order_not_refundable", 409]);
    }
  });

  it("refuses an id that is no ticket of the order", () => {
    const e = refusal(() => staffRefund(paid, tickets, ["a", "x"], money({ confirmed: 4500 })));
    expect([e.code, e.status, e.details]).toEqual(["invalid_body", 400, { field: "ticketIds" }]);
  });

  it("refuses a ticket refunded already, naming it", () => {
    const e = refusal(() => staffRefund(paid, tickets, ["a", "c"], money({ confirmed: 4500 })));
    expect([e.code, e.status, e.details]).toEqual(["ticket_refunded", 409, { ticketId: "c" }]);
  });

  it("refuses when no ticket or no money is left", () => {
    const done = tickets.map((t) => ({ ...t, refund_id: "earlier" }));
    expect(refusal(() => staffRefund(paid, done, undefined, money({ confirmed: 4500 }))).code).toBe(
      "nothing_to_refund",
    );
    const spent = money({ confirmed: 4500, refunded: 4500 });
    expect(refusal(() => staffRefund(paid, tickets, ["a"], spent)).code).toBe("nothing_to_refund");
    const free = [{ id: "f", price: 0, refund_id: null }];
    expect(refusal(() => staffRefund(paid, free, undefined, money({}))).code).toBe(
      "nothing_to_refund",
    );
  });
});

describe("the payment a staff refund returns money of", () => {
  const stripe = { id: "p1", provider: "stripe", payment_intent_id: "pi_1", room: 3000 };
  const manualPayment = { id: "p0", provider: "manual", payment_intent_id: null, room: 5000 };

  it("is the provider's first payment with an intent", () => {
    const o = { manual: false, amount: 3000, hasAccount: true };
    expect(refundPayment([manualPayment, stripe], o)).toBe(stripe);
  });

  it("needs room for all of the amount", () => {
    const e = refusal(() =>
      refundPayment([stripe], { manual: false, amount: 3001, hasAccount: true }),
    );
    expect([e.code, e.status, e.details]).toEqual([
      "provider_refund_unavailable",
      409,
      { available: 3000 },
    ]);
  });

  it("needs a payment of the provider's and the order's payment account", () => {
    const o = { manual: false, amount: 1000, hasAccount: true };
    expect(refusal(() => refundPayment([manualPayment], o)).details).toEqual({ available: 0 });
    expect(refusal(() => refundPayment([], o)).code).toBe("provider_refund_unavailable");
    expect(refusal(() => refundPayment([stripe], { ...o, hasAccount: false })).details).toEqual({
      available: 3000,
    });
  });

  it("is the first payment, or none, for a refund staff made by hand", () => {
    const o = { manual: true, amount: 9000, hasAccount: false };
    expect(refundPayment([manualPayment, stripe], o)).toBe(manualPayment);
    expect(refundPayment([], o)).toBeNull();
  });
});
