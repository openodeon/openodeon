/**
 * Check-in through /v1 (H1, H5 to H7): a session's own list and its window, pairing (single use,
 * expiry), invites and their link's page, the online decision and its nonce (a repeat, and a scan the server committed after the
 * device gave up), uploads from two offline devices and the duplicate report, undo, what each
 * profile receives, sync cursors and revocations lifted, a day pass on two day lists, a reissued
 * ticket, a booking admitted, revoked devices, suspended organizations, the product turned off,
 * the permissions, and the core's vectors decided through the endpoint.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { newKeyPair } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL } from "../helpers.ts";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;
/** The napi binding, as the server loads it. */
const core = createRequire(import.meta.resolve("@openodeon/core"))("@openodeon/core-node") as {
  parseTicketSecret(s: string): string;
  encodeTicketSecret(k: string, e: string, t: string): string;
  verifyTicketSecret(s: string, e: string, keys: string): boolean;
};

const stripe = fakeStripe();
let s: SliceServer;
let owner: pg.Pool;
let offset = 0;
const DAY = 86_400_000;
let eventId: string;
let editionId: string;
let sessionId: string;
let sessionStart: number;
let adultId: string;
let passId: string;
let bookingPassId: string;
let sessionListId: string;
let todayList: string;
let tomorrowList: string;

