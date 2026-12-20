/**
 * Per-organization limits: events, storage_bytes and members, each enforced at the limit and one
 * below.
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
  await s.signIn("operator@limits.test");
  await s.makeInstanceAdmin("operator@limits.test");
});
afterAll(async () => {
  hub?.close();
  await owner?.end();
  await s?.close();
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
});
