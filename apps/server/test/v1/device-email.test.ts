/**
 * An app install's verified address (My tickets): a code mailed to the address, typed back, links it
 * to the install, which then shows every paid order of its event made with that address (a web
 * order, an app order, a staff order), with `manage` and `byEmail`, beside its link claims. Asking
 * is neutral and limited per install, address and prefix; a wrong, expired, used or other install's
 * code is the same 422, five wrong tries end a code and ten per address a day stop it; staff moving
 * an order to another address moves it; revoking links does not cut it off; erasing the address
 * unlinks the installs; an anonymized order leaves; another event of the organization shows
 * nothing; test orders never come by address; removing the address, or the install, removes what it
 * brought; a suspended organization answers 503; an install without mail answers 409.
 */
import { randomBytes } from "node:crypto";
import { deleteExpiredDeviceEmailCodes, solveFormChallenge } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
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
let otherFreeId: string;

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
  otherFreeId = await type(otherEditionId, { name: { en: "Other free" }, price: 0 });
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

  it("keeps link claims beside it, and a second install of the same address sees the same", async () => {
    const email = address();
    const mine = await staffOrder(email);
    const shared = await staffOrder(address("friend"));
    const token = (
      await owner.query("SELECT access_secret, token_version FROM orders WHERE id = $1", [
        shared.id,
      ])
    ).rows[0] as Body;
    const { accessToken } = await import("@openodeon/core");
    const d = await install();
    await ok(
      as(d, "POST", "/orders", {
        token: accessToken("order", {
          id: shared.id,
          accessSecret: token.access_secret,
          tokenVersion: token.token_version,
        }),
      }),
    );
    const linked = await link(d, email);
    expect(ids(linked)).toEqual([...mine.tickets, ...shared.tickets].sort());
    expect(
      (linked.tickets as Body[]).find((t) => t.id === shared.tickets[0])!.byEmail,
    ).toBeUndefined();
    const tablet = await install();
    expect(ids(await link(tablet, email))).toEqual(mine.tickets);
    // Removing the address removes what it brought; the link claim stays.
    expect((await as(d, "DELETE", "/email")).status).toBe(204);
    expect(ids(await ok(as(d, "GET", "/tickets")))).toEqual(shared.tickets);
    expect(await ok(as(d, "GET", "/email"))).toMatchObject({ email: null, name: null });
    expect((await as(d, "DELETE", "/email")).status).toBe(204);
    // The other install keeps its own link.
    expect(ids(await ok(as(tablet, "GET", "/tickets")))).toEqual(mine.tickets);
  });

  it("replaces the address with another verified one", async () => {
    const first = address();
    const second = address();
    const a = await staffOrder(first);
    const b = await staffOrder(second);
    const d = await install();
    expect(ids(await link(d, first))).toEqual(a.tickets);
    // Asking for another address changes nothing until its code is typed.
    const code = await codeFor(d, second);
    expect(ids(await ok(as(d, "GET", "/tickets")))).toEqual(a.tickets);
    expect(ids(await ok(as(d, "POST", "/email/verify", { email: second, code })))).toEqual(
      b.tickets,
    );
    expect((await ok(as(d, "GET", "/email"))).email).toBe(second);
  });

  it("never brings test orders, nor orders of another event", async () => {
    const email = address();
    await staffOrder(email, { test: true });
    const elsewhere = await buyerOrder(email, "web", { event: otherEventId, type: otherFreeId });
    const d = await install();
    expect((await link(d, email)).tickets).toEqual([]);
    // The other event's install sees its own event's order only.
    const other = await install(otherEventId);
    expect(ids(await link(other, email))).toEqual(elsewhere.tickets);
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

  it("has the daily cleanup delete the codes that expired untyped, and no other", async () => {
    const [expired, live] = [await install(), await install()];
    await codeFor(expired, address());
    await codeFor(live, address());
    await owner.query(
      "UPDATE device_email_codes SET expires_at = now() - interval '1 second' WHERE device_id = $1",
      [expired.id],
    );
    expect(
      await withOrg(s.db, s.orgId, (tx) => deleteExpiredDeviceEmailCodes(tx)),
    ).toBeGreaterThanOrEqual(1);
    const left = await owner.query(
      "SELECT device_id FROM device_email_codes WHERE device_id = ANY($1::uuid[])",
      [[expired.id, live.id]],
    );
    expect(left.rows.map((r) => r.device_id)).toEqual([live.id]);
  });

  it("ends a code at its fifth wrong try", async () => {
    const email = address();
    const d = await install();
    const code = await codeFor(d, email);
    const wrong = code === "999999" ? "999998" : "999999";
    for (let i = 0; i < 5; i++) {
      await fails(as(d, "POST", "/email/verify", { email, code: wrong }), 422);
    }
    expect((await fails(as(d, "POST", "/email/verify", { email, code }), 422)).code).toBe(
      "code_invalid",
    );
  });

  it("stops wrong tries at ten per address in a day, whatever the install", async () => {
    const email = address();
    for (const d of [await install(), await install()]) {
      const code = await codeFor(d, email);
      const wrong = code === "999999" ? "999998" : "999999";
      for (let i = 0; i < 5; i++) {
        await fails(as(d, "POST", "/email/verify", { email, code: wrong }), 422);
      }
    }
    const d = await install();
    const code = await codeFor(d, email);
    const r = await as(d, "POST", "/email/verify", { email, code });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("rate_limited");
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("limits codes per install, per address and per address prefix", async () => {
    // Per install: 5 an hour.
    const d = await install();
    for (let i = 0; i < 5; i++) await codeFor(d, address());
    const r = await as(d, "POST", "/email", { email: address() });
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
    // Per address: 5 an hour, from any install.
    const email = address();
    for (let i = 0; i < 5; i++) await codeFor(await install(), email);
    expect((await fails(as(await install(), "POST", "/email", { email }), 429)).code).toBe(
      "rate_limited",
    );
    // Per prefix: 20 an hour, from fresh installs and addresses.
    const ip = "192.0.2.10";
    for (let i = 0; i < 20; i++) {
      const before = sent.length;
      expect((await as(await install(), "POST", "/email", { email: address() }, ip)).status).toBe(
        202,
      );
      expect(sent.length).toBe(before + 1);
    }
    expect(
      (await fails(as(await install(), "POST", "/email", { email: address() }, "192.0.2.77"), 429))
        .code,
    ).toBe("rate_limited");
  });

  it("answers 409 mail_not_configured and available false on an install without mail", async () => {
    const d = await install();
    mailer.configured = false;
    try {
      expect((await ok(as(d, "GET", "/email"))).available).toBe(false);
      expect((await fails(as(d, "POST", "/email", { email: address() }), 409)).code).toBe(
        "mail_not_configured",
      );
    } finally {
      mailer.configured = true;
    }
  });
});

describe("what changes the orders an address brings", () => {
  it("follows staff moving an order to another address", async () => {
    const before = address();
    const after = address();
    const o = await staffOrder(before);
    const old = await install();
    const fresh = await install();
    expect(ids(await link(old, before))).toEqual(o.tickets);
    expect((await link(fresh, after)).tickets).toEqual([]);
    await ok(call("PATCH", `/v1/orders/${o.id}`, { email: after }));
    expect((await ok(as(old, "GET", "/tickets"))).tickets).toEqual([]);
    expect(ids(await ok(as(fresh, "GET", "/tickets")))).toEqual(o.tickets);
  });

  it("is not cut off by revoking the order's links, which cut off link claims", async () => {
    const email = address();
    const o = await staffOrder(email);
    const d = await install();
    const before = await link(d, email);
    await ok(call("PATCH", `/v1/orders/${o.id}`, { revokeLinks: true }));
    const after = await ok(as(d, "GET", "/tickets"));
    expect(ids(after)).toEqual(o.tickets);
    // The tokens it carries are the current ones.
    expect(after.tickets[0].viewToken).not.toBe(before.tickets[0].viewToken);
  });

  it("drops an anonymized order", async () => {
    const email = address();
    const kept = await staffOrder(email);
    const gone = await staffOrder(email);
    const d = await install();
    expect(ids(await link(d, email))).toEqual([...kept.tickets, ...gone.tickets].sort());
    await owner.query(
      "UPDATE orders SET email = NULL, name = NULL, anonymized_at = now() WHERE id = $1",
      [gone.id],
    );
    expect(ids(await ok(as(d, "GET", "/tickets")))).toEqual(kept.tickets);
  });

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

  it("goes with the install when it deletes its data", async () => {
    const email = address();
    const d = await install();
    await link(d, email);
    await codeFor(d, address());
    expect((await as(d, "DELETE", "")).status).toBe(204);
    for (const table of ["device_emails", "device_email_codes"]) {
      expect(
        (await owner.query(`SELECT 1 FROM ${table} WHERE device_id = $1`, [d.id])).rows,
      ).toEqual([]);
    }
  });

  it("answers 503 organization_suspended", async () => {
    const d = await install();
    await owner.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [s.orgId]);
    try {
      for (const [method, path, body] of [
        ["GET", "/email"],
        ["POST", "/email", { email: address() }],
        ["POST", "/email/verify", { email: address(), code: "123456" }],
        ["DELETE", "/email"],
      ] as const) {
        expect((await fails(as(d, method, path, body), 503)).code).toBe("organization_suspended");
      }
    } finally {
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [s.orgId]);
    }
  });
});
