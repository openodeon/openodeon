/**
 * App preview links: a signed token that opens the draft app of one event in openodeon Go without
 * an account. Who may make one, the draft snapshot it reads, and the refusal of a forged or an
 * expired token.
 */
import { createHash } from "node:crypto";
import { createKeyring, previewToken } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LiveHub } from "../../src/live/hub.ts";
import { createLogger } from "../../src/log.ts";
import { BASE_URL, testServer } from "../helpers.ts";

const SECRET = "app-preview-links-test-secret-0123456789abcdef";
const SITE_URL = "http://localhost:3001";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let hub: LiveHub;
let owner: pg.Pool;
let cookie = "";
let orgId = "";
let eventId = "";
const roles: Record<string, string> = {};

async function call(method: string, path: string, body?: unknown, as: string = cookie) {
  const res = await s.request(path, { method, cookie: as, json: body });
  const text = await res.text();
  const isJson = res.headers.get("content-type")?.includes("json");
  return { status: res.status, headers: res.headers, text, body: isJson ? JSON.parse(text) : null };
}
async function ok(method: string, path: string, body?: unknown, as = cookie) {
  const r = await call(method, path, body, as);
  expect(r.status, `${method} ${path} ${r.text}`).toBeLessThan(300);
  return r.body;
}
const links = (event = eventId) => `/v1/app/preview-links?event=${event}`;
async function draft(query: string, headers: Record<string, string> = {}) {
  const res = await s.request(`/v1/app/draft?${query}`, { headers });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

beforeAll(async () => {
  hub = new LiveHub({
    log: createLogger(() => {}),
    maxSubscribers: 10,
    debounceMs: 10,
    statsIntervalMs: 0,
  });
  s = await testServer(undefined, {
    // The secret preview links are signed with is the auth secret.
    config: { authSecret: SECRET, site: { url: SITE_URL } },
    live: hub,
    site: {
      baseDomain: null,
      apiHost: "localhost",
      ipv4: [],
      ipv6: [],
      keys: createKeyring("k".repeat(32)),
      resolver: {
        cname: async () => [],
        a: async () => [],
        aaaa: async () => [],
        txt: async () => [],
      },
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@go.test");
  orgId = await s.createOrg(cookie, "go-org");
  eventId = (
    await ok("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "go-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id as string;
  for (const role of ["editor", "viewer", "translator"]) {
    roles[role] = await s.memberWithRole(`${role}@go.test`, orgId, role);
  }
});
afterAll(async () => {
  hub?.close();
  await owner?.end();
  await s?.close();
});

describe("POST /v1/app/preview-links", () => {
  it("needs app:write and is audited without the token", async () => {
    for (const role of ["viewer", "translator"]) {
      const r = await call("POST", links(), {}, roles[role]);
      expect(r.status, role).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", permission: "app:write" });
    }
    expect((await call("POST", links(), {}, "")).status).toBe(401);
    const link = await ok("POST", links(), {}, roles.editor);
    const audit = await owner.query(
      `SELECT entity_type, summary FROM audit_log WHERE action = 'app.preview_link'
       ORDER BY created_at DESC LIMIT 1`,
    );
    expect(audit.rows[0]).toEqual({
      entity_type: "app",
      // An editor holds no tickets:write: the draft carries no test checkout.
      summary: { eventId, expiresAt: link.expiresAt, testTickets: false },
    });
    expect(link.token.split(".")).toHaveLength(3);
    expect(JSON.stringify(audit.rows)).not.toContain(link.token.split(".")[2]);
    const unknown = await call("POST", links("00000000-0000-4000-8000-00000000dead"), {});
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("event_not_found");
  });
});

describe("GET /v1/app/draft", () => {
  it("returns the draft as canonical JSON named by its sha256, without a session", async () => {
    const { token } = await ok("POST", links(), {});
    const res = await draft(`token=${token}`);
    expect(res.status, res.text).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const name = createHash("sha256").update(res.text).digest("hex");
    expect(res.headers.get("etag")).toBe(`"${name}"`);
    const body = JSON.parse(res.text);
    expect(body).toEqual(await ok("GET", `/v1/app/preview?event=${eventId}`));
    expect(body.event.id).toBe(eventId);

    const same = await draft(`token=${token}`, { "if-none-match": `"${name}"` });
    expect(same.status).toBe(304);
    expect(same.text).toBe("");

    const fr = await draft(`token=${token}&locale=fr`);
    expect(JSON.parse(fr.text).locale).toBe("fr");
    // Where the forms' pages are, as a published app snapshot has it: without it the apps show
    // no form block and no form link.
    expect(body.event.formsUrl).toBe(`${SITE_URL}/form/${eventId}`);
    expect(JSON.parse(fr.text).event.formsUrl).toBe(`${SITE_URL}/form/${eventId}/fr`);
    // The app link to the app's home, which openodeon Go shares items on: the same in every locale.
    expect(body.event.appLinkUrl).toBe(`${BASE_URL}/app/${eventId}`);
    expect(JSON.parse(fr.text).event.appLinkUrl).toBe(`${BASE_URL}/app/${eventId}`);
    expect((await draft(`token=${token}&locale=not_a_locale`)).status).toBe(400);
  });

  it("answers 401 for a token it did not sign and 410 for an expired one", async () => {
    const { token } = await ok("POST", links(), {});
    const [event, expiry, signature] = token.split(".") as [string, string, string];
    for (const bad of [
      "nope",
      `${event}.${Number(expiry) + 1}.${signature}`,
      `${event}.${expiry}.${signature.slice(0, -2)}AA`,
      previewToken("another-secret-another-secret-0123456789", event, Number(expiry), "app"),
      // A link to the draft website does not open the draft app.
      previewToken(SECRET, event, Number(expiry), "site"),
    ]) {
      const res = await draft(`token=${encodeURIComponent(bad)}`, {
        // A refused token is refused before the capabilities are looked at.
        "x-odeon-client": `ios/1.0.0 (build 1; proto 1; caps ${"0".repeat(64)})`,
      });
      expect(res.status, bad).toBe(401);
      expect(JSON.parse(res.text)).toEqual({ error: { code: "preview_token_invalid" } });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    // And the other way round: an app link does not open the draft website.
    const site = await s.request(`/v1/site/draft?token=${token}`);
    expect(site.status).toBe(401);
    const past = previewToken(SECRET, eventId, Math.floor(Date.now() / 1000) - 1, "app");
    const expired = await draft(`token=${past}`);
    expect(expired.status).toBe(410);
    expect(JSON.parse(expired.text)).toEqual({ error: { code: "preview_token_expired" } });
  });
});
