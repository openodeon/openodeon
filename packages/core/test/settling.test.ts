// Settling a payment, without a database: what the provider's report means, which attempt is the
// order's current one, and what confirmed money does to an order in each state.
import { describe, expect, it } from "vitest";
import { closedExpiresOrder, confirmedEffect, paymentReport } from "../src/tickets/settle-rules.ts";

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
});

describe("a closed payment", () => {
  const expired = { status: "expired" } as const;
  const complete = { status: "complete" } as const;

  it("expires a held order when its current checkout lapsed", () => {
    expect(closedExpiresOrder("held", expired, false, true)).toBe(true);
  });

  it("never touches the order for a superseded attempt", () => {
    expect(closedExpiresOrder("held", expired, false, false)).toBe(false);
    expect(closedExpiresOrder("pending", complete, true, false)).toBe(false);
  });
});

describe("money confirmed for the first time", () => {
  it("takes an expired order's stock again, and goes back as a late payment without room", () => {
    expect(confirmedEffect("expired")).toEqual({ kind: "retake", otherwise: "late_payment" });
  });

  it("goes back for an order paid another way, as a duplicate", () => {
    expect(confirmedEffect("paid")).toEqual({ kind: "refund", reason: "duplicate" });
  });
});
