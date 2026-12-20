/**
 * An app install's verified address (My tickets): a code mailed to the address, typed back, links
 * it to the install, which then shows every paid order of its event made with that address (a web
 * order, an app order, a staff order), with `manage` and `byEmail`, beside its link claims. Asking
 * answers the same whatever the address; a wrong, expired, used or other install's code is the
 * same 422; erasing the address unlinks the installs.
 */
import { randomBytes } from "node:crypto";
import { solveFormChallenge } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Mailer, MailMessage } from "../../src/mail.ts";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let otherEventId: string;
let editionId: string;
let otherEditionId: string;
let entryId: string;
let freeId: string;

/** Mail that would leave: kept here. `configured` turns off to play an install without SMTP. */
const sent: MailMessage[] = [];
const mailer: Mailer & { configured: boolean } = {
  configured: true,
  sendSignInCode: async ({ email, otp, type }) => {
    s.logs.push({ event: "auth.otp", email, otp, type });
  },
  send: async (m) => {
    sent.push(m);
  },
};

const call = async (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  cookie: string | undefined = s.cookie,
): Promise<{ status: number; body: Body; headers: Headers }> => {
  const res = await s.request(path, {
    method,
    ...(cookie ? { cookie } : {}),
    headers,
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Body) : {}, headers: res.headers };
};
const ok = async (p: Promise<{ status: number; body: Body }>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};
const fails = async (p: Promise<{ status: number; body: Body }>, status: number) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.error as Body;
};

let ipSeq = 0;
const nextIp = () => `203.0.${++ipSeq % 250}.${(ipSeq % 200) + 1}`;
const key = () => randomBytes(18).toString("base64url");
let mailSeq = 0;
const address = (name = "buyer") => `${name}.${++mailSeq}@example.test`;

interface Install {
  id: string;
  secret: string;
}

async function install(event = eventId): Promise<Install> {
  const ch = await ok(
    call("GET", `/v1/devices/challenge?event=${event}`, undefined, {}, undefined),
  );
  const pow = await solveFormChallenge(ch.challenge, ch.bits);
  const d = await ok(
    call(
      "POST",
      `/v1/devices?event=${event}`,
      { pow, platform: "ios", appVersion: "1.0.0", locale: "en" },
      { "x-forwarded-for": nextIp() },
      undefined,
    ),
    201,
  );
  return { id: d.id, secret: d.secret };
}

const as = (d: Install, method: string, path: string, body?: unknown, ip = nextIp()) =>
  call(
    method,
    `/v1/devices/${d.id}${path}`,
    body,
    { authorization: `Bearer ${d.secret}`, "x-forwarded-for": ip },
    undefined,
  );

