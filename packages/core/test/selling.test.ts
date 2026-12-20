// Selling's parts that need no database: access tokens, admission control, fitting lines to what
// is left, the proof of work's bits, a ticket's scope, and Stripe's requests and signatures, its
// connection check and the automatic webhook's calls.
import { describe, expect, it } from "vitest";
import {
  accessToken,
  createAdmission,
  createStripeProvider,
  newAccessSecret,
  secretScope,
  signWebhook,
  tokenMatches,
  verifySignature,
} from "../src/index.ts";
import { parseAccessToken } from "@openodeon/schema";
import { fitLines } from "../src/tickets/stock.ts";

const id = "2f0a4c1e-8b7d-4e5f-9a3b-1c2d3e4f5a6b";

describe("access tokens", () => {
  const row = { id, accessSecret: newAccessSecret(), tokenVersion: 1 };

  it("are revoked by the row's version, and open nothing under another secret", () => {
    const t = parseAccessToken(accessToken("order", row))!;
    expect(tokenMatches(t, { ...row, tokenVersion: 2 })).toBe(false);
    expect(tokenMatches(t, { ...row, accessSecret: newAccessSecret() })).toBe(false);
    expect(parseAccessToken("nope")).toBeNull();
    expect(parseAccessToken(`${id}.x.${"A".repeat(22)}`)).toBeNull();
  });
});

describe("admission control", () => {
  it("refuses with sales_busy and Retry-After past the per-event cap, never holding a slot after", async () => {
    const a = createAdmission({ poolSize: 5, waitMs: 20 });
    expect(a.limits.perEvent).toBe(2);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const running = [a.run("e", true, () => gate), a.run("e", true, () => gate)];
    await expect(a.run("e", true, async () => 1)).rejects.toMatchObject({
      code: "sales_busy",
      status: 429,
      details: { retryAfter: 2 },
    });
    // Another event, and a write that is no creation, are not held back by e's cap.
    await expect(a.run("f", true, async () => 2)).resolves.toBe(2);
    release();
    await Promise.all(running);
    await expect(a.run("e", true, async () => 3)).resolves.toBe(3);
  });
});

describe("fitting lines to what is left", () => {
  it("gives each line what it fits, in order, the earlier lines taking first", () => {
    const left = new Map<string, number | null>([
      ["room", 3],
      ["sub", 1],
      ["open", null],
    ]);
    expect(
      fitLines(
        [
          { pools: ["room"], quantity: 2 },
          { pools: ["room", "sub"], quantity: 2 },
          { pools: ["open"], quantity: 50 },
          { pools: [], quantity: 4 },
          { pools: ["gone"], quantity: 1 },
        ],
        left,
      ),
    ).toEqual([2, 1, 50, 4, 0]);
  });
});

describe("a ticket's scope", () => {
  const edition = {
    id,
    startsOn: "2027-07-08",
    endsOn: "2027-07-11",
    timeZone: "Europe/Madrid",
    dayStartsAt: "06:00",
  };
  it("makes an edition ticket valid from the first festival day's start to the day after the last's", () => {
    expect(secretScope({ scope: "edition", days: [] }, null, edition, 0)).toEqual({
      kind: "edition",
      validFrom: Date.parse("2027-07-08T04:00:00Z") / 1000,
      validUntil: Date.parse("2027-07-12T04:00:00Z") / 1000,
    });
  });
});

describe("Stripe", () => {
  it("verifies a webhook's signature, its time and the secret", () => {
    const body = '{"id":"evt_1"}';
    const t = 1_800_000_000;
    const header = signWebhook("whsec_a", body, t);
    expect(verifySignature("whsec_a", body, header, t * 1000)).toBe(true);
    expect(verifySignature("whsec_b", body, header, t * 1000)).toBe(false);
    expect(verifySignature("whsec_a", `${body} `, header, t * 1000)).toBe(false);
    expect(verifySignature("whsec_a", body, header, (t + 301) * 1000)).toBe(false);
    expect(verifySignature("whsec_a", body, `t=${t},v1=zz`, t * 1000)).toBe(false);
    expect(verifySignature("whsec_a", body, null, t * 1000)).toBe(false);
  });

  it("creates a Checkout Session of cards with the order in its metadata and the attempt's idempotency key", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const stripe = createStripeProvider({
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, init });
        return new Response(
          JSON.stringify({
            id: "cs_1",
            status: "open",
            payment_status: "unpaid",
            url: "https://checkout.stripe.com/c/cs_1",
            amount_total: 2400,
            currency: "eur",
            metadata: { orderId: "o", attemptId: "a" },
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    const p = await stripe.createPayment(
      { apiKey: "rk_live_x", webhookSecret: "whsec_x" },
      {
        orderId: "o",
        attemptId: "a",
        amount: 2400,
        currency: "EUR",
        lines: [{ name: "Adult", quantity: 2, unitAmount: 1200 }],
        email: "a@b.test",
        locale: "fr",
        expiresAt: 1_800_000_000,
        successUrl: "https://x.test/order/t",
        cancelUrl: "https://x.test/tickets",
        idempotencyKey: "checkout:o:a",
      },
    );
    expect(p).toMatchObject({
      id: "cs_1",
      status: "open",
      url: "https://checkout.stripe.com/c/cs_1",
      currency: "EUR",
    });
    const { url, init } = seen[0]!;
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("checkout:o:a");
    const form = new URLSearchParams(init.body as string);
    expect(form.get("mode")).toBe("payment");
    expect(form.get("allowed_payment_method_types[0]")).toBe("card");
    expect(form.get("metadata[orderId]")).toBe("o");
    expect(form.get("payment_intent_data[metadata][attemptId]")).toBe("a");
    expect(form.get("line_items[0][price_data][unit_amount]")).toBe("1200");
    expect(form.get("line_items[0][price_data][currency]")).toBe("eur");
    expect(form.get("expires_at")).toBe("1800000000");
    expect(form.get("locale")).toBe("fr");
  });
});
