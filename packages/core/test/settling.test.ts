// Settling a payment, without a database: what the provider's report means, which attempt is the
// order's current one, and what confirmed money does to an order in each state.
import { describe, expect, it } from "vitest";
import {
  closedExpiresOrder,
  confirmedEffect,
  currentAttempt,
  paymentReport,
} from "../src/tickets/settle-rules.ts";

describe("the provider's report of a payment", () => {
  it("is paid once complete with money confirmed, or with none due", () => {
    expect(paymentReport({ status: "complete", paymentStatus: "paid" }, false)).toEqual({
      kind: "paid",
    });
    expect(
      paymentReport({ status: "complete", paymentStatus: "no_payment_required" }, false),
    ).toEqual({ kind: "paid" });
  });

  it("stays paid when a failure is reported after the money came", () => {
    expect(paymentReport({ status: "complete", paymentStatus: "paid" }, true)).toEqual({
      kind: "paid",
    });
  });

  it("awaits a method that confirms later", () => {
    expect(paymentReport({ status: "complete", paymentStatus: "unpaid" }, false)).toEqual({
      kind: "awaiting",
    });
  });

  it("is open while the buyer has not finished", () => {
    expect(paymentReport({ status: "open", paymentStatus: "unpaid" }, false)).toEqual({
      kind: "open",
    });
  });

  it("closes the attempt as expired when the checkout lapsed", () => {
    expect(paymentReport({ status: "expired", paymentStatus: "unpaid" }, false)).toEqual({
      kind: "closed",
      attempt: "expired",
    });
  });

  it("closes the attempt as failed when a later confirmation failed, whatever the checkout", () => {
    for (const status of ["complete", "open", "expired"] as const) {
      expect(paymentReport({ status, paymentStatus: "unpaid" }, true)).toEqual({
        kind: "closed",
        attempt: "failed",
      });
    }
  });
});

describe("the order's current attempt", () => {
  it("is its latest, open or creating", () => {
    expect(currentAttempt({ number: 2, state: "open" }, 2)).toBe(true);
    expect(currentAttempt({ number: 1, state: "creating" }, 1)).toBe(true);
    expect(currentAttempt({ number: 2, state: "completed" }, 2)).toBe(true);
  });

  it("is not an earlier one, a superseded one or a failed one", () => {
    expect(currentAttempt({ number: 1, state: "open" }, 2)).toBe(false);
    expect(currentAttempt({ number: 2, state: "superseding" }, 2)).toBe(false);
    expect(currentAttempt({ number: 2, state: "failed" }, 2)).toBe(false);
  });

  it("is never a payment matched to no attempt", () => {
    expect(currentAttempt(null, 1)).toBe(false);
    expect(currentAttempt(null, null)).toBe(false);
  });
});

describe("a closed payment", () => {
  const expired = { status: "expired" } as const;
  const complete = { status: "complete" } as const;

  it("expires a held order when its current checkout lapsed", () => {
    expect(closedExpiresOrder("held", expired, false, true)).toBe(true);
  });

  it("expires a pending order when its current payment failed", () => {
    expect(closedExpiresOrder("pending", complete, true, true)).toBe(true);
  });

  it("leaves a pending order when a checkout only lapsed: its money may still come", () => {
    expect(closedExpiresOrder("pending", expired, false, true)).toBe(false);
  });

  it("leaves a held order when a payment failed while its checkout is still open", () => {
    expect(closedExpiresOrder("held", { status: "open" }, true, true)).toBe(false);
  });

  it("never touches the order for a superseded attempt", () => {
    expect(closedExpiresOrder("held", expired, false, false)).toBe(false);
    expect(closedExpiresOrder("pending", complete, true, false)).toBe(false);
  });

  it("never touches an order that is paid, expired or cancelled", () => {
    for (const state of ["paid", "expired", "cancelled"] as const) {
      expect(closedExpiresOrder(state, expired, false, true)).toBe(false);
      expect(closedExpiresOrder(state, expired, true, true)).toBe(false);
    }
  });
});

describe("money confirmed for the first time", () => {
  it("pays a held or pending order", () => {
    expect(confirmedEffect("held")).toEqual({ kind: "pay" });
    expect(confirmedEffect("pending")).toEqual({ kind: "pay" });
  });

  it("takes an expired order's stock again, and goes back as a late payment without room", () => {
    expect(confirmedEffect("expired")).toEqual({ kind: "retake", otherwise: "late_payment" });
  });

  it("goes back for an order paid another way, as a duplicate", () => {
    expect(confirmedEffect("paid")).toEqual({ kind: "refund", reason: "duplicate" });
  });

  it("goes back for a cancelled order", () => {
    expect(confirmedEffect("cancelled")).toEqual({ kind: "refund", reason: "cancelled" });
  });
});
