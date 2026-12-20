/**
 * The ticket catalog through /v1: short ids, what its resources name, opening sales, payment
 * accounts with their sealed credentials and their webhook (on a fake provider), and the ticketing
 * permissions.
 */
import { createHash, randomBytes } from "node:crypto";
import type { PaymentConnection, PaymentProviderClient } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeStripe } from "./fake-stripe.ts";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let editionId: string;
let placeId: string;
let accountId: string;
const sessions: string[] = [];
let opToken: string;

/** What the fake provider was asked, and what it answers. */
const verified: {
  key: string;
  mode: string;
  url: string;
  webhook: string | null;
  endpointId?: string;
}[] = [];
const connection: PaymentConnection = {
  ok: true,
  problems: [],
  notes: [],
  livemode: true,
  webhook: {
    url: "",
    found: true,
    kind: "webhook_endpoint",
    id: "we_1",
    enabled: true,
    missingEvents: [],
  },
  permissions: { missing: [], unchecked: [], webhookWrite: true },
};
const fake = fakeStripe();
const stripe: PaymentProviderClient = {
  ...fake,
  async verifyConnection(credentials, expect) {
    verified.push({
      key: credentials.apiKey,
      mode: expect.mode,
      url: expect.webhookUrl,
      webhook: expect.webhook,
      ...(expect.endpointId ? { endpointId: expect.endpointId } : {}),
    });
    return { ...connection, webhook: { ...connection.webhook, url: expect.webhookUrl } };
  },
};