const call = async (
  method: string,
  path: string,
  body?: unknown,
  o: { cookie?: string | null; token?: string } = {},
): Promise<{ status: number; body: Body }> => {
  const cookie = o.cookie === null ? undefined : (o.cookie ?? (o.token ? undefined : s.cookie));
  const res = await s.request(path, {
    method,
    ...(cookie ? { cookie } : {}),
    headers: o.token ? { authorization: `Bearer ${o.token}` } : {},
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Body) : {} };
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
const key = () => randomBytes(18).toString("base64url");
const nonce = () => randomBytes(16).toString("base64url");
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A paired device of the edition: its token and id. */
async function pairDevice(
  name: string,
  profile: "gate" | "names" = "gate",
  listIds?: string[],
  edition = editionId,
) {
  const p = await ok(
    call("POST", "/v1/checkin/pairings", {
      editionId: edition,
      name,
      profile,
      ...(listIds ? { listIds } : {}),
    }),
    201,
  );
  expect(JSON.parse(p.qr as string)).toMatchObject({ openodeonScan: 1, token: p.token });
  const paired = await ok(
    call("POST", "/v1/checkin/pair", { token: p.token }, { cookie: null }),
    201,
  );
  return { token: paired.token as string, id: paired.device.id as string };
}

/** A paid staff order: its tickets' ids and secrets, in order. */
async function buy(lines: Body[], o: { test?: boolean } = {}) {
  const d = await ok(
    call("POST", "/v1/orders", {
      editionId,
      requestKey: key(),
      email: "buyer@example.test",
      name: "Bea Buyer",
      lines,
      ...(o.test ? { test: true } : {}),
    }),
    201,
  );
  const ids = (d.tickets as Body[]).map((t) => t.id as string);
  const rows = (await owner.query("SELECT id, secret, seed FROM tickets WHERE id = ANY($1)", [ids]))
    .rows as { id: string; secret: string; seed: string }[];
  return {
    orderId: d.order.id as string,
    code: d.order.code as string,
    tickets: ids.map((id) => rows.find((r) => r.id === id)!),
  };
}

const scan = (token: string, secret: string, listId: string, n = nonce()) =>
  call("POST", "/v1/checkin/device/scans", { secret, listId, nonce: n }, { token });

beforeAll(async () => {
  s = await sliceServer("checkin-org", undefined, {
    config: {
      authSecret: "checkin-test-secret-checkin-test-secret-0123456789",
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
    },
    paymentProviders: { stripe },
    signInLimits: false,
    checkInNow: () => Date.now() + offset,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  eventId = (
    await ok(
      call("POST", "/v1/events", {
        name: { en: "Check-in fest" },
        slug: "checkin-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      }),
      201,
    )
  ).id;
  const now = Date.now();
  editionId = (
    await ok(
      call("POST", `/v1/editions?event=${eventId}`, {
        name: { en: "Now" },
        timeZone: "UTC",
        startsOn: isoDay(now - DAY),
        endsOn: isoDay(now + 5 * DAY),
      }),
      201,
    )
  ).id;
  sessionStart = now + 30 * 60_000;
  sessionId = (
    await ok(
      call("POST", "/v1/sessions", {
        editionId,
        label: { en: "Opening film" },
        status: "published",
        startsAt: new Date(sessionStart).toISOString(),
        endsAt: new Date(sessionStart + 2 * 3600_000).toISOString(),
      }),
      201,
    )
  ).id;
  const account = async (mode: "live" | "test", whsec: string) => {
    const a = await ok(
      call("POST", "/v1/payment-accounts", {
        name: `Stripe ${mode}`,
        mode,
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle 1, Madrid",
      }),
      201,
    );
    await ok(
      call("PUT", `/v1/payment-accounts/${a.id}/credentials`, {
        restrictedKey: `rk_${mode}_abcd1234`,
        webhookSecret: whsec,
      }),
    );
    return a.id as string;
  };
  const live = await account("live", "whsec_live");
  const test = await account("test", "whsec_test");
  const type = async (b: Body) =>
    (
      await ok(
        call("POST", "/v1/ticket-types", {
          editionId,
          kind: "admission",
          status: "published",
          price: 0,
          ...b,
        }),
        201,
      )
    ).id as string;
  adultId = await type({
    name: { en: "Adult" },
    scope: "session",
    checkInText: { en: "Check the wristband" },
  });
  passId = await type({
    name: { en: "Day pass" },
    scope: "days",
    days: [isoDay(now), isoDay(now + DAY)],
  });
  bookingPassId = await type({
    name: { en: "Film pass" },
    scope: "edition",
    booking: { ticketTypeIds: [adultId] },
  });
  const list = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Standard",
      prices: [{ ticketTypeId: adultId, price: 0 }],
    }),
    201,
  );
  await ok(
    call("POST", "/v1/session-tickets", { editionId, sessionId, priceListId: list.id }),
    201,
  );
  await ok(
    call("POST", "/v1/ticket-settings", {
      editionId,
      currency: "EUR",
      liveAccountId: live,
      testAccountId: test,
      salesOpen: true,
    }),
    201,
  );
  const lists = await ok(call("GET", `/v1/checkin-lists?event=${eventId}&session=${sessionId}`));
  sessionListId = lists.items[0].id;
  todayList = (
    await ok(
      call("POST", `/v1/checkin-lists?event=${eventId}`, {
        editionId,
        name: "Gate A today",
        admits: "day",
        day: isoDay(now),
      }),
      201,
    )
  ).id;
  tomorrowList = (
    await ok(
      call("POST", `/v1/checkin-lists?event=${eventId}`, {
        editionId,
        name: "Gate A tomorrow",
        admits: "day",
        day: isoDay(now + DAY),
      }),
      201,
    )
  ).id;
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("lists", () => {
  it("give a session on sale its own list, with a window from the session", async () => {
    const lists = await ok(call("GET", `/v1/checkin-lists?event=${eventId}&session=${sessionId}`));
    expect(lists.items).toHaveLength(1);
    expect(lists.items[0]).toMatchObject({ admits: "session", sessionId, automatic: true });
    const o = await ok(call("GET", `/v1/checkin/overview?edition=${editionId}`));
    const own = (o.lists as Body[]).find((l) => l.id === sessionListId)!;
    expect(Date.parse(own.validFrom)).toBe(sessionStart - 3600_000);
    expect(Date.parse(own.validUntil)).toBe(sessionStart + 3 * 3600_000);
    expect(
      await fails(call("DELETE", `/v1/checkin-lists/${sessionListId}?event=${eventId}`), 409),
    ).toMatchObject({ code: "automatic_list" });
    expect(
      await fails(
        call("POST", `/v1/checkin-lists?event=${eventId}`, {
          editionId,
          admits: "day",
          day: "2001-01-01",
        }),
        422,
      ),
    ).toMatchObject({ code: "day_outside_edition" });
  });

  it("give an edition that sells passes its own list, once, which staff do not delete", async () => {
    const lists = await ok(call("GET", `/v1/checkin-lists?event=${eventId}&admits=edition`));
    expect(lists.items).toEqual([
      expect.objectContaining({ admits: "edition", automatic: true, editionId }),
    ]);
    const own = lists.items[0];
    expect(own.validFrom).toBeUndefined();
    // Another pass and a settings write make no second one.
    await ok(
      call("POST", "/v1/ticket-types", {
        editionId,
        kind: "admission",
        scope: "edition",
        status: "published",
        price: 0,
        name: { en: "Weekend pass" },
      }),
      201,
    );
    const settings = await ok(call("GET", `/v1/ticket-settings?event=${eventId}`));
    await ok(
      call("PATCH", `/v1/ticket-settings/${settings.items[0].id}?event=${eventId}`, {
        orderButtonLabel: { en: "Buy" },
      }),
    );
    const again = await ok(call("GET", `/v1/checkin-lists?event=${eventId}&admits=edition`));
    expect(again.items.map((l: Body) => l.id)).toEqual([own.id]);
    expect(
      await fails(call("DELETE", `/v1/checkin-lists/${own.id}?event=${eventId}`), 409),
    ).toMatchObject({ code: "automatic_list" });
    // A device paired without lists of its own has it to scan.
    const o = await ok(call("GET", `/v1/checkin/overview?edition=${editionId}`));
    expect((o.lists as Body[]).some((l) => l.id === own.id && l.admits.kind === "edition")).toBe(
      true,
    );
  });
});

describe("pairing", () => {
  it("is single use and lapses", async () => {
    const p = await ok(
      call("POST", "/v1/checkin/pairings", { editionId, name: "Door 1", profile: "gate" }),
      201,
    );
    const paired = await ok(
      call("POST", "/v1/checkin/pair", { token: p.token }, { cookie: null }),
      201,
    );
    expect(paired.token).toMatch(/^odeon_cd_/);
    expect(paired.device).toMatchObject({ editionId, name: "Door 1", profile: "gate" });
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: p.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
    const late = await ok(
      call("POST", "/v1/checkin/pairings", { editionId, name: "Door 2", profile: "gate" }),
      201,
    );
    await owner.query(
      "UPDATE checkin_pairings SET expires_at = now() - interval '1 second' WHERE id = $1",
      [late.id],
    );
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: late.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
    const stored = (
      await owner.query("SELECT token_hash FROM checkin_devices WHERE id = $1", [paired.device.id])
    ).rows[0]!.token_hash as string;
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(paired.token);
    const audit = (
      await owner.query(
        "SELECT action FROM audit_log WHERE action LIKE 'checkin_device.%' ORDER BY created_at",
      )
    ).rows.map((r) => r.action);
    expect(audit).toEqual(
      expect.arrayContaining(["checkin_device.pairing", "checkin_device.paired"]),
    );
  });

  it("stops an unused code when a new one replaces it or staff cancel it", async () => {
    const make = (b: Body = {}) =>
      ok(
        call("POST", "/v1/checkin/pairings", { editionId, name: "Door 3", profile: "gate", ...b }),
        201,
      );
    const first = await make();
    const second = await make({ replaces: first.id });
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: first.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
    expect(await call("DELETE", `/v1/checkin/pairings/${second.id}`)).toHaveProperty("status", 204);
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: second.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
    expect(await fails(call("DELETE", `/v1/checkin/pairings/${second.id}`), 404)).toMatchObject({
      code: "pairing_not_found",
    });
    // A used code is the device's: neither replacing nor cancelling touches it.
    const used = await make();
    await ok(call("POST", "/v1/checkin/pair", { token: used.token }, { cookie: null }), 201);
    await make({ replaces: used.id });
    expect(await fails(call("DELETE", `/v1/checkin/pairings/${used.id}`), 404)).toMatchObject({
      code: "pairing_not_found",
    });
    expect(
      (await owner.query("SELECT 1 FROM checkin_pairings WHERE id = $1", [used.id])).rows,
    ).toHaveLength(1);
  });
});

describe("invites", () => {
  const invite = (b: Body = {}) =>
    ok(
      call("POST", "/v1/checkin/pairings", {
        editionId,
        name: "Anna",
        gate: "Gate B",
        profile: "gate",
        invite: true,
        ...b,
      }),
      201,
    );
  const pending = async () =>
    (await ok(call("GET", `/v1/checkin/pairings?edition=${editionId}`))).items as Body[];

  it("are links good for 48 hours, listed until a device pairs with one", async () => {
    const before = Date.now();
    const p = await invite({ listIds: [sessionListId] });
    expect(p.link).toBe(`${BASE_URL}/scan/pair/${p.token}`);
    const life = Date.parse(p.expiresAt) - before;
    expect(life).toBeGreaterThan(48 * 3600_000 - 60_000);
    expect(life).toBeLessThanOrEqual(48 * 3600_000 + 60_000);
    // A code to show is no invite: no link, and not listed.
    const shown = await ok(
      call("POST", "/v1/checkin/pairings", { editionId, name: "Shown", profile: "gate" }),
      201,
    );
    expect(shown.link).toBeUndefined();
    const listed = await pending();
    expect(listed.map((i) => i.id)).toContain(p.id);
    expect(listed.map((i) => i.id)).not.toContain(shown.id);
    const mine = listed.find((i) => i.id === p.id)!;
    expect(mine).toEqual({
      id: p.id,
      name: "Anna",
      gate: "Gate B",
      profile: "gate",
      listIds: [sessionListId],
      createdAt: mine.createdAt,
      expiresAt: p.expiresAt,
    });
    // Neither the token nor its hash is served again.
    expect(JSON.stringify(listed)).not.toContain(p.token.slice("odeon_cp_".length));
    // Making another code leaves a pending invite alone.
    await invite({ name: "Ben" });
    const paired = await ok(
      call("POST", "/v1/checkin/pair", { token: p.token }, { cookie: null }),
      201,
    );
    expect(paired.device).toMatchObject({ name: "Anna", gate: "Gate B", listIds: [sessionListId] });
    expect((await pending()).map((i) => i.id)).not.toContain(p.id);
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: p.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
  });

  it("stop when staff cancel them or they lapse", async () => {
    const gone = await invite({ name: "Cancelled" });
    expect(await call("DELETE", `/v1/checkin/pairings/${gone.id}`)).toHaveProperty("status", 204);
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: gone.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
    const late = await invite({ name: "Late" });
    await owner.query(
      "UPDATE checkin_pairings SET expires_at = now() - interval '1 second' WHERE id = $1",
      [late.id],
    );
    const ids = (await pending()).map((i) => i.id);
    expect(ids).not.toContain(gone.id);
    expect(ids).not.toContain(late.id);
    expect(
      await fails(call("POST", "/v1/checkin/pair", { token: late.token }, { cookie: null }), 401),
    ).toMatchObject({ code: "pairing_invalid" });
  });

  it("need what a pairing needs, and the list its permission", async () => {
    expect(
      await fails(
        call("GET", `/v1/checkin/pairings?edition=${editionId}`, undefined, { cookie: null }),
        401,
      ),
    ).toBeDefined();
    expect(
      await fails(
        call("GET", "/v1/checkin/pairings?edition=00000000-0000-4000-8000-000000000000"),
        404,
      ),
    ).toMatchObject({ code: "edition_not_found" });
  });
});

describe("GET /scan/pair/{token}", () => {
  it("hands the link to openodeon Scan, without a lookup", async () => {
    const token = `odeon_cp_${randomBytes(32).toString("base64url")}`;
    const res = await s.request(`/scan/pair/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const link = `${BASE_URL}/scan/pair/${token}`;
    expect(await res.text()).toContain(
      `href="openodeon-scan://pair?link=${encodeURIComponent(link)}"`,
    );
    const fr = await s.request(`/scan/pair/${token}`, { headers: { "accept-language": "fr-FR" } });
    expect(await fr.text()).toContain('<html lang="fr">');
  });

  it("says when the address is not an invite link", async () => {
    for (const bad of ["nope", "odeon_cd_" + "a".repeat(43), 'odeon_cp_"><script>']) {
      const res = await s.request(`/scan/pair/${encodeURIComponent(bad)}`);
      expect(res.status, bad).toBe(404);
      const html = await res.text();
      expect(html).not.toContain("openodeon-scan://");
      expect(html).not.toContain("<script>");
    }
  });
});

describe("scans", () => {
  it("admit once online, and a repeat of the nonce answers the first", async () => {
    const dev = await pairDevice("Main door");
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    const t = tickets[0]!;
    const n = nonce();
    const first = await ok(scan(dev.token, t.secret, sessionListId, n));
    expect(first).toMatchObject({
      outcome: "ok",
      recorded: true,
      seed: t.seed,
      ticket: {
        id: t.id,
        typeName: "Adult",
        checkInText: "Check the wristband",
        sessionTitle: "Opening film",
      },
    });
    expect(first.ticket.holderName).toBeUndefined();
    const again = await ok(scan(dev.token, t.secret, sessionListId, n));
    expect(again).toMatchObject({ outcome: "ok", recorded: true, scanId: first.scanId });
    const second = await ok(scan(dev.token, t.secret, sessionListId));
    expect(second).toMatchObject({
      outcome: "already_used",
      recorded: false,
      scanCount: 1,
      firstScan: { device: "Main door" },
    });
    expect(
      (
        await owner.query("SELECT count(*)::int AS n FROM checkin_scans WHERE ticket_id = $1", [
          t.id,
        ])
      ).rows[0]!.n,
    ).toBe(1);
    // Before its window: a minute before the doors.
    offset = -(32 * 60_000);
    const { tickets: early } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    expect((await ok(scan(dev.token, early[0]!.secret, sessionListId))).outcome).toBe(
      "not_yet_valid",
    );
    offset = 0;
    expect((await ok(scan(dev.token, early[0]!.secret, todayList))).outcome).toBe("wrong_list");
    expect((await ok(scan(dev.token, "HELLO", sessionListId))).outcome).toBe("unknown");
  });

  it("keep one scan when the server committed after the device gave up and queued it", async () => {
    const dev = await pairDevice("Slow door");
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    const n = nonce();
    await ok(scan(dev.token, tickets[0]!.secret, sessionListId, n));
    const up = await ok(
      call(
        "POST",
        "/v1/checkin/device/uploads",
        {
          items: [
            {
              kind: "scan",
              nonce: n,
              listId: sessionListId,
              secret: tickets[0]!.secret,
              at: new Date().toISOString(),
            },
          ],
          queued: 0,
        },
        { token: dev.token },
      ),
    );
    expect(up.results).toEqual([expect.objectContaining({ kind: "scan", result: "repeat" })]);
    expect(
      (
        await owner.query("SELECT count(*)::int AS n FROM checkin_scans WHERE ticket_id = $1", [
          tickets[0]!.id,
        ])
      ).rows[0]!.n,
    ).toBe(1);
  });

  it("from two offline devices are both kept and reported", async () => {
    const a = await pairDevice("Door A");
    const b = await pairDevice("Door B");
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    const t = tickets[0]!;
    for (const dev of [a, b]) {
      const up = await ok(
        call(
          "POST",
          "/v1/checkin/device/uploads",
          {
            items: [
              {
                kind: "scan",
                nonce: nonce(),
                listId: sessionListId,
                secret: t.secret,
                at: new Date().toISOString(),
              },
            ],
          },
          { token: dev.token },
        ),
      );
      expect(up.results[0].result).toBe("recorded");
    }
    const report = await ok(call("GET", `/v1/checkin/duplicates?edition=${editionId}`));
    const item = (report.items as Body[]).find((i) => i.ticketId === t.id)!;
    expect(item.listId).toBe(sessionListId);
    expect(item.holderName).toBe("Bea Buyer");
    expect((item.scans as Body[]).map((x) => x.device).sort()).toEqual(["Door A", "Door B"]);
    expect((item.scans as Body[]).every((x) => x.offline)).toBe(true);
  });

  it("are undone by their own device within 15 minutes, and by staff any time", async () => {
    const a = await pairDevice("Undo A");
    const b = await pairDevice("Undo B");
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 2 }]);
    const n = nonce();
    await ok(scan(a.token, tickets[0]!.secret, sessionListId, n));
    expect(
      await ok(call("POST", "/v1/checkin/device/undo", { nonce: n }, { token: b.token })),
    ).toMatchObject({ result: "not_found" });
    expect(
      await ok(call("POST", "/v1/checkin/device/undo", { nonce: n }, { token: a.token })),
    ).toMatchObject({ result: "undone" });
    expect((await ok(scan(a.token, tickets[0]!.secret, sessionListId))).outcome).toBe("ok");
    const n2 = nonce();
    const at = new Date().toISOString();
    const up = await ok(
      call(
        "POST",
        "/v1/checkin/device/uploads",
        {
          items: [
            { kind: "scan", nonce: n2, listId: sessionListId, secret: tickets[1]!.secret, at },
            { kind: "undo", nonce: n2, at: new Date(Date.parse(at) + 16 * 60_000).toISOString() },
          ],
        },
        { token: a.token },
      ),
    );
    expect(up.results.map((r: Body) => r.result)).toEqual(["recorded", "too_late"]);
    const undone = await ok(call("POST", `/v1/checkin/scans/${up.results[0].scanId}/undo`));
    expect(undone.undoneAt).toBeDefined();
    expect(
      await fails(call("POST", `/v1/checkin/scans/${up.results[0].scanId}/undo`), 409),
    ).toMatchObject({ code: "scan_undone" });
    expect((await ok(scan(b.token, tickets[1]!.secret, sessionListId))).outcome).toBe("ok");
  });

  it("let a day pass in once per day list", async () => {
    const dev = await pairDevice("Day gate");
    const { tickets } = await buy([{ ticketTypeId: passId, quantity: 1 }]);
    const t = tickets[0]!;
    expect((await ok(scan(dev.token, t.secret, todayList))).outcome).toBe("ok");
    expect((await ok(scan(dev.token, t.secret, todayList))).outcome).toBe("already_used");
    expect((await ok(scan(dev.token, t.secret, tomorrowList))).outcome).toBe("not_yet_valid");
    offset = DAY;
    expect((await ok(scan(dev.token, t.secret, tomorrowList))).outcome).toBe("ok");
    offset = 0;
  });

  it("of a reissued ticket's earlier secret count for it", async () => {
    const dev = await pairDevice("Reissue door");
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    const t = tickets[0]!;
    expect((await ok(scan(dev.token, t.secret, sessionListId))).outcome).toBe("ok");
    // Reissue it by hand: a new secret under a key of its own, the old seed revoked.
    const pair = newKeyPair();
    await owner.query(
      "INSERT INTO edition_signing_keys (org_id, event_id, edition_id, kid, public_key) VALUES ($1, $2, $3, 200, $4)",
      [s.orgId, eventId, editionId, pair.publicKey],
    );
    const old = JSON.parse(core.parseTicketSecret(t.secret)) as Body;
    const seed = randomBytes(12).toString("base64url");
    const secret = core.encodeTicketSecret(
      pair.privateKey,
      editionId,
      JSON.stringify({ ...old, kid: 200, seed }),
    );
    await owner.query(
      "INSERT INTO ticket_revocations (org_id, edition_id, ticket_id, seed, reason) VALUES ($1, $2, $3, $4, 'cancelled')",
      [s.orgId, editionId, t.id, t.seed],
    );
    await owner.query(
      "UPDATE tickets SET seed = $2, secret = $3, kid = 200, updated_at = now() WHERE id = $1",
      [t.id, seed, secret],
    );
    expect(await ok(scan(dev.token, secret, sessionListId))).toMatchObject({
      outcome: "already_used",
      scanCount: 1,
    });
    expect((await ok(scan(dev.token, t.secret, sessionListId))).outcome).toBe("revoked");
    const names = await pairDevice("Reissue box", "names", [sessionListId]);
    const sync = await ok(
      call("GET", "/v1/checkin/device/sync", undefined, { token: names.token }),
    );
    const rec = (sync.tickets as Body[]).find((x) => x.id === t.id)!;
    expect(rec).toMatchObject({ seed, previousSeeds: [t.seed] });
    expect((sync.scannedTickets as Body[]).find((x) => x.id === t.id)!.seeds).toEqual([
      seed,
      t.seed,
    ]);
  });

  it("answer test for a test ticket, which no count holds", async () => {
    const dev = await pairDevice("Test door");
    const counts = async () => {
      const staff = await ok(call("GET", `/v1/checkin/lists/${sessionListId}/counts`));
      const device = await ok(
        call("GET", `/v1/checkin/device/lists/${sessionListId}/counts`, undefined, {
          token: dev.token,
        }),
      );
      expect(device).toEqual(staff);
      return staff;
    };
    const before = await counts();
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }], {
      test: true,
    });
    expect(await ok(scan(dev.token, tickets[0]!.secret, sessionListId))).toMatchObject({
      outcome: "test",
      recorded: false,
    });
    expect(await counts()).toEqual(before);
  });

  it("keep a booking admitted from being cancelled", async () => {
    const dev = await pairDevice("Booking door");
    const { tickets } = await buy([
      { ticketTypeId: bookingPassId, quantity: 1, holders: ["Pia Pass"] },
    ]);
    const row = (
      await owner.query("SELECT access_secret, token_version FROM tickets WHERE id = $1", [
        tickets[0]!.id,
      ])
    ).rows[0]!;
    const { accessToken } = await import("@openodeon/core");
    const manage = accessToken("manage", {
      id: tickets[0]!.id,
      accessSecret: row.access_secret,
      tokenVersion: row.token_version,
    });
    const page = await ok(
      call(
        "POST",
        `/v1/events/${eventId}/tickets/${manage}/bookings`,
        { sessionId },
        { cookie: null },
      ),
      201,
    );
    const booking = (page.pass.bookings as Body[]).find((b) => b.sessionId === sessionId)!;
    expect((await ok(scan(dev.token, booking.secret, sessionListId))).outcome).toBe("ok");
    expect(
      await fails(
        call(
          "DELETE",
          `/v1/events/${eventId}/tickets/${manage}/bookings/${booking.id}`,
          undefined,
          {
            cookie: null,
          },
        ),
        409,
      ),
    ).toMatchObject({ code: "booking_checked_in" });
  });

  it("are refused for a list not the device's", async () => {
    const dev = await pairDevice("Narrow door", "gate", [todayList]);
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    expect(await fails(scan(dev.token, tickets[0]!.secret, sessionListId), 403)).toMatchObject({
      code: "list_not_allowed",
    });
  });
});

describe("sync", () => {
  it("gives a gate device no buyer data and a names device names and order codes", async () => {
    const { tickets, code } = await buy([
      { ticketTypeId: adultId, sessionId, quantity: 1, holders: ["Hugo Holder"] },
    ]);
    const gate = await pairDevice("Gate sync", "gate", [sessionListId]);
    const names = await pairDevice("Box office", "names", [sessionListId]);
    await ok(scan(gate.token, tickets[0]!.secret, sessionListId));
    const g = await ok(call("GET", "/v1/checkin/device/sync", undefined, { token: gate.token }));
    const text = JSON.stringify(g);
    for (const secret of ["Hugo Holder", "Bea Buyer", "buyer@example.test", code]) {
      expect(text).not.toContain(secret);
    }
    expect(g.tickets).toBeUndefined();
    expect(g).toMatchObject({ reset: true, device: { profile: "gate" } });
    expect(g.keys.length).toBeGreaterThan(0);
    expect((g.types as Body[]).find((t) => t.id === adultId)).toMatchObject({
      name: "Adult",
      checkInText: "Check the wristband",
      kind: "admission",
    });
    expect((g.scans as Body[]).some((x) => x.ticketId === tickets[0]!.id && x.own)).toBe(true);
    expect(g.lists).toEqual([
      expect.objectContaining({
        id: sessionListId,
        admits: { kind: "session", sessionShortId: expect.any(Number) },
      }),
    ]);
    expect(g.device.expiresAt).toBeDefined();

    const n = await ok(call("GET", "/v1/checkin/device/sync", undefined, { token: names.token }));
    const rec = (n.tickets as Body[]).find((t) => t.id === tickets[0]!.id)!;
    expect(rec).toMatchObject({ holderName: "Hugo Holder", orderCode: code, state: "valid" });
    expect(JSON.stringify(n)).not.toContain("buyer@example.test");

    // A gate device cannot search.
    expect(
      await fails(
        call("GET", `/v1/checkin/device/search?list=${sessionListId}&q=Hugo`, undefined, {
          token: gate.token,
        }),
        403,
      ),
    ).toMatchObject({ code: "profile_forbidden" });
    const found = await ok(
      call("GET", `/v1/checkin/device/search?list=${sessionListId}&q=hugo`, undefined, {
        token: names.token,
      }),
    );
    expect(found.items[0]).toMatchObject({
      id: tickets[0]!.id,
      holderName: "Hugo Holder",
      scans: [expect.any(Object)],
    });
    const byCode = await ok(
      call("GET", `/v1/checkin/device/search?list=${sessionListId}&q=${code}`, undefined, {
        token: names.token,
      }),
    );
    expect(byCode.items.map((i: Body) => i.id)).toContain(tickets[0]!.id);
    // Admitted from search.
    const s2 = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    expect(
      await ok(
        call(
          "POST",
          "/v1/checkin/device/scans",
          { ticketId: s2.tickets[0]!.id, listId: sessionListId, nonce: nonce() },
          { token: names.token },
        ),
      ),
    ).toMatchObject({ outcome: "ok", ticket: { holderName: "Bea Buyer", orderCode: s2.code } });
    const counts = await ok(
      call("GET", `/v1/checkin/device/lists/${sessionListId}/counts`, undefined, {
        token: gate.token,
      }),
    );
    expect(counts.admitted).toBeGreaterThan(0);
    expect(counts.expected).toBeGreaterThanOrEqual(counts.admitted);
    expect(counts.types[0]).toMatchObject({ ticketTypeId: adultId });
  });

  it("sends what changed since the cursor, revocations added and lifted", async () => {
    const dev = await pairDevice("Cursor box", "names", [sessionListId]);
    const first = await ok(call("GET", "/v1/checkin/device/sync", undefined, { token: dev.token }));
    expect(first.reset).toBe(true);
    const { tickets, orderId } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 2 }]);
    const second = await ok(
      call("GET", `/v1/checkin/device/sync?cursor=${first.cursor}`, undefined, {
        token: dev.token,
      }),
    );
    expect(second.reset).toBe(false);
    expect((second.tickets as Body[]).map((t) => t.id)).toEqual(
      expect.arrayContaining(tickets.map((t) => t.id)),
    );
    await ok(call("POST", `/v1/orders/${orderId}/tickets/${tickets[0]!.id}/cancel`, {}));
    await owner.query(
      "INSERT INTO ticket_revocations (org_id, edition_id, ticket_id, seed, reason) VALUES ($1, $2, $3, $4, 'blocked')",
      [s.orgId, editionId, tickets[1]!.id, tickets[1]!.seed],
    );
    const third = await ok(
      call("GET", `/v1/checkin/device/sync?cursor=${second.cursor}`, undefined, {
        token: dev.token,
      }),
    );
    expect(third.revoked).toEqual(expect.arrayContaining([tickets[0]!.seed, tickets[1]!.seed]));
    expect((third.tickets as Body[]).find((t) => t.id === tickets[0]!.id)!.state).toBe("cancelled");
    await owner.query("UPDATE ticket_revocations SET lifted_at = now() WHERE seed = $1", [
      tickets[1]!.seed,
    ]);
    const fourth = await ok(
      call("GET", `/v1/checkin/device/sync?cursor=${third.cursor}`, undefined, {
        token: dev.token,
      }),
    );
    expect(fourth.unrevoked).toContain(tickets[1]!.seed);
    expect(fourth.revoked).not.toContain(tickets[1]!.seed);
    // A change of its lists starts its sync again.
    await ok(
      call("PATCH", `/v1/checkin/devices/${dev.id}`, { listIds: [sessionListId, todayList] }),
    );
    const fifth = await ok(
      call("GET", `/v1/checkin/device/sync?cursor=${fourth.cursor}`, undefined, {
        token: dev.token,
      }),
    );
    expect(fifth.reset).toBe(true);
  });
});

describe("devices", () => {
  it("revoked or of a suspended organization are refused", async () => {
    const dev = await pairDevice("Lost phone");
    await ok(call("GET", "/v1/checkin/device", undefined, { token: dev.token }));
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    await owner.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [s.orgId]);
    try {
      expect(
        await fails(call("GET", "/v1/checkin/device/sync", undefined, { token: dev.token }), 503),
      ).toMatchObject({ code: "organization_suspended" });
      expect(await fails(scan(dev.token, tickets[0]!.secret, sessionListId), 503)).toMatchObject({
        code: "organization_suspended",
      });
    } finally {
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [s.orgId]);
    }
    const r = await ok(call("POST", `/v1/checkin/devices/${dev.id}/revoke`));
    expect(r.revokedAt).toBeDefined();
    expect(
      await fails(call("GET", "/v1/checkin/device/sync", undefined, { token: dev.token }), 401),
    ).toMatchObject({ code: "device_revoked" });
    expect(
      await fails(call("GET", "/v1/checkin/device", undefined, { token: "odeon_cd_nothing" }), 401),
    ).toMatchObject({ code: "device_unauthorized" });
    const listed = await ok(call("GET", `/v1/checkin/devices?edition=${editionId}`));
    expect((listed.items as Body[]).find((d) => d.id === dev.id)!.revokedAt).toBeDefined();
  });

  it("keep checking in while the event lacks the tickets product", async () => {
    const dev = await pairDevice("Product door");
    const { tickets } = await buy([{ ticketTypeId: adultId, sessionId, quantity: 1 }]);
    await owner.query(
      `INSERT INTO event_products (org_id, event_id, product, enabled) VALUES ($1, $2, 'tickets', false)
       ON CONFLICT (org_id, event_id, product) DO UPDATE SET enabled = false`,
      [s.orgId, eventId],
    );
    try {
      expect((await ok(scan(dev.token, tickets[0]!.secret, sessionListId))).outcome).toBe("ok");
    } finally {
      await owner.query("DELETE FROM event_products WHERE event_id = $1 AND product = 'tickets'", [
        eventId,
      ]);
    }
  });
});

describe("permissions", () => {
  it("need checkin:scan, and orders:read for a names device; tokens and sessions do not cross", async () => {
    const editor = await s.memberWithRole("editor@checkin.test", s.orgId, "editor");
    for (const [m, p, b] of [
      ["GET", `/v1/checkin/overview?edition=${editionId}`, undefined],
      ["GET", `/v1/checkin/devices?edition=${editionId}`, undefined],
      ["POST", "/v1/checkin/pairings", { editionId, name: "X", profile: "gate" }],
      ["GET", `/v1/checkin/duplicates?edition=${editionId}`, undefined],
      ["GET", `/v1/checkin-lists?event=${eventId}`, undefined],
    ] as const) {
      expect((await call(m, p, b, { cookie: editor })).status, p).toBe(403);
    }
    const sales = await s.memberWithRole("sales@checkin.test", s.orgId, "sales");
    await ok(
      call(
        "POST",
        "/v1/checkin/pairings",
        { editionId, name: "Y", profile: "names" },
        { cookie: sales },
      ),
      201,
    );
    const dev = await pairDevice("Token door");
    expect(
      (
        await call("GET", `/v1/checkin/overview?edition=${editionId}`, undefined, {
          token: dev.token,
        })
      ).status,
    ).toBe(401);
    expect(await fails(call("GET", "/v1/checkin/device/sync"), 401)).toMatchObject({
      code: "device_unauthorized",
    });
  });
});

describe("finding a ticket to check in by hand", () => {
  it("finds by name with orders:read, and only by order code, without names, with checkin:scan alone", async () => {
    const { tickets, code } = await buy([
      { ticketTypeId: adultId, sessionId, quantity: 1, holders: ["Iris Holder"] },
    ]);
    const search = (q: string) =>
      ok(call("GET", `/v1/checkin/lists/${sessionListId}/search?q=${encodeURIComponent(q)}`));
    const byName = await search("iris");
    expect(byName.items).toEqual([
      expect.objectContaining({ id: tickets[0]!.id, holderName: "Iris Holder", orderCode: code }),
    ]);
    expect((await search(code.toLowerCase())).items.map((x: Body) => x.id)).toEqual([
      tickets[0]!.id,
    ]);
    // A caller holding checkin:scan and not orders:read, as a token may.
    const door = {
      orgId: s.orgId,
      userId: null,
      role: "owner",
      scopes: ["checkin:scan"],
      source: "api" as const,
    };
    expect(
      (await s.container.checkIn.listSearch(door, sessionListId, { q: "Iris" })).items,
    ).toEqual([]);
    const found = await s.container.checkIn.listSearch(door, sessionListId, { q: code });
    expect(found.items.map((x) => x.id)).toEqual([tickets[0]!.id]);
    const text = JSON.stringify(found);
    for (const secret of ["Iris Holder", "Bea Buyer", "buyer@example.test", code]) {
      expect(text).not.toContain(secret);
    }
    await expect(
      s.container.checkIn.listSearch({ ...door, scopes: ["orders:read"] }, sessionListId, {
        q: code,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(
      await fails(call("GET", `/v1/checkin/lists/${sessionListId}/search?q=x`), 400),
    ).toMatchObject({ code: "invalid_query", field: "q" });
  });
});

describe("the core's vectors, decided through the endpoint", () => {
  it("answer as checkin.json says", async () => {
    const vectors = JSON.parse(
      readFileSync(
        new URL("../../../../packages/schema/vectors/checkin.json", import.meta.url),
        "utf8",
      ),
    ) as { groups: Body[] };
    const g0 = vectors.groups[0]!;
    const ed = g0.edition as Body;
    const ev = (
      await ok(
        call("POST", "/v1/events", {
          name: { en: "Vectors" },
          slug: "checkin-vectors",
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        }),
        201,
      )
    ).id as string;
    await ok(
      call("POST", `/v1/editions?event=${ev}`, {
        id: ed.id,
        name: { en: "2027" },
        timeZone: ed.timeZone,
        dayStartsAt: ed.dayStartsAt,
        startsOn: ed.startsOn,
        endsOn: "2027-09-30",
      }),
      201,
    );
    for (const k of g0.keys as Body[]) {
      await owner.query(
        "INSERT INTO edition_signing_keys (org_id, event_id, edition_id, kid, public_key) VALUES ($1, $2, $3, $4, $5)",
        [s.orgId, ev, ed.id, k.kid, k.publicKey],
      );
    }
    const typeIds = new Map<number, string>();
    for (const t of g0.types as Body[]) {
      const id = (
        await ok(
          call("POST", "/v1/ticket-types", {
            editionId: ed.id,
            kind: t.kind,
            status: "published",
            name: { en: `Type ${t.shortId}` },
            scope: "edition",
            price: 0,
          }),
          201,
        )
      ).id as string;
      const row = (await owner.query("SELECT short_id FROM ticket_types WHERE id = $1", [id]))
        .rows[0]!;
      expect(row.short_id).toBe(t.shortId);
      typeIds.set(t.shortId, id);
    }
    const sessions = new Map<number, string>();
    const sessionOf = async (shortId: number) => {
      if (!sessions.has(shortId)) {
        const id = (
          await ok(
            call("POST", "/v1/sessions", { editionId: ed.id, label: { en: `S${shortId}` } }),
            201,
          )
        ).id as string;
        await owner.query("UPDATE sessions SET short_id = $2 WHERE id = $1", [id, shortId]);
        sessions.set(shortId, id);
      }
      return sessions.get(shortId)!;
    };
    const [order] = (
      await owner.query(
        `INSERT INTO orders (org_id, event_id, edition_id, code, state, source, currency, total, access_secret)
         VALUES ($1, $2, $3, 'VVVVVV', 'paid', 'staff', 'EUR', 0, $4) RETURNING id`,
        [s.orgId, ev, ed.id, randomBytes(16).toString("base64url")],
      )
    ).rows;
    const [line] = (
      await owner.query(
        `INSERT INTO order_lines (org_id, order_id, position, ticket_type_id, quantity, list_price, price, tax)
         VALUES ($1, $2, 0, $3, 1, 0, 0, 0) RETURNING id`,
        [s.orgId, order.id, typeIds.get(1)],
      )
    ).rows;
    const p = await ok(
      call("POST", "/v1/checkin/pairings", { editionId: ed.id, name: "Vectors", profile: "gate" }),
      201,
    );
    const token = (
      await ok(call("POST", "/v1/checkin/pair", { token: p.token }, { cookie: null }), 201)
    ).token as string;
    const lists = new Map<string, string>();
    const listOf = async (l: Body) => {
      const k = JSON.stringify(l);
      if (!lists.has(k)) {
        const a = l.admits as Body;
        const body: Body = {
          editionId: ed.id,
          admits: a.kind,
          ...(a.kind === "day" ? { day: a.day } : {}),
          ...(a.kind === "session" ? { sessionId: await sessionOf(a.sessionShortId) } : {}),
          ...(l.typeShortIds
            ? { ticketTypeIds: (l.typeShortIds as number[]).map((x) => typeIds.get(x)) }
            : {}),
          ...(l.validFrom ? { validFrom: l.validFrom } : {}),
          ...(l.validUntil ? { validUntil: l.validUntil } : {}),
        };
        lists.set(k, (await ok(call("POST", `/v1/checkin-lists?event=${ev}`, body), 201)).id);
      }
      return lists.get(k)!;
    };
    const devices = new Map<string, string>();
    const keys = JSON.stringify(g0.keys);
    let n = 0;
    for (const group of vectors.groups) {
      for (const c of group.cases as Body[]) {
        if (c.expected === undefined) continue;
        const listId = await listOf(c.list);
        // The server holds every ticket: one for the secret, as the case's record says.
        let ticketId: string | null = null;
        if (core.verifyTicketSecret(c.secret, ed.id, keys)) {
          const t = JSON.parse(core.parseTicketSecret(c.secret)) as Body;
          const rec = (c.ticket ?? {}) as Body;
          const typeShortId = (rec.typeShortId ?? t.typeShortId) as number;
          if (typeIds.has(typeShortId)) {
            const sessionShort = rec.sessionShortId ?? t.scope.sessionShortId;
            const sid = sessionShort !== undefined ? await sessionOf(sessionShort) : null;
            await owner.query("DELETE FROM checkin_scans WHERE seed = $1", [t.seed]);
            await owner.query("DELETE FROM ticket_revocations WHERE seed = $1", [t.seed]);
            await owner.query("DELETE FROM tickets WHERE seed = $1 AND edition_id = $2", [
              t.seed,
              ed.id,
            ]);
            ticketId = (
              await owner.query(
                `INSERT INTO tickets (org_id, event_id, edition_id, order_id, line_id, position, ticket_type_id,
                   session_id, list_price, price, tax, state, test, kid, seed, secret, access_secret)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, 0, $9, $10, $11, $12, $13, $14) RETURNING id`,
                [
                  s.orgId,
                  ev,
                  ed.id,
                  order.id,
                  line.id,
                  n++,
                  typeIds.get(typeShortId),
                  sid,
                  rec.state ?? "valid",
                  t.test === true,
                  t.kid,
                  t.seed,
                  c.secret,
                  randomBytes(16).toString("base64url"),
                ],
              )
            ).rows[0]!.id;
            for (const r of (c.revoked ?? []) as string[]) {
              await owner.query(
                "INSERT INTO ticket_revocations (org_id, edition_id, ticket_id, seed, reason) VALUES ($1, $2, $3, $4, 'blocked')",
                [s.orgId, ed.id, ticketId, r],
              );
            }
            for (const sc of (c.scans ?? []) as Body[]) {
              if (!devices.has(sc.device)) {
                devices.set(
                  sc.device,
                  (
                    await owner.query(
                      `INSERT INTO checkin_devices (org_id, event_id, edition_id, name, profile, token_hash)
                       VALUES ($1, $2, $3, $4, 'gate', $5) RETURNING id`,
                      [s.orgId, ev, ed.id, sc.device, randomBytes(32).toString("hex")],
                    )
                  ).rows[0]!.id,
                );
              }
              await owner.query(
                `INSERT INTO checkin_scans (org_id, event_id, edition_id, list_id, ticket_id, seed, device_id, nonce, scanned_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                [
                  s.orgId,
                  ev,
                  ed.id,
                  listId,
                  ticketId,
                  t.seed,
                  devices.get(sc.device),
                  nonce(),
                  sc.at,
                ],
              );
            }
          }
        }
        offset = Date.parse(c.now) - Date.now();
        const r = await ok(scan(token, c.secret, listId));
        offset = 0;
        const want = c.expected as Body;
        const label = `${group.name}: ${c.name}`;
        expect(r.outcome, label).toBe(want.outcome);
        if (want.seed) expect(r.seed, label).toBe(want.seed);
        if (want.firstScan) {
          expect(r.firstScan, label).toEqual(want.firstScan);
          expect(r.scanCount, label).toBe(want.scanCount);
        }
        if (r.scanId) await owner.query("DELETE FROM checkin_scans WHERE id = $1", [r.scanId]);
      }
    }
  });
});
