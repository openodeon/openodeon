/**
 * Per-organization limits and usage: the operator API's usage, limits, domains
 * and audit log with a token and with an instance admin's session, the organization's own
 * read-only `GET /v1/usage`, and each limit enforced at the limit and one below, while another
 * organization of the install is unaffected.
 */
import { createHash, randomBytes } from "node:crypto";
import { createKeyring, type OrganizationUsage } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LiveHub } from "../../src/live/hub.ts";
import { createLogger } from "../../src/log.ts";
import { localFiles, testServer } from "../helpers.ts";
import { json } from "./helpers.ts";

const BASE = "sites.limits.test";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let hub: LiveHub;
let token: string;
let adminCookie: string;
/** A viewer of organization a, who is no instance admin. */
let viewer: string;
let a: { id: string; cookie: string; eventId: string; editionId: string };
let b: { id: string; cookie: string; eventId: string; editionId: string };

type ApiError = { error: { code: string; limit?: string; field?: string } };

async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  o: { body?: unknown; token?: string; cookie?: string } = {},
) {
  const res = await s.request(path, {
    method,
    headers: o.token ? { authorization: `Bearer ${o.token}` } : {},
    ...(o.cookie ? { cookie: o.cookie } : {}),
    ...(o.body !== undefined ? { json: o.body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}
const op = <T = Record<string, unknown>>(method: string, path: string, body?: unknown) =>
  call<T>(method, path, { token, body });
const setLimits = async (orgId: string, limits: Record<string, number | null>) => {
  const r = await op<OrganizationUsage>(
    "PUT",
    `/v1/instance/organizations/${orgId}/limits`,
    limits,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};
const usageOf = async (orgId: string) =>
  (await op<OrganizationUsage>("GET", `/v1/instance/organizations/${orgId}/usage`)).body;

async function organization(email: string, slug: string) {
  const cookie = await s.signIn(email);
  const id = await s.createOrg(cookie, slug);
  const ev = await json<{ id: string }>(
    await s.request("/v1/events", {
      method: "POST",
      cookie,
      json: {
        name: { en: "Fest" },
        slug: `${slug}-fest`,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      },
    }),
  );
  const ed = await json<{ id: string }>(
    await s.request(`/v1/editions?event=${ev.id}`, {
      method: "POST",
      cookie,
      json: {
        timeZone: "Europe/Paris",
        name: { en: "2099" },
        startsOn: "2099-07-09",
        endsOn: "2099-07-11",
      },
    }),
  );
  return { id, cookie, eventId: ev.id, editionId: ed.id };
}

const newEvent = (cookie: string, slug: string) =>
  call<ApiError & { id: string }>("POST", "/v1/events", {
    cookie,
    body: {
      name: { en: "Fest" },
      slug,
      timeZone: "UTC",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    },
  });

const upload = (cookie: string, bytes: number) =>
  s.request("/v1/files", {
    method: "POST",
    cookie,
    headers: { "content-type": "text/plain" },
    body: "x".repeat(bytes),
  });

beforeAll(async () => {
  const log = createLogger(() => {});
  hub = new LiveHub({ log, maxSubscribers: 100, debounceMs: 10, statsIntervalMs: 0 });
  s = await testServer(localFiles(), {
    live: hub,
    site: {
      baseDomain: BASE,
      apiHost: "api.limits.test",
      ipv4: [],
      ipv6: [],
      keys: createKeyring("limits-site-secret-limits-site-secret-0"),
      resolver: {
        cname: async () => [],
        a: async () => [],
        aaaa: async () => [],
        txt: async () => [],
      },
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  const t = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(t).digest("hex"),
  ]);
  token = t;
  a = await organization("a@limits.test", "org-a");
  b = await organization("b@limits.test", "org-b");
  adminCookie = await s.signIn("operator@limits.test");
  await s.makeInstanceAdmin("operator@limits.test");
});
afterAll(async () => {
  hub?.close();
  await owner?.end();
  await s?.close();
});

describe("the operator's usage and limits", () => {
  it("answers no limit and what the organization holds, with its next editions", async () => {
    const u = await usageOf(a.id);
    expect(u).toEqual({
      limits: {
        custom_domains: null,
        storage_bytes: null,
        events: null,
        members: null,
        live_streams: null,
      },
      usage: { custom_domains: 0, storage_bytes: 0, events: 1, members: 1, live_streams: 0 },
      nextEditions: [
        {
          eventId: a.eventId,
          eventSlug: "org-a-fest",
          editionId: a.editionId,
          name: "2099",
          startsOn: "2099-07-09",
          endsOn: "2099-07-11",
        },
      ],
    });
    // The same with an instance admin's session.
    const bySession = await call<OrganizationUsage>(
      "GET",
      `/v1/instance/organizations/${a.id}/usage`,
      { cookie: adminCookie },
    );
    expect(bySession.body).toEqual(u);
    const none = await op<ApiError>("GET", "/v1/instance/organizations/nope/usage");
    expect([none.status, none.body.error.code]).toEqual([404, "organization_not_found"]);
    // An organization's member who is no instance admin is no operator.
    viewer = await s.memberWithRole("viewer@limits.test", a.id, "viewer");
    const refused = await call("GET", `/v1/instance/organizations/${a.id}/usage`, {
      cookie: viewer,
    });
    expect(refused.status).toBe(403);
  });

  it("sets overrides, removes one with null, applies the install's default, and logs it", async () => {
    await owner.query(
      "INSERT INTO instance_settings (key, value) VALUES ('limits.events', '5'), ('limits.members', '\"x\"')",
    );
    let u = await setLimits(a.id, { storage_bytes: 50_000_000_000, events: 3 });
    expect(u.limits).toMatchObject({ storage_bytes: 50_000_000_000, events: 3, members: null });
    expect((await usageOf(b.id)).limits).toMatchObject({ events: 5, storage_bytes: null });
    u = await setLimits(a.id, { events: null });
    expect(u.limits).toMatchObject({ storage_bytes: 50_000_000_000, events: 5 });
    const bySession = await call<OrganizationUsage>(
      "PUT",
      `/v1/instance/organizations/${a.id}/limits`,
      { cookie: adminCookie, body: { storage_bytes: null } },
    );
    expect(bySession.body.limits.storage_bytes).toBeNull();
    const log = await owner.query(
      "SELECT client_name, summary FROM audit_log WHERE org_id = $1 AND action = 'operator.limits_set' ORDER BY created_at",
      [a.id],
    );
    expect(log.rows.map((r) => [r.client_name, r.summary.limits])).toEqual([
      ["operator-token:console", { storage_bytes: 50_000_000_000, events: 3 }],
      ["operator-token:console", { events: null }],
      [null, { storage_bytes: null }],
    ]);
    for (const bad of [{ seats: 1 }, { events: -1 }, { events: 1.5 }]) {
      const r = await op<ApiError>("PUT", `/v1/instance/organizations/${a.id}/limits`, bad);
      expect([r.status, r.body.error.code], JSON.stringify(bad)).toEqual([400, "invalid_body"]);
    }
    expect((await op("PUT", "/v1/instance/organizations/nope/limits", { events: 1 })).status).toBe(
      404,
    );
    await owner.query("DELETE FROM instance_settings WHERE key LIKE 'limits.%'");
  });

  it("creates an organization with its limits", async () => {
    const r = await op<{ id: string }>("POST", "/v1/instance/organizations", {
      name: "Limited",
      ownerEmail: "boss@limited.test",
      limits: { members: 4, events: 1, live_streams: null },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const u = await usageOf(r.body.id);
    expect(u.limits).toMatchObject({ members: 4, events: 1, live_streams: null });
    // The owner's invitation counts.
    expect(u.usage.members).toBe(1);
    const bad = await op<ApiError>("POST", "/v1/instance/organizations", {
      name: "Bad",
      ownerEmail: "x@y.test",
      limits: { seats: 2 },
    });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_body"]);
  });

  it("lists an organization's hostnames", async () => {
    const r = await op<{ items: Record<string, unknown>[] }>(
      "GET",
      `/v1/instance/organizations/${a.id}/domains`,
    );
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([
      {
        hostname: expect.any(String),
        host: expect.stringMatching(new RegExp(`\\.${BASE.replace(/\./g, "\\.")}$`)),
        kind: "platform",
        status: "verified",
        primary: expect.any(Boolean),
        eventId: a.eventId,
        eventSlug: "org-a-fest",
      },
    ]);
    expect((await op("GET", "/v1/instance/organizations/nope/domains")).status).toBe(404);
  });

  it("reads an organization's audit log as GET /v1/audit does, without private entries", async () => {
    await owner.query(
      `INSERT INTO audit_log (org_id, source, action, entity_type, entity_id, summary)
       VALUES ($1, 'api', 'form_submission.create', 'form_submission', gen_random_uuid()::text, '{}')`,
      [a.id],
    );
    const r = await op<{ items: { action: string }[]; nextCursor: string | null }>(
      "GET",
      `/v1/instance/organizations/${a.id}/audit?limit=100`,
    );
    expect(r.status).toBe(200);
    const actions = r.body.items.map((e) => e.action);
    expect(actions).toContain("event.create");
    expect(actions).toContain("operator.limits_set");
    expect(actions).not.toContain("form_submission.create");
    const own = await json<{ items: { action: string }[] }>(
      await s.request("/v1/audit?limit=100", { cookie: a.cookie }),
    );
    expect(own.items.map((e) => e.action)).toContain("form_submission.create");
    const page = await op<{ items: unknown[]; nextCursor: string }>(
      "GET",
      `/v1/instance/organizations/${a.id}/audit?limit=1`,
    );
    expect(page.body.items).toHaveLength(1);
    expect(page.body.nextCursor).toEqual(expect.any(String));
    const bySession = await call("GET", `/v1/instance/organizations/${a.id}/audit`, {
      cookie: adminCookie,
    });
    expect(bySession.status).toBe(200);
    expect((await op("GET", "/v1/instance/organizations/nope/audit")).status).toBe(404);
  });

  it("shows an organization's members its own usage, read-only", async () => {
    await setLimits(a.id, { custom_domains: 2 });
    // Any member reads it, a viewer too.
    const own = await call<OrganizationUsage>("GET", "/v1/usage", { cookie: viewer });
    expect(own.status).toBe(200);
    expect(own.body).toEqual(await usageOf(a.id));
    const other = await call<OrganizationUsage>("GET", "/v1/usage", { cookie: b.cookie });
    expect(other.body.limits.custom_domains).toBeNull();
    expect((await call("GET", "/v1/usage")).status).toBe(401);
    await setLimits(a.id, { custom_domains: null });
  });
});

describe("each limit, at the limit and one below", () => {
  it("events: through the API and a restore", async () => {
    await setLimits(a.id, { events: 2 });
    const second = await newEvent(a.cookie, "a-second");
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const third = await newEvent(a.cookie, "a-third");
    expect([third.status, third.body.error.code, third.body.error.limit]).toEqual([
      403,
      "limit_reached",
      "events",
    ]);
    // A bulk upsert is refused the same way.
    const bulk = await call<ApiError>("POST", "/v1/events/bulk", {
      cookie: a.cookie,
      body: {
        items: [
          {
            name: { en: "Fest" },
            slug: "a-bulk",
            perpetual: false,
            locales: { defaultLocale: "en", enabledLocales: ["en"] },
          },
        ],
      },
    });
    expect([bulk.status, bulk.body.error.limit]).toEqual([403, "events"]);
    // Deleted, it no longer counts; restored, it counts again.
    expect(
      (await s.request(`/v1/events/${second.body.id}`, { method: "DELETE", cookie: a.cookie }))
        .status,
    ).toBe(204);
    expect((await usageOf(a.id)).usage.events).toBe(1);
    expect((await newEvent(a.cookie, "a-fourth")).status).toBe(201);
    const restore = await call<ApiError>("POST", `/v1/events/${second.body.id}/restore`, {
      cookie: a.cookie,
    });
    expect([restore.status, restore.body.error.limit]).toEqual([403, "events"]);
    // The other organization has no limit.
    for (const slug of ["b-2", "b-3", "b-4"])
      expect((await newEvent(b.cookie, slug)).status).toBe(201);
    await setLimits(a.id, { events: null });
  });

  it("storage_bytes: uploads and imports, before the bytes are stored", async () => {
    const held = (await usageOf(a.id)).usage.storage_bytes;
    await setLimits(a.id, { storage_bytes: held + 100 });
    expect((await upload(a.cookie, 60)).status).toBe(201);
    // 40 bytes left: 41 do not fit, 40 do.
    const over = await upload(a.cookie, 41);
    expect(over.status).toBe(403);
    expect((await json<ApiError>(over)).error).toEqual({
      code: "limit_reached",
      limit: "storage_bytes",
    });
    const files = await owner.query("SELECT count(*)::int AS n FROM files WHERE org_id = $1", [
      a.id,
    ]);
    expect(files.rows[0].n).toBe(1);
    const imported = await call<ApiError>("POST", `/v1/imports?event=${a.eventId}`, {
      cookie: a.cookie,
      body: { content: `title\n${"y".repeat(60)}\n` },
    });
    expect([imported.status, imported.body.error?.limit]).toEqual([403, "storage_bytes"]);
    expect((await upload(a.cookie, 40)).status).toBe(201);
    expect((await usageOf(a.id)).usage.storage_bytes).toBe(held + 100);
    expect((await upload(a.cookie, 1)).status).toBe(403);
    expect((await upload(b.cookie, 500)).status).toBe(201);
    await setLimits(a.id, { storage_bytes: null });
    expect((await upload(a.cookie, 1)).status).toBe(201);
  });

  it("members: invitations and members, never the operator's owner invitations", async () => {
    // Room for one more.
    const n = (await usageOf(a.id)).usage.members;
    await setLimits(a.id, { members: n + 1 });
    const invite = (email: string, cookie = a.cookie) =>
      s.request("/api/auth/organization/invite-member", {
        method: "POST",
        cookie,
        json: { email, role: "editor", organizationId: a.id },
      });
    const first = await invite("one@limits.test");
    expect(first.status, await first.clone().text()).toBe(200);
    const second = await invite("two@limits.test");
    expect(second.status).toBe(403);
    expect(await second.json()).toMatchObject({ code: "limit_reached", limit: "members" });
    // Accepting a counted invitation adds nothing.
    const cookie = await s.signIn("one@limits.test");
    const mine = (
      await json<{ id: string; organizationId: string }[]>(
        await s.request("/api/auth/organization/list-user-invitations", { cookie }),
      )
    ).find((i) => i.organizationId === a.id)!;
    const accepted = await s.request("/api/auth/organization/accept-invitation", {
      method: "POST",
      cookie,
      json: { invitationId: mine.id },
    });
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect((await usageOf(a.id)).usage.members).toBe(n + 1);
    // A member added directly (Better Auth's server-only addMember) is refused too.
    await owner.query(
      "INSERT INTO users (id, name, email, email_verified) VALUES ('u-three', 'three', 'three@limits.test', true)",
    );
    await expect(
      s.auth.api.addMember({ body: { userId: "u-three", role: "member", organizationId: a.id } }),
    ).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { code: "limit_reached", limit: "members" },
    });
    // The operator may still invite an owner, who counts.
    const owners = await op("POST", `/v1/instance/organizations/${a.id}/owners`, {
      email: "boss@limits.test",
    });
    expect(owners.status).toBe(200);
    expect((await usageOf(a.id)).usage.members).toBe(n + 2);
    // The other organization invites freely.
    const other = await s.request("/api/auth/organization/invite-member", {
      method: "POST",
      cookie: b.cookie,
      json: { email: "two@limits.test", role: "editor", organizationId: b.id },
    });
    expect(other.status).toBe(200);
    await setLimits(a.id, { members: null });
    expect((await invite("two@limits.test")).status).toBe(200);
    await s.auth.api.addMember({
      body: { userId: "u-three", role: "member", organizationId: a.id },
    });
  });

  it("live_streams: per organization in this process, refused as live_full", async () => {
    await setLimits(a.id, { live_streams: 2 });
    const open = (edition: string) => s.request(`/v1/live?edition=${edition}`);
    const s1 = await open(a.editionId);
    const s2 = await open(a.editionId);
    expect([s1.status, s2.status]).toEqual([200, 200]);
    const s3 = await open(a.editionId);
    expect(s3.status).toBe(503);
    expect(await s3.json()).toEqual({ error: { code: "live_full" } });
    expect(Number(s3.headers.get("retry-after"))).toBeGreaterThanOrEqual(30);
    expect((await usageOf(a.id)).usage.live_streams).toBe(2);
    const other = await open(b.editionId);
    expect(other.status).toBe(200);
    // One closes: there is room again.
    await s1.body!.cancel();
    const s4 = await open(a.editionId);
    expect(s4.status).toBe(200);
    for (const r of [s2, s4, other]) await r.body!.cancel();
    expect((await usageOf(a.id)).usage.live_streams).toBe(0);
    await setLimits(a.id, { live_streams: null });
  });
});