const call = async (
  method: string,
  path: string,
  body?: unknown,
  cookie: string = s.cookie,
): Promise<{ status: number; body: Body }> => {
  const res = await s.request(path, {
    method,
    cookie,
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as Body };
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
const sessionSeq = async (id: string) =>
  (await owner.query("SELECT seq::text AS seq FROM sessions WHERE id = $1", [id])).rows[0]!.seq;

async function feed(name: string) {
  await feedSettled(s.pool);
  const res = await s.request(`/v1/feeds/${name}?edition=${editionId}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return json<{ upserts: Body[]; tombstones: { id: string }[] }>(res);
}

beforeAll(async () => {
  s = await sliceServer("tickets-org", undefined, {
    config: { mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" } },
    paymentProviders: { stripe },
    // Its own auth, whose sign-in codes go to the log whatever the install's mail.
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  opToken = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(opToken).digest("hex"),
  ]);
  const event = await ok(
    call("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    }),
    201,
  );
  eventId = event.id;
  const edition = await ok(
    call("POST", `/v1/editions?event=${eventId}`, {
      name: { en: "2027" },
      timeZone: "Europe/Madrid",
      startsOn: "2027-07-08",
      endsOn: "2027-07-11",
    }),
    201,
  );
  editionId = edition.id;
  const place = await ok(
    call("POST", `/v1/places?event=${eventId}`, {
      kind: "room",
      name: { en: "Screen 1" },
      capacity: 200,
    }),
    201,
  );
  placeId = place.id;
  for (let i = 0; i < 3; i++) {
    const session = await ok(
      call("POST", "/v1/sessions", {
        editionId,
        label: { en: `Film ${i + 1}` },
        startsAt: `2099-07-${String(8 + i).padStart(2, "0")}T20:00:00Z`,
        endsAt: `2099-07-${String(8 + i).padStart(2, "0")}T22:00:00Z`,
        ...(i < 2 ? { placeId } : {}),
        priceMin: 5,
        currency: "EUR",
        status: "published",
      }),
      201,
    );
    sessions.push(session.id);
  }
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

let adultId: string;
let studentId: string;
let passId: string;
let hiddenId: string;
let listId: string;
let salesId: string;

describe("the catalog", () => {
  it("numbers sessions and ticket types per edition, and keeps the numbers out of feeds", async () => {
    const got = await Promise.all(sessions.map((id) => ok(call("GET", `/v1/sessions/${id}`))));
    expect(got.map((x) => x.shortId)).toEqual([1, 2, 3]);
    const create = (body: Body) =>
      ok(call("POST", "/v1/ticket-types", { editionId, kind: "admission", ...body }), 201);
    const adult = await create({ name: { en: "Adult" }, scope: "session", price: 1200 });
    const student = await create({ name: { en: "Student" }, scope: "session", price: 800 });
    const pass = await create({
      name: { en: "Pass" },
      scope: "edition",
      price: 9000,
      checkInText: { en: "Wristband" },
      status: "published",
    });
    const hidden = await create({
      name: { en: "Press" },
      scope: "session",
      price: 0,
      hidden: true,
      status: "published",
    });
    [adultId, studentId, passId, hiddenId] = [adult.id, student.id, pass.id, hidden.id];
    expect([adult, student, pass, hidden].map((t) => t.shortId)).toEqual([1, 2, 3, 4]);
    // A client never sets a number: an update leaves it out.
    const patched = await ok(call("PATCH", `/v1/ticket-types/${adultId}`, { shortId: 9 }));
    expect(patched.shortId).toBe(1);
    await ok(call("POST", `/v1/ticket-types/${adultId}/publish`));
    await ok(call("POST", `/v1/ticket-types/${studentId}/publish`));

    const items = (await feed("ticket-types")).upserts;
    expect(items.map((t) => t.id).sort()).toEqual([adultId, studentId, passId].sort());
    for (const t of items) {
      expect(t).not.toHaveProperty("shortId");
      expect(t).not.toHaveProperty("checkInText");
      expect(t).not.toHaveProperty("hidden");
    }
    for (const sess of (await feed("sessions")).upserts) expect(sess).not.toHaveProperty("shortId");
  });

  it("checks what a price list, a session's sales and a pool name", async () => {
    const bad = await fails(
      call("POST", "/v1/price-lists", {
        editionId,
        name: "Standard",
        prices: [{ ticketTypeId: passId, price: 100 }],
      }),
      422,
    );
    expect(bad).toEqual({ code: "reference_not_found", field: "prices" });
    const list = await ok(
      call("POST", "/v1/price-lists", {
        editionId,
        name: "Standard",
        prices: [
          { ticketTypeId: adultId, price: 1400 },
          { ticketTypeId: studentId, price: 900 },
          { ticketTypeId: hiddenId, price: 0 },
        ],
      }),
      201,
    );
    listId = list.id;
    // The place's capacity, when none is given; the session's own pool, made with it.
    const sales = await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId: sessions[0],
        priceListId: listId,
      }),
      201,
    );
    salesId = sales.id;
    expect(sales).toMatchObject({ capacity: 200, priceListId: listId });
    const pool = await ok(call("GET", `/v1/allocations/${sales.allocationId}`));
    expect(pool).toMatchObject({ sessionId: sessions[0], size: 200, allTypes: true });
    expect(pool).not.toHaveProperty("taken");
    const twice = await fails(
      call("POST", "/v1/session-tickets", { editionId, sessionId: sessions[0] }),
      409,
    );
    expect(twice.code).toBe("session_tickets_exist");
    // The session's own pool is not deleted while its sales are live; nor a price list in use.
    expect((await fails(call("DELETE", `/v1/allocations/${sales.allocationId}`), 409)).code).toBe(
      "in_use",
    );
    expect((await fails(call("DELETE", `/v1/price-lists/${listId}`), 409)).code).toBe("in_use");
    // A pool of the edition lists its types; a client never makes one of every type.
    const edition = await ok(
      call("POST", "/v1/allocations", {
        editionId,
        name: "Passes",
        size: 500,
        ticketTypeIds: [passId],
      }),
      201,
    );
    expect(edition).not.toHaveProperty("allTypes");
    const capacity = await ok(call("PATCH", `/v1/session-tickets/${salesId}`, { capacity: 150 }));
    expect(capacity.capacity).toBe(150);
    expect((await ok(call("GET", `/v1/allocations/${sales.allocationId}`))).size).toBe(150);
  });
});

describe("sessions that sell natively", () => {
  it("open sales only with a connected live account and an install that sends mail", async () => {
    const live = await ok(
      call("POST", "/v1/payment-accounts", {
        name: "Main",
        mode: "live",
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle Mayor 1, Madrid",
        taxId: "B12345678",
      }),
      201,
    );
    accountId = live.id;
    expect(live.connected).toBe(false);
    const test = await ok(
      call("POST", "/v1/payment-accounts", {
        name: "Sandbox",
        mode: "test",
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle Mayor 1, Madrid",
      }),
      201,
    );
    const wrongMode = await fails(
      call("POST", "/v1/ticket-settings", { editionId, currency: "EUR", liveAccountId: test.id }),
      422,
    );
    expect(wrongMode).toMatchObject({ code: "payment_account_mode", field: "liveAccountId" });
    const settings = await ok(
      call("POST", "/v1/ticket-settings", {
        editionId,
        currency: "EUR",
        liveAccountId: accountId,
        testAccountId: test.id,
      }),
      201,
    );
    const notConnected = await fails(
      call("PATCH", `/v1/ticket-settings/${settings.id}`, { salesOpen: true }),
      409,
    );
    expect(notConnected.code).toBe("payment_account_not_connected");
    await ok(
      call("PUT", `/v1/payment-accounts/${accountId}/credentials`, {
        restrictedKey: "rk_live_abcdefghijkl1234",
        webhookSecret: "whsec_secret",
      }),
    );
    // Stored fields until sales open.
    const before = (await feed("sessions")).upserts.find((x) => x.id === sessions[0])!;
    expect(before).toMatchObject({ priceMin: 5, currency: "EUR" });
    const seq = await sessionSeq(sessions[0]!);
    await ok(call("PATCH", `/v1/ticket-settings/${settings.id}`, { salesOpen: true }));
    expect(await sessionSeq(sessions[0]!)).not.toBe(seq);
  });
});

describe("payment accounts", () => {
  it("seal credentials of the account's mode and never give them back", async () => {
    const put = (body: Body) => call("PUT", `/v1/payment-accounts/${accountId}/credentials`, body);
    expect(
      await fails(put({ restrictedKey: "sk_live_abc", webhookSecret: "whsec_x" }), 422),
    ).toMatchObject({ code: "restricted_key_required", field: "restrictedKey" });
    expect(
      await fails(put({ restrictedKey: "rk_test_abc", webhookSecret: "whsec_x" }), 422),
    ).toMatchObject({ code: "key_mode_mismatch", field: "restrictedKey" });
    expect(
      await fails(put({ restrictedKey: "rk_live_abc", webhookSecret: "secret" }), 422),
    ).toMatchObject({ code: "invalid_webhook_secret" });
    const view = await ok(put({ restrictedKey: "rk_live_zzzzzzzz9876", webhookSecret: "whsec_y" }));
    expect(view).toMatchObject({
      connected: true,
      keyLast4: "9876",
      webhookUrl: `http://localhost:3000/v1/webhooks/stripe/${accountId}`,
    });
    expect(view.webhookEvents).toContain("charge.dispute.created");
    const text = JSON.stringify(
      await ok(call("GET", `/v1/payment-accounts/${accountId}/credentials`)),
    );
    expect(text).not.toContain("rk_live_zzzz");
    expect(text).not.toContain("whsec_y");
    const stored = (await owner.query("SELECT sealed FROM payment_account_credentials")).rows;
    for (const r of stored) expect(r.sealed).not.toContain("whsec");
    expect((await ok(call("GET", `/v1/payment-accounts/${accountId}`))).connected).toBe(true);
  });

  describe("set up in two parts", () => {
    let other: string;
    const address = (id: string) => `http://localhost:3000/v1/webhooks/stripe/${id}`;
    const newAccount = async (name: string) =>
      (
        await ok(
          call("POST", "/v1/payment-accounts", {
            name,
            mode: "live",
            provider: "stripe",
            legalName: "Fest SL",
            streetAddress: "Calle Mayor 1, Madrid",
          }),
          201,
        )
      ).id as string;
    const put = (id: string, body: Body) =>
      call("PUT", `/v1/payment-accounts/${id}/credentials`, body);
    const setup = (id: string) => call("POST", `/v1/payment-accounts/${id}/webhook`);
    const ofAddress = (id: string) =>
      [...fake.endpoints.values()].filter((e) => e.url === address(id));
    const settingsId = async () =>
      (await ok(call("GET", `/v1/ticket-settings?edition=${editionId}`))).items[0].id as string;
    const deliver = (id: string, secret: string) => {
      const d = fake.deliver(secret, "checkout.session.expired", { id: "cs_nobody", metadata: {} });
      return s.request(`/v1/webhooks/stripe/${id}`, {
        method: "POST",
        body: d.body,
        headers: Object.fromEntries(d.headers),
      });
    };

    it("take the key alone, which connects nothing until the webhook is set", async () => {
      other = await newAccount("Second");
      expect((await fails(put(other, { webhookSecret: "whsec_a" }), 409)).code).toBe(
        "restricted_key_missing",
      );
      expect((await fails(put(other, {}), 400)).code).toBe("invalid_body");
      const view = await ok(put(other, { restrictedKey: "rk_live_onlythekey4321" }));
      expect(view).toMatchObject({
        connected: false,
        keySet: true,
        keyLast4: "4321",
        keyMode: "live",
        webhook: "none",
        webhookUrl: address(other),
      });
      expect((await ok(call("GET", `/v1/payment-accounts/${other}`))).connected).toBe(false);
      // Sales stay closed on it, and its webhook takes nothing.
      const refused = await fails(
        call("PATCH", `/v1/ticket-settings/${await settingsId()}`, { liveAccountId: other }),
        409,
      );
      expect(refused.code).toBe("payment_account_not_connected");
      expect((await deliver(other, "whsec_a")).status).toBe(400);
      // The check runs, and says the webhook is not set up yet.
      await ok(call("POST", `/v1/payment-accounts/${other}/verify`));
      expect(verified.at(-1)).toMatchObject({ key: "rk_live_onlythekey4321", webhook: null });
    });

    it("create the webhook in Stripe with the key, and keep its secret sealed", async () => {
      const view = await ok(setup(other));
      const [endpoint] = ofAddress(other);
      expect(endpoint).toBeDefined();
      expect(view).toMatchObject({
        connected: true,
        webhook: "automatic",
        webhookEndpointId: endpoint!.id,
      });
      expect([...endpoint!.events].sort()).toEqual([...view.webhookEvents].sort());
      expect(endpoint!.description).toContain("openodeon");
      expect(endpoint!.description).toContain("Second");
      expect(JSON.stringify(view)).not.toContain(endpoint!.secret);
      const sealed = (
        await owner.query(
          "SELECT sealed, webhook, webhook_endpoint_id FROM payment_account_credentials WHERE payment_account_id = $1",
          [other],
        )
      ).rows[0];
      expect(sealed).toMatchObject({ webhook: "automatic", webhook_endpoint_id: endpoint!.id });
      expect(sealed.sealed).not.toContain("whsec");
      // Stripe's deliveries signed with that secret are taken; others are not.
      expect((await deliver(other, endpoint!.secret)).status).toBe(200);
      expect((await deliver(other, "whsec_other")).status).toBe(400);
      // Audited, never with the secret.
      const audit = (
        await owner.query(
          "SELECT action, summary FROM audit_log WHERE entity_id = $1 ORDER BY id",
          [other],
        )
      ).rows;
      expect(audit.map((r) => r.action)).toContain("payment_account_webhook.create");
      expect(JSON.stringify(audit)).not.toContain(endpoint!.secret);
      // The check now expects the server's endpoint.
      await ok(call("POST", `/v1/payment-accounts/${other}/verify`));
      expect(verified.at(-1)).toMatchObject({ webhook: "automatic", endpointId: endpoint!.id });
      // Sales may open on it.
      const id = await settingsId();
      await ok(call("PATCH", `/v1/ticket-settings/${id}`, { liveAccountId: other }));
      await ok(call("PATCH", `/v1/ticket-settings/${id}`, { liveAccountId: accountId }));
    });
  });
});