/** Asks a code for `email` and answers the one mailed. */
async function codeFor(d: Install, email: string, extra: Body = {}): Promise<string> {
  const before = sent.length;
  const r = await as(d, "POST", "/email", { email, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  expect(r.body).toEqual({});
  expect(sent.length).toBe(before + 1);
  const mail = sent.at(-1)!;
  expect(mail.to).toEqual([email.trim().toLowerCase()]);
  return /^(\d{6})$/m.exec(mail.text)![1]!;
}

/** Verifies `email` on the install: answers its tickets. */
async function link(d: Install, email: string): Promise<Body> {
  const code = await codeFor(d, email);
  return ok(as(d, "POST", "/email/verify", { email, code }));
}

/** A staff order, paid unless said otherwise. */
async function staffOrder(
  email: string,
  o: { edition?: string; type?: string; paid?: boolean; test?: boolean; name?: string } = {},
): Promise<{ id: string; tickets: string[] }> {
  const d = await ok(
    call("POST", "/v1/orders", {
      editionId: o.edition ?? editionId,
      requestKey: key(),
      email,
      name: o.name ?? "Ana Buyer",
      sendMail: false,
      ...(o.paid === false ? { paid: false } : {}),
      ...(o.test ? { test: true } : {}),
      lines: [{ ticketTypeId: o.type ?? entryId, quantity: 1 }],
    }),
    201,
  );
  return ticketsOf(d.order.id as string);
}

async function ticketsOf(orderId: string) {
  const rows = (
    await owner.query("SELECT id FROM tickets WHERE order_id = $1 ORDER BY position", [orderId])
  ).rows as { id: string }[];
  return { id: orderId, tickets: rows.map((r) => r.id) };
}

/** A free order through the buyer's endpoints, as the website's or an app's checkout makes it. */
async function buyerOrder(
  email: string,
  source: "web" | "app",
  o: { event?: string; type?: string } = {},
): Promise<{ id: string; tickets: string[] }> {
  const event = o.event ?? eventId;
  const ch = await ok(
    call("GET", `/v1/events/${event}/orders/challenge`, undefined, {}, undefined),
  );
  const pow = await solveFormChallenge(ch.challenge, ch.bits);
  let held: Body;
  for (;;) {
    const r = await call(
      "POST",
      `/v1/events/${event}/orders`,
      { basketId: key(), lines: [{ ticketTypeId: o.type ?? freeId, quantity: 1 }], pow, source },
      { "x-forwarded-for": nextIp() },
      undefined,
    );
    if (r.status === 429 && r.body.error?.code === "sales_busy") continue;
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    held = r.body;
    break;
  }
  await ok(
    call(
      "POST",
      `/v1/events/${event}/orders/${held.token}/pay`,
      { email: `  ${email.toUpperCase()} `, name: "Web Buyer", acceptTerms: true },
      {},
      undefined,
    ),
  );
  return ticketsOf(held.id as string);
}

const ids = (b: Body) => (b.tickets as Body[]).map((t) => t.id as string).sort();

beforeAll(async () => {
  s = await sliceServer("device-email-org", undefined, {
    config: {
      authSecret: "device-email-secret-device-email-secret-0123456",
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
      push: { powBits: 8 },
    },
    paymentProviders: { stripe: fakeStripe() },
    signInLimits: false,
    mailer,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  const newEvent = async (slug: string) =>
    (
      await ok(
        call("POST", "/v1/events", {
          name: { en: `Fest ${slug}` },
          slug,
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
        }),
        201,
      )
    ).id as string;
  eventId = await newEvent("email-fest");
  otherEventId = await newEvent("email-other");
  const edition = async (event: string) =>
    (
      await ok(
        call("POST", `/v1/editions?event=${event}`, {
          name: { en: "2099" },
          timeZone: "UTC",
          startsOn: "2099-07-08",
          endsOn: "2099-07-14",
        }),
        201,
      )
    ).id as string;
  editionId = await edition(eventId);
  otherEditionId = await edition(otherEventId);
  const live = await ok(
    call("POST", "/v1/payment-accounts", {
      name: "Stripe",
      mode: "live",
      provider: "stripe",
      legalName: "Fest SL",
      streetAddress: "Calle 1, Madrid",
    }),
    201,
  );
  await ok(
    call("PUT", `/v1/payment-accounts/${live.id}/credentials`, {
      restrictedKey: "rk_live_abcd1234",
      webhookSecret: "whsec_live",
    }),
  );
  const test = await ok(
    call("POST", "/v1/payment-accounts", {
      name: "Stripe test",
      mode: "test",
      provider: "stripe",
      legalName: "Fest SL",
      streetAddress: "Calle 1, Madrid",
    }),
    201,
  );
  await ok(
    call("PUT", `/v1/payment-accounts/${test.id}/credentials`, {
      restrictedKey: "rk_test_abcd1234",
      webhookSecret: "whsec_test",
    }),
  );
  const type = async (edition: string, body: Body) =>
    (
      await ok(
        call("POST", "/v1/ticket-types", {
          editionId: edition,
          kind: "admission",
          status: "published",
          scope: "edition",
          ...body,
        }),
        201,
      )
    ).id as string;
  entryId = await type(editionId, { name: { en: "Entry" }, price: 1000 });
  freeId = await type(editionId, { name: { en: "Free entry" }, price: 0 });
  await type(otherEditionId, { name: { en: "Other free" }, price: 0 });
  for (const edition of [editionId, otherEditionId]) {
    await ok(
      call("POST", "/v1/ticket-settings", {
        editionId: edition,
        currency: "EUR",
        liveAccountId: live.id,
        ...(edition === editionId ? { testAccountId: test.id } : {}),
        salesOpen: true,
      }),
      201,
    );
  }
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("verifying an address", () => {
  it("brings the paid web, app and staff orders of the address, managed, beside link claims", async () => {
    const email = address();
    const web = await buyerOrder(email, "web");
    const app = await buyerOrder(email, "app");
    const staff = await staffOrder(email, { name: "Ana Latest" });
    const unpaid = await staffOrder(email, { paid: false });
    await staffOrder(address("someone-else"));
    const d = await install();
    expect(await ok(as(d, "GET", "/email"))).toEqual({
      available: true,
      email: null,
      verifiedAt: null,
      name: null,
    });
    // The mail: the code in the subject, its text and simple HTML, in the install's language.
    const code = await codeFor(d, `  ${email.toUpperCase()} `);
    const mail = sent.at(-1)!;
    expect(mail.subject).toBe(`${code} is your code for Fest email-fest`);
    expect(mail.html).toContain(code);
    expect(mail.text).not.toMatch(/https?:/);
    const r = await call(
      "POST",
      `/v1/devices/${d.id}/email/verify`,
      { email, code },
      { authorization: `Bearer ${d.secret}` },
      undefined,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(ids(r.body)).toEqual([...web.tickets, ...app.tickets, ...staff.tickets].sort());
    for (const t of r.body.tickets as Body[]) {
      expect(t).toMatchObject({ capability: "manage", byEmail: true, state: "valid" });
      expect(t.secret).toBeTruthy();
    }
    expect(ids(r.body)).not.toContain(unpaid.tickets[0]);
    // Every read shows them; a later order of the address comes by itself, an unpaid one once paid.
    const later = await buyerOrder(email, "web");
    await ok(call("POST", `/v1/orders/${unpaid.id}/mark-paid`, {}));
    const paidNow = await ticketsOf(unpaid.id);
    const all = await ok(as(d, "GET", "/tickets"));
    expect(ids(all)).toEqual(
      [
        ...web.tickets,
        ...app.tickets,
        ...staff.tickets,
        ...later.tickets,
        ...paidNow.tickets,
      ].sort(),
    );
    const status = await ok(as(d, "GET", "/email"));
    expect(status).toMatchObject({ available: true, email, name: "Web Buyer" });
    expect(Date.parse(status.verifiedAt)).not.toBeNaN();
    // Such an order is not removed alone: removing the address does.
    expect((await fails(as(d, "DELETE", `/orders/${web.id}`), 409)).code).toBe("order_from_email");
    expect((await fails(as(d, "DELETE", `/tickets/${web.tickets[0]}`), 409)).code).toBe(
      "order_from_email",
    );
  });
});

describe("refusals", () => {
  it("answers the same for an address with orders and one without", async () => {
    const d = await install();
    const withOrders = address();
    await staffOrder(withOrders);
    const a = await as(d, "POST", "/email", { email: withOrders });
    const b = await as(d, "POST", "/email", { email: address("nobody") });
    expect([a.status, a.body]).toEqual([202, {}]);
    expect([b.status, b.body]).toEqual([202, {}]);
    expect((await fails(as(d, "POST", "/email", { email: "not an address" }), 400)).field).toBe(
      "email",
    );
  });

  it("refuses a wrong, expired, used or other install's code alike, and counts wrong tries", async () => {
    const email = address();
    await staffOrder(email);
    const d = await install();
    const other = await install();
    const wrong = (code: string) => (code === "000000" ? "000001" : "000000");
    const refused = async (i: Install, body: Body) =>
      expect((await fails(as(i, "POST", "/email/verify", body), 422)).code).toBe("code_invalid");
    // Never asked.
    await refused(d, { email, code: "123456" });
    // Another install's code.
    const code = await codeFor(d, email);
    await refused(other, { email, code });
    // Asked for another address.
    await refused(d, { email: address("other"), code });
    // Two wrong tries, three with the other address's: the right one still works.
    await refused(d, { email, code: wrong(code) });
    await refused(d, { email, code: wrong(code) });
    expect((await ok(as(d, "POST", "/email/verify", { email, code }))).tickets).toHaveLength(1);
    // Used.
    await refused(d, { email, code });
    // Expired.
    const late = await codeFor(d, email);
    await owner.query(
      "UPDATE device_email_codes SET expires_at = now() - interval '1 second' WHERE device_id = $1",
      [d.id],
    );
    await refused(d, { email, code: late });
    expect(
      (await owner.query("SELECT 1 FROM device_email_codes WHERE device_id = $1", [d.id])).rows,
    ).toEqual([]);
    // Not six digits.
    expect((await fails(as(d, "POST", "/email/verify", { email, code: "12345" }), 400)).code).toBe(
      "invalid_body",
    );
    // Stored as an HMAC, never the code.
    const again = await codeFor(d, email);
    const row = (
      await owner.query("SELECT code_hash, email FROM device_email_codes WHERE device_id = $1", [
        d.id,
      ])
    ).rows[0] as Body;
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.code_hash).not.toContain(again);
    expect(row.email).toBe(email);
  });
});

describe("what changes the orders an address brings", () => {
  it("unlinks every install and forgets codes when staff erase the address", async () => {
    const email = address();
    const o = await staffOrder(email);
    const d = await install();
    expect(ids(await link(d, email))).toEqual(o.tickets);
    const waiting = await install();
    await codeFor(waiting, email);
    const keep = address();
    const other = await install();
    await link(other, keep);
    expect(
      (await ok(call("POST", "/v1/orders/erase", { email: email.toUpperCase() }))).orders,
    ).toBe(1);
    expect(await ok(as(d, "GET", "/email"))).toMatchObject({ email: null });
    expect((await ok(as(d, "GET", "/tickets"))).tickets).toEqual([]);
    const rows = (
      await owner.query(
        "SELECT device_id FROM device_email_codes WHERE email = $1 UNION ALL SELECT device_id FROM device_emails WHERE email = $1",
        [email],
      )
    ).rows;
    expect(rows).toEqual([]);
    expect((await ok(as(other, "GET", "/email"))).email).toBe(keep);
  });
});
