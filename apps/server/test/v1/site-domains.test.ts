/**
 * Website routing through the API: an event's hostnames, their verification from DNS
 * with a fake resolver, the limits, the public host lookup, the TLS `ask` endpoint and the job
 * that keeps checking.
 */
import {
  createKeyring,
  verificationToken,
  type DnsResolver,
  type SiteDomain,
} from "@openodeon/core";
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
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const MIN = 60_000;
const HOUR = 60 * MIN;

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
  it("start with the platform hostname: the slug, suffixed across the install", async () => {
    const [platform, ...rest] = await list();
    expect(rest).toEqual([]);
    expect(platform).toMatchObject({
      eventId,
      kind: "platform",
      hostname: "fest",
      host: `fest.${BASE}`,
      status: "verified",
      isPrimary: false,
      dns: null,
    });
    expect((await list(other.eventId, other.cookie))[0]).toMatchObject({ hostname: "fest-2" });
  });

  it("adding an apex or its www adds both, pending, with the records to create", async () => {
    const rows = await added("https://WWW.Example.com/tickets");
    expect(rows.map((r) => [r.hostname, r.status, r.isPrimary])).toEqual([
      ["www.example.com", "pending", false],
      ["example.com", "pending", false],
    ]);
    expect(rows[0]!.dns).toEqual({
      kind: "subdomain",
      records: [{ type: "CNAME", name: "www", value: `fest.${BASE}` }],
    });
    // No addresses configured: the apex takes those of the platform hostname.
    const token = verificationToken(SECRET, orgId, eventId, "example.com");
    expect(rows[1]!.dns).toEqual({
      kind: "apex",
      records: [
        { type: "A", name: "@", value: IPV4 },
        { type: "TXT", name: "_openodeon", value: `openodeon-site-verification=${token}` },
      ],
    });
    expect((await list()).map((r) => r.hostname)).toEqual([
      "fest",
      "example.com",
      "www.example.com",
    ]);
    // The partner of a name that is there is not added twice; the name itself is refused.
    await remove(rows[1]!.id);
    expect(await errorOf(await add("www.example.com"))).toMatchObject({ code: "hostname_exists" });
    expect((await added("example.com")).map((r) => r.hostname)).toEqual(["example.com"]);
    expect((await added("tickets.example.com")).map((r) => r.hostname)).toEqual([
      "tickets.example.com",
    ]);
  });

  it("refuses what is not a domain an organizer may connect", async () => {
    const res = await add(`other.${BASE}`);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toEqual({ code: "invalid_hostname", reason: "reserved" });
    expect((await add("x.example.com", "nope")).status).toBe(404);
    expect((await add("x.example.com", other.eventId)).status, "another organization's event").toBe(
      404,
    );
    expect((await list()).length).toBe(1);
  });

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

  it("removes a custom name at once, never the platform one", async () => {
    const [platform] = await list();
    const res = await remove(platform!.id);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toEqual({ code: "platform_domain" });
    const [row] = await added("tickets.example.com");
    expect((await remove(row!.id)).status).toBe(204);
    expect((await remove(row!.id)).status).toBe(404);
    expect((await remove("nope")).status).toBe(404);
    expect((await added("tickets.example.com")).length).toBe(1);
  });

  it("audits every change as site_domain.*", async () => {
    const [row] = await added("audit.example.com");
    pointAt("audit.example.com", "fest");
    await verified(row!.id);
    await post(row!.id, "primary");
    await remove(row!.id);
    const entries = await owner.query(
      `SELECT action, source, actor_user_id IS NOT NULL AS actor, summary FROM audit_log
       WHERE entity_type = 'site_domain' AND entity_id = $1 ORDER BY created_at, id`,
      [row!.id],
    );
    expect(entries.rows.map((r) => r.action)).toEqual([
      "site_domain.create",
      "site_domain.verify",
      "site_domain.primary",
      "site_domain.delete",
    ]);
    expect(entries.rows.every((r) => r.actor && r.source === "api")).toBe(true);
    expect(entries.rows[1].summary).toEqual({
      hostname: "audit.example.com",
      status: "verified",
      detail: null,
    });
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

  it("an apex verifies with the install's addresses and its TXT token", async () => {
    const rows = await added("example.com");
    const apex = rows.find((r) => r.hostname === "example.com")!;
    zone["A example.com"] = [IPV4];
    expect(await verified(apex.id)).toMatchObject({
      status: "pending",
      statusDetail: "txt_missing",
    });
    const txt = apex.dns!.records.find((r) => r.type === "TXT")!;
    // Another event's token proves nothing.
    zone["TXT _openodeon.example.com"] = [
      `openodeon-site-verification=${verificationToken(SECRET, other.orgId, other.eventId, "example.com")}`,
    ];
    expect(await verified(apex.id)).toMatchObject({ statusDetail: "txt_missing" });
    zone["TXT _openodeon.example.com"] = [txt.value];
    expect(await verified(apex.id)).toMatchObject({ status: "verified" });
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

  it("two events verifying the same name at once: one wins, the other is told it is taken", async () => {
    const [mine] = await added("race.example.com");
    const [theirs] = await added("race.example.com", other.eventId, other.cookie);
    // Both prove ownership (a TXT record each) and neither sees a holder before writing.
    zone["A race.example.com"] = [IPV4];
    zone["TXT _openodeon.race.example.com"] = [
      `openodeon-site-verification=${verificationToken(SECRET, orgId, eventId, "race.example.com")}`,
      `openodeon-site-verification=${verificationToken(SECRET, other.orgId, other.eventId, "race.example.com")}`,
    ];
    const [a, b] = await Promise.all([verified(mine!.id), verified(theirs!.id, other.cookie)]);
    expect([a.status, b.status].sort()).toEqual(["error", "verified"]);
    const loser = a.status === "error" ? a : b;
    expect(loser).toMatchObject({ statusDetail: "taken", verifiedAt: null });
  });

  it("only a verified name becomes primary, and there is one", async () => {
    const [one] = await added("one.example.com");
    const [two] = await added("two.example.com");
    const refused = await post(one!.id, "primary");
    expect(refused.status).toBe(409);
    expect(await errorOf(refused)).toEqual({ code: "not_verified" });
    pointAt("one.example.com", "fest");
    pointAt("two.example.com", "fest");
    await verified(one!.id);
    await verified(two!.id);
    expect(await json(await post(one!.id, "primary"))).toMatchObject({ isPrimary: true });
    expect(await json(await post(two!.id, "primary"))).toMatchObject({ isPrimary: true });
    expect((await list()).filter((r) => r.isPrimary).map((r) => r.hostname)).toEqual([
      "two.example.com",
    ]);
    const [platform] = await list();
    expect(await errorOf(await post(platform!.id, "primary"))).toEqual({ code: "platform_domain" });
  });
});

describe("limits", () => {
  const setDefault = (n: number) =>
    owner.query(
      `INSERT INTO instance_settings (key, value) VALUES ('limits.custom_domains', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(n)],
    );
  const override = (org: string, n: number) =>
    owner.query(
      `INSERT INTO organization_limits (org_id, key, value) VALUES ($1, 'custom_domains', $2)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value`,
      [org, n],
    );

  it("no limit by default; the install's default applies; a pair counts once", async () => {
    await added("a.example.com");
    await added("b.example.com");
    await owner.query("DELETE FROM site_domains WHERE kind = 'custom'");
    await setDefault(2);
    expect((await added("example.com")).length, "one pair").toBe(2);
    await added("tickets.example.com");
    const res = await add("more.example.com");
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toEqual({ code: "limit_reached", limit: "custom_domains" });
    // The limit is the organization's, over all its events.
    const second = await createEvent(cookie, "second");
    expect((await add("x.example.net", second)).status).toBe(403);
    // Removing a name makes room.
    const rows = await list();
    await remove(rows.find((r) => r.hostname === "tickets.example.com")!.id);
    expect((await add("x.example.net", second)).status).toBe(201);
    // The other organization has its own count.
    expect((await add("y.example.net", other.eventId, other.cookie)).status).toBe(201);
  });

  it("an organization's override wins over the default, both ways", async () => {
    await setDefault(1);
    await override(orgId, 3);
    for (const name of ["a.example.com", "b.example.com", "c.example.com"]) await added(name);
    expect((await add("d.example.com")).status).toBe(403);
    await override(other.orgId, 0);
    expect(await errorOf(await add("a.example.net", other.eventId, other.cookie))).toEqual({
      code: "limit_reached",
      limit: "custom_domains",
    });
  });

  it("an event holds at most 20 names whatever the limit", async () => {
    for (let i = 0; i < 19; i++) await added(`n${i}.example.com`);
    // A pair would make 21.
    expect(await errorOf(await add("example.org"))).toEqual({
      code: "limit_reached",
      limit: "event_domains",
    });
    await added("n19.example.com");
    expect((await add("n20.example.com")).status).toBe(403);
    expect((await list()).length).toBe(21);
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

  it("once an event has a primary name, every other name redirects to it", async () => {
    const [one] = await added("one.example.com");
    const [two] = await added("two.example.com");
    pointAt("one.example.com", "fest");
    pointAt("two.example.com", "fest");
    await verified(one!.id);
    await verified(two!.id);
    await post(one!.id, "primary");
    const primary = {
      eventId,
      canonicalHost: "one.example.com",
      customDomain: true,
      app: false,
      tickets: true,
      attribution: true,
    };
    expect(await json(await host("one.example.com"))).toEqual({ ...primary, redirect: false });
    expect(await json(await host("two.example.com"))).toEqual({ ...primary, redirect: true });
    expect(await json(await host(`fest.${BASE}`))).toEqual({ ...primary, redirect: true });
    // The other event is not touched.
    expect(await json(await host(`fest-2.${BASE}`))).toMatchObject({
      redirect: false,
      customDomain: false,
    });
  });

  it("a primary name in error stops being the redirect target until it verifies again", async () => {
    const [one] = await added("one.example.com");
    const [two] = await added("two.example.com");
    pointAt("one.example.com", "fest");
    pointAt("two.example.com", "fest");
    await verified(one!.id);
    await verified(two!.id);
    await post(one!.id, "primary");
    // What seven failed daily checks leave: still primary, still routing, in error.
    await owner.query(
      "UPDATE site_domains SET status = 'error', status_detail = 'dns_missing' WHERE id = $1",
      [one!.id],
    );
    const fallback = {
      eventId,
      canonicalHost: `fest.${BASE}`,
      redirect: false,
      customDomain: false,
      app: false,
      tickets: true,
      attribution: true,
    };
    expect(await json(await host("two.example.com"))).toEqual(fallback);
    expect(await json(await host(`fest.${BASE}`))).toEqual(fallback);
    // Visitors only reach the name itself if DNS still points here: it serves, not canonical.
    expect(await json(await host("one.example.com"))).toEqual(fallback);
    // It verifies again and is the address of the site once more.
    expect((await post(one!.id, "verify")).status).toBe(200);
    const primary = {
      eventId,
      canonicalHost: "one.example.com",
      customDomain: true,
      app: false,
      tickets: true,
      attribution: true,
    };
    expect(await json(await host("one.example.com"))).toEqual({ ...primary, redirect: false });
    expect(await json(await host("two.example.com"))).toEqual({ ...primary, redirect: true });
  });

  it("a name of one's own needs a published website; checking and removing one do not", async () => {
    const draft = await createEvent(cookie, "draft", false);
    const refused = await add("draft.example.com", draft);
    expect(refused.status).toBe(409);
    expect((await json<{ error: { code: string } }>(refused)).error.code).toBe(
      "site_not_published",
    );
    expect((await list(draft)).filter((d) => d.kind === "custom")).toEqual([]);

    // Connected while the site was live, then the site is taken offline.
    await publishSite(cookie, draft);
    const [row] = await added("draft.example.com", draft);
    pointAt("draft.example.com", "draft");
    const unpublished = await s.request(`/v1/site/unpublish?event=${draft}`, {
      method: "POST",
      cookie,
      json: {},
    });
    expect(unpublished.status, await unpublished.clone().text()).toBe(200);
    expect((await verified(row!.id)).status).toBe("verified");
    const primary = await post(row!.id, "primary");
    expect(primary.status).toBe(409);
    expect((await json<{ error: { code: string } }>(primary)).error.code).toBe(
      "site_not_published",
    );
    expect((await remove(row!.id)).status).toBe(204);
  });

  it("says whether the event has an app", async () => {
    expect(await json(await host(`fest.${BASE}`))).toMatchObject({ app: false });
    const patch = (body: unknown) =>
      s.request(`/v1/app-identity?event=${eventId}`, { method: "PATCH", cookie, json: body });
    expect((await patch({ androidApplicationId: "org.example.fest" })).status).toBe(200);
    expect(await json(await host(`fest.${BASE}`))).toMatchObject({ app: true });
    expect(await json(await host(`fest-2.${BASE}`))).toMatchObject({ app: false });
    expect((await patch({ androidApplicationId: null })).status).toBe(200);
    expect(await json(await host(`fest.${BASE}`))).toMatchObject({ app: false });
  });

  it("knows nothing else", async () => {
    for (const name of [
      "unknown.example.com",
      `nope.${BASE}`,
      `a.fest.${BASE}`,
      BASE,
      "fest",
      "",
      "x".repeat(300),
    ]) {
      expect((await host(name)).status, name).toBe(404);
    }
    expect((await s.request("/v1/site/host")).status).toBe(400);
    // A deleted event's names route nowhere.
    const gone = await createEvent(cookie, "gone");
    expect((await host(`gone.${BASE}`)).status).toBe(200);
    await s.request(`/v1/events/${gone}`, { method: "DELETE", cookie });
    expect((await host(`gone.${BASE}`)).status).toBe(404);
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

describe("scheduled checks", () => {
  const jobsOf = async (id: string) =>
    (
      await owner.query(
        `SELECT j.run_at, j.payload FROM graphile_worker._private_jobs j
         WHERE j.key = $1 ORDER BY j.run_at`,
        [`site_domains.check:${id}`],
      )
    ).rows as {
      run_at: Date;
      payload: { orgId: string; data: { domainId: string; since: string } };
    }[];

  /** Runs the waiting check of a domain as the worker would, at the clock's time. */
  async function runCheck(id: string) {
    const [job] = await jobsOf(id);
    expect(job, "a check is scheduled").toBeDefined();
    expect(job!.run_at.getTime()).toBeLessThanOrEqual(clock.getTime());
    await owner.query("DELETE FROM graphile_worker._private_jobs WHERE key = $1", [
      `site_domains.check:${id}`,
    ]);
    await s.jobs.taskList["site_domains.check"]!(job!.payload, {
      job: { id: "1", attempts: 1, max_attempts: 25 },
      abortSignal: new AbortController().signal,
    } as never);
  }
  const rowOf = async (id: string) =>
    (
      await owner.query("SELECT status, status_detail, failures FROM site_domains WHERE id = $1", [
        id,
      ])
    ).rows[0] as { status: string; status_detail: string | null; failures: number };
  const nextAt = async (id: string) => (await jobsOf(id))[0]?.run_at.toISOString();
  const at = (ms: number, from: Date) => new Date(from.getTime() + ms).toISOString();

  it("a pending name: every minute for ten minutes, then every ten, then dns_timeout at 72 hours", async () => {
    const start = clock;
    const [row] = await added("slow.example.com");
    const id = row!.id;
    const [first] = await jobsOf(id);
    expect(first!.run_at.toISOString()).toBe(start.toISOString());
    expect(first!.payload).toMatchObject({
      orgId,
      data: { domainId: id, since: start.toISOString() },
    });
    await runCheck(id);
    expect(await rowOf(id)).toMatchObject({ status: "pending", status_detail: "dns_missing" });
    expect(await nextAt(id)).toBe(at(MIN, start));
    advance(9 * MIN);
    await runCheck(id);
    expect(await nextAt(id)).toBe(at(10 * MIN, start));
    advance(MIN);
    await runCheck(id);
    expect(await nextAt(id)).toBe(at(20 * MIN, start));
    advance(72 * HOUR - 20 * MIN);
    await owner.query("UPDATE graphile_worker._private_jobs SET run_at = $1", [clock]);
    await runCheck(id);
    expect(await nextAt(id), "the last check").toBe(at(72 * HOUR, start));
    advance(10 * MIN);
    await runCheck(id);
    expect(await rowOf(id)).toMatchObject({ status: "error", status_detail: "dns_timeout" });
    expect(await jobsOf(id)).toEqual([]);

    // Until someone asks again: the checks start over.
    const again = clock;
    expect(await verified(id)).toMatchObject({ status: "pending", statusDetail: "dns_missing" });
    expect(await nextAt(id)).toBe(at(MIN, again));
    const [job] = await jobsOf(id);
    expect(job!.payload.data.since).toBe(again.toISOString());
  });

  it("a verified name: daily; seven failed days turn it error, and it keeps routing", async () => {
    const [row] = await added("daily.example.com");
    const id = row!.id;
    pointAt("daily.example.com", "fest");
    await runCheck(id);
    expect(await rowOf(id)).toMatchObject({ status: "verified", failures: 0 });
    expect(await nextAt(id)).toBe(at(24 * HOUR, clock));
    delete zone["CNAME daily.example.com"];
    delete zone["A daily.example.com"];
    for (let day = 1; day <= 6; day++) {
      advance(24 * HOUR);
      await runCheck(id);
      expect(await rowOf(id)).toMatchObject({
        status: "verified",
        status_detail: "dns_missing",
        failures: day,
      });
    }
    // A check the organizer asks for does not count as a day.
    await verified(id);
    expect(await rowOf(id)).toMatchObject({ status: "verified", failures: 6 });
    // One good day starts the count again.
    pointAt("daily.example.com", "fest");
    advance(24 * HOUR);
    await runCheck(id);
    expect(await rowOf(id)).toMatchObject({ status: "verified", status_detail: null, failures: 0 });
    delete zone["CNAME daily.example.com"];
    delete zone["A daily.example.com"];
    for (let day = 1; day <= 7; day++) {
      advance(24 * HOUR);
      await runCheck(id);
    }
    expect(await rowOf(id)).toMatchObject({
      status: "error",
      status_detail: "dns_missing",
      failures: 7,
    });
    expect(await nextAt(id), "still checked daily").toBe(at(24 * HOUR, clock));
    // Visitors only arrive if DNS still points here, so it routes; it gets no new certificate.
    expect((await host("daily.example.com")).status).toBe(200);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    try {
      expect((await ask("daily.example.com")).status).toBe(404);
    } finally {
      now.mockRestore();
    }
    // And another event still cannot take it.
    const [theirs] = await added("daily.example.com", other.eventId, other.cookie);
    expect(await verified(theirs!.id, other.cookie)).toMatchObject({ statusDetail: "taken" });
    // DNS comes back: verified again.
    pointAt("daily.example.com", "fest");
    advance(24 * HOUR);
    await runCheck(id);
    expect(await rowOf(id)).toMatchObject({ status: "verified", failures: 0 });
  });

  it("a removed name ends its checks; a name that lost is not checked again", async () => {
    const [row] = await added("gone.example.com");
    await remove(row!.id);
    await runCheck(row!.id);
    expect(await jobsOf(row!.id)).toEqual([]);

    const [mine] = await added("lost.example.com");
    const [theirs] = await added("lost.example.com", other.eventId, other.cookie);
    pointAt("lost.example.com", "fest-2");
    await verified(theirs!.id, other.cookie);
    await runCheck(mine!.id);
    expect(await rowOf(mine!.id)).toMatchObject({ status: "error", status_detail: "taken" });
    expect(await jobsOf(mine!.id)).toEqual([]);
  });
});
