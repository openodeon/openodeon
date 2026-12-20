/**
 * Website routing through the API: who manages an event's hostnames, their verification from DNS
 * with a fake resolver, the public host lookup and the TLS `ask` endpoint.
 */
import { createKeyring, type DnsResolver, type SiteDomain } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testServer } from "../helpers.ts";
import { json } from "./helpers.ts";

const BASE = "sites.odeon.test";
const SECRET = "site-secret-site-secret-site-secret-0123";
const IPV4 = "203.0.113.7";

/** The zone the fake resolver answers from: `"<type> <name>"` to its records. */
let zone: Record<string, string[]> = {};
const lookup = (type: string) => async (name: string) => zone[`${type} ${name}`] ?? [];
const resolver: DnsResolver = {
  cname: lookup("CNAME"),
  a: lookup("A"),
  aaaa: lookup("AAAA"),
  txt: lookup("TXT"),
};
let clock = new Date("2026-11-12T10:00:00.000Z");

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let cookie: string;
let orgId: string;
let eventId: string;
let other: { cookie: string; orgId: string; eventId: string };

const EVENT = {
  name: { en: "Fest" },
  timeZone: "Europe/Paris",
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en"] },
};

/** An event, its website published unless `publish` is false: a name of one's own needs it. */
async function createEvent(as: string, slug: string, publish = true): Promise<string> {
  const res = await s.request("/v1/events", {
    method: "POST",
    cookie: as,
    json: { slug, ...EVENT },
  });
  expect(res.status, await res.clone().text()).toBe(201);
  const id = (await json<{ id: string }>(res)).id;
  if (publish) await publishSite(as, id);
  return id;
}

async function publishSite(as: string, event: string): Promise<void> {
  const page = await json<{ id: string }>(
    await s.request(`/v1/pages?event=${event}`, {
      method: "POST",
      cookie: as,
      json: { slug: { en: "home" }, title: { en: "Home" }, status: "published" },
    }),
  );
  for (const [method, path, body] of [
    ["PATCH", `/v1/site?event=${event}`, { title: { en: "Fest" }, homePageId: page.id }],
    ["POST", `/v1/site/publish?event=${event}`, {}],
  ] as const) {
    const res = await s.request(path, { method, cookie: as, json: body });
    expect(res.status, await res.clone().text()).toBe(200);
  }
}

const list = async (event = eventId, as = cookie) =>
  (
    await json<{ items: SiteDomain[] }>(
      await s.request(`/v1/site-domains?event=${event}`, { cookie: as }),
    )
  ).items;
const add = (hostname: string, event = eventId, as = cookie) =>
  s.request(`/v1/site-domains?event=${event}`, { method: "POST", cookie: as, json: { hostname } });
async function added(hostname: string, event = eventId, as = cookie): Promise<SiteDomain[]> {
  const res = await add(hostname, event, as);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await json<{ items: SiteDomain[] }>(res)).items;
}
const post = (id: string, action: "verify" | "primary", as = cookie) =>
  s.request(`/v1/site-domains/${id}/${action}`, { method: "POST", cookie: as });
async function verified(id: string, as = cookie): Promise<SiteDomain> {
  const res = await post(id, "verify", as);
  expect(res.status, await res.clone().text()).toBe(200);
  return json<SiteDomain>(res);
}
const remove = (id: string, as = cookie) =>
  s.request(`/v1/site-domains/${id}`, { method: "DELETE", cookie: as });
const errorOf = async (res: Response) =>
  (await json<{ error: Record<string, unknown> }>(res)).error;
const host = (name: string) => s.request(`/v1/site/host?name=${encodeURIComponent(name)}`);
const ask = (domain: string) => s.request(`/internal/tls/ask?domain=${domain}`);

/** DNS that verifies a subdomain: a CNAME to the event's platform hostname. */
const pointAt = (hostname: string, label: string) => {
  zone[`CNAME ${hostname}`] = [`${label}.${BASE}`];
  zone[`A ${hostname}`] = [IPV4];
};

/** Removes every custom name of both organizations, and the jobs that check them. */
async function reset() {
  await owner.query("DELETE FROM site_domains WHERE kind = 'custom'");
  await owner.query("DELETE FROM graphile_worker._private_jobs");
  await owner.query("DELETE FROM organization_limits");
  await owner.query("DELETE FROM instance_settings WHERE key = 'limits.custom_domains'");
  zone = { [`A fest.${BASE}`]: [IPV4], [`A fest-2.${BASE}`]: [IPV4] };
}