describe("permissions", () => {
  it("give ticketing to owners, admins and sales, never to editors", async () => {
    const editor = await s.memberWithRole("editor@tickets.test", s.orgId, "editor");
    const sales = await s.memberWithRole("sales@tickets.test", s.orgId, "sales");
    const body = { editionId, kind: "admission", scope: "edition", name: { en: "X" }, price: 1 };
    expect(await fails(call("POST", "/v1/ticket-types", body, editor), 403)).toEqual({
      code: "forbidden",
      permission: "tickets:write",
    });
    await ok(call("POST", "/v1/ticket-types", body, sales), 201);
    // Sales reads content, and writes none.
    await ok(call("GET", `/v1/sessions?edition=${editionId}`, undefined, sales));
    expect(
      (
        await fails(
          call("PATCH", `/v1/sessions/${sessions[2]}`, { label: { en: "Y" } }, sales),
          403,
        )
      ).permission,
    ).toBe("content:write");
    // Sales holds no `credentials:manage`: an owner or an admin sets credentials.
    expect(
      (
        await fails(
          call(
            "PUT",
            `/v1/payment-accounts/${accountId}/credentials`,
            { restrictedKey: "rk_live_x", webhookSecret: "whsec_x" },
            sales,
          ),
          403,
        )
      ).permission,
    ).toBe("credentials:manage");
    await ok(call("GET", `/v1/payment-accounts/${accountId}/credentials`, undefined, sales));
    const me = await ok(call("GET", "/v1/me", undefined, sales));
    expect([...me.permissions].sort()).toEqual(
      [
        "checkin:scan",
        "codes:write",
        "content:read",
        "orders:issue",
        "orders:read",
        "orders:refund",
        "orders:write",
        "tickets:write",
      ].sort(),
    );
  });
});
