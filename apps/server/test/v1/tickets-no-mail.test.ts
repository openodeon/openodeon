/**
 * Ticketing on an install that sends no mail (mail to the log): `GET /v1/me` says so, sales do not
 * open, and what would mail buyers (resending the confirmation, a new address with `resend`,
 * mailing a session's buyers) answers 409 `mail_not_configured` instead of enqueuing mail that is
 * never sent. Orders staff make without mail still work.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

let s: SliceServer;
let editionId: string;
let eventId: string;
let sessionId: string;
let settingsId: string;
let passId: string;

const call = async (method: string, path: string, body?: unknown) => {
  const res = await s.request(path, {
    method,
    cookie: s.cookie,
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Body };
};
const ok = async (p: ReturnType<typeof call>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};
const fails = async (p: ReturnType<typeof call>, status: number) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.error as Body;
};

beforeAll(async () => {
  s = await sliceServer("no-mail-org", undefined, {
    paymentProviders: { stripe: fakeStripe() },
    signInLimits: false,
  });
  eventId = (
    await ok(
      call("POST", "/v1/events", {
        name: { en: "No mail" },
        slug: "no-mail-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      }),
      201,
    )
  ).id;
  editionId = (
    await ok(
      call("POST", `/v1/editions?event=${eventId}`, {
        name: { en: "2099" },
        timeZone: "Europe/Madrid",
        startsOn: "2099-07-08",
        endsOn: "2099-07-09",
      }),
      201,
    )
  ).id;
  sessionId = (
    await ok(
      call("POST", "/v1/sessions", {
        editionId,
        label: { en: "Film" },
        startsAt: "2099-07-08T20:00:00Z",
        status: "published",
      }),
      201,
    )
  ).id;
  const account = await ok(
    call("POST", "/v1/payment-accounts", {
      name: "Live",
      mode: "live",
      provider: "stripe",
      legalName: "Fest SL",
      streetAddress: "Calle 1, Madrid",
    }),
    201,
  );
  await ok(
    call("PUT", `/v1/payment-accounts/${account.id}/credentials`, {
      restrictedKey: "rk_live_abcd1234",
      webhookSecret: "whsec_no_mail",
    }),
  );
  passId = (
    await ok(
      call("POST", "/v1/ticket-types", {
        editionId,
        kind: "admission",
        scope: "edition",
        status: "published",
        price: 0,
        name: { en: "Pass" },
      }),
      201,
    )
  ).id;
  settingsId = (
    await ok(
      call("POST", "/v1/ticket-settings", {
        editionId,
        currency: "EUR",
        liveAccountId: account.id,
      }),
      201,
    )
  ).id;
});

afterAll(async () => {
  await s?.close();
});

describe("an install that sends no mail", () => {
  it("says so to the admin and does not open sales", async () => {
    expect((await ok(call("GET", "/v1/me"))).instance.mail).toBe(false);
    expect(
      await fails(call("PATCH", `/v1/ticket-settings/${settingsId}`, { salesOpen: true }), 409),
    ).toMatchObject({ code: "mail_not_configured" });
    // Sales closed: the edition has no list of its own yet.
    const lists = await ok(call("GET", `/v1/checkin-lists?event=${eventId}&admits=edition`));
    expect(lists.items).toEqual([]);
  });

  it("refuses to resend or mail buyers, and still lets staff make an order", async () => {
    const d = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: "nomailorder0001-abcdefgh",
        lines: [{ ticketTypeId: passId, quantity: 1 }],
        email: "buyer@example.test",
        name: "Bea Buyer",
        sendMail: false,
      }),
      201,
    );
    expect(d.order.state).toBe("paid");
    expect(await fails(call("POST", `/v1/orders/${d.order.id}/resend`), 409)).toMatchObject({
      code: "mail_not_configured",
    });
    expect(
      await fails(
        call("PATCH", `/v1/orders/${d.order.id}`, { email: "new@example.test", resend: true }),
        409,
      ),
    ).toMatchObject({ code: "mail_not_configured" });
    // Changing the address alone still works.
    await ok(call("PATCH", `/v1/orders/${d.order.id}`, { email: "new@example.test" }));
    expect(
      await fails(
        call("POST", `/v1/sessions/${sessionId}/mail-holders`, { subject: "x", body: "y" }),
        409,
      ),
    ).toMatchObject({ code: "mail_not_configured" });
    expect(await ok(call("GET", `/v1/sessions/${sessionId}/mail-holders`))).toEqual({
      recipients: 0,
    });
  });
});