beforeAll(async () => {
  s = await testServer(undefined, {
    site: {
      baseDomain: BASE,
      apiHost: "api.odeon.test",
      ipv4: [],
      ipv6: [],
      keys: createKeyring(SECRET),
      resolver,
      now: () => clock,
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@domains.test");
  orgId = await s.createOrg(cookie, "domains-a");
  eventId = await createEvent(cookie, "fest");
  const b = await s.signIn("owner@other.test");
  const orgB = await s.createOrg(b, "domains-b");
  other = { cookie: b, orgId: orgB, eventId: await createEvent(b, "fest") };
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});
beforeEach(reset);

describe("an event's hostnames", () => {
  it("needs settings:manage, and one organization never sees another's names", async () => {
    const [mine] = await added("tickets.example.com");
    const editor = await s.memberWithRole("editor@domains.test", orgId, "editor");
    for (const res of [
      await s.request(`/v1/site-domains?event=${eventId}`, { cookie: editor }),
      await add("x.example.com", eventId, editor),
      await post(mine!.id, "verify", editor),
      await post(mine!.id, "primary", editor),
      await remove(mine!.id, editor),
    ]) {
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toMatchObject({
        code: "forbidden",
        permission: "settings:manage",
      });
    }
    expect((await s.request(`/v1/site-domains?event=${eventId}`)).status).toBe(401);
    // The other organization: the event and the name do not exist for it.
    expect(
      (await s.request(`/v1/site-domains?event=${eventId}`, { cookie: other.cookie })).status,
    ).toBe(404);
    for (const res of [
      await post(mine!.id, "verify", other.cookie),
      await post(mine!.id, "primary", other.cookie),
      await remove(mine!.id, other.cookie),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await list(other.eventId, other.cookie)).map((r) => r.hostname)).toEqual(["fest-2"]);
    expect((await list()).map((r) => r.hostname)).toContain("tickets.example.com");
  });
});

describe("verification", () => {
  it("a CNAME to the platform hostname verifies a subdomain", async () => {
    const [row] = await added("tickets.example.com");
    expect(await verified(row!.id)).toMatchObject({
      status: "pending",
      statusDetail: "dns_missing",
      verifiedAt: null,
      checkedAt: clock.toISOString(),
    });
    zone["CNAME tickets.example.com"] = ["elsewhere.example.net"];
    zone["A tickets.example.com"] = ["198.51.100.1"];
    expect(await verified(row!.id)).toMatchObject({
      status: "pending",
      statusDetail: "dns_mismatch",
    });
    pointAt("tickets.example.com", "fest");
    expect(await verified(row!.id)).toMatchObject({
      status: "verified",
      statusDetail: null,
      verifiedAt: clock.toISOString(),
    });
    const [platform] = await list();
    expect(await errorOf(await post(platform!.id, "verify"))).toEqual({ code: "platform_domain" });
  });

  it("several organizations may hold a name as pending; the first to verify gets it", async () => {
    const [mine] = await added("shared.example.com");
    const [theirs] = await added("shared.example.com", other.eventId, other.cookie);
    expect([mine!.status, theirs!.status]).toEqual(["pending", "pending"]);
    pointAt("shared.example.com", "fest-2");
    expect(await verified(theirs!.id, other.cookie)).toMatchObject({ status: "verified" });
    // Whatever DNS says now, the name is taken.
    pointAt("shared.example.com", "fest");
    expect(await verified(mine!.id)).toMatchObject({
      status: "error",
      statusDetail: "taken",
      verifiedAt: null,
    });
    expect(await json(await host("shared.example.com"))).toMatchObject({ eventId: other.eventId });
    // The holder removes it: the name is free at once.
    await remove(theirs!.id, other.cookie);
    expect(await verified(mine!.id)).toMatchObject({ status: "verified", statusDetail: null });
  });
});

describe("GET /v1/site/host", () => {
  it("answers the event of a platform hostname and of a verified custom name", async () => {
    const res = await host(`Fest.${BASE}`);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      eventId,
      canonicalHost: `fest.${BASE}`,
      redirect: false,
      customDomain: false,
      app: false,
      tickets: true,
      attribution: true,
    });
    expect(await json(await host(`fest-2.${BASE}:8443`))).toMatchObject({ eventId: other.eventId });

    const [row] = await added("tickets.example.com");
    const pending = await host("tickets.example.com");
    expect(pending.status).toBe(404);
    expect(await errorOf(pending)).toEqual({ code: "host_not_found" });
    pointAt("tickets.example.com", "fest");
    await verified(row!.id);
    // Verified and not primary: the site shows, with the platform hostname as canonical.
    expect(await json(await host("tickets.example.com"))).toEqual({
      eventId,
      canonicalHost: `fest.${BASE}`,
      redirect: false,
      customDomain: false,
      app: false,
      tickets: true,
      attribution: true,
    });
  });
});

describe("GET /internal/tls/ask", () => {
  it("allows the API host, platform hostnames and verified custom names, nothing else", async () => {
    const [row] = await added("tls.example.com");
    expect((await ask("api.odeon.test")).status).toBe(200);
    expect((await ask(`fest.${BASE}`)).status).toBe(200);
    for (const name of ["tls.example.com", "unknown.example.com", `nope.${BASE}`, BASE, ""]) {
      expect((await ask(name)).status, name).toBe(404);
    }
    expect((await s.request("/internal/tls/ask")).status).toBe(404);
    // Never under /v1, where the proxy forwards from outside.
    expect((await s.request("/v1/internal/tls/ask?domain=api.odeon.test")).status).toBe(404);

    const now = vi.spyOn(Date, "now");
    try {
      const t0 = Date.now();
      pointAt("tls.example.com", "fest");
      await verified(row!.id);
      // The refusal is kept for 30 seconds in the process.
      now.mockReturnValue(t0 + 29_000);
      expect((await ask("tls.example.com")).status).toBe(404);
      now.mockReturnValue(t0 + 31_000);
      expect((await ask("TLS.example.com")).status).toBe(200);
      // And so is the answer, after the name is gone.
      await remove(row!.id);
      now.mockReturnValue(t0 + 60_000);
      expect((await ask("tls.example.com")).status).toBe(200);
      now.mockReturnValue(t0 + 62_000);
      expect((await ask("tls.example.com")).status).toBe(404);
    } finally {
      now.mockRestore();
    }
  });
});
