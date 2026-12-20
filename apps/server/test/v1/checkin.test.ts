/**
 * Check-in through /v1: the online decision and its nonce, uploads from two offline devices and
 * the duplicate report, what each profile receives, revoked devices and suspended organizations,
 * the permissions, and the core's vectors decided through the endpoint.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
let sessionListId: string;
let todayList: string;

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
  await type({
    name: { en: "Day pass" },
    scope: "days",
    days: [isoDay(now), isoDay(now + DAY)],
  });
  await type({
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
  await ok(
    call("POST", `/v1/checkin-lists?event=${eventId}`, {
      editionId,
      name: "Gate A tomorrow",
      admits: "day",
      day: isoDay(now + DAY),
    }),
    201,
  );
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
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
