/**
 * App links, on an install with a base domain: the page on an iPhone, the organizer's strings
 * escaped, the iOS association file, and the App Store tap with the first launch's claim.
 */
import { createKeyring, type DnsResolver } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testServer } from "../helpers.ts";
import { json } from "./helpers.ts";

const BASE = "sites.odeon.test";
const HOST = `fest.${BASE}`;
const API = "api.odeon.test";
const SECRET = "app-links-secret-app-links-secret-0123";
const ASC = "1234567890";
const SESSION = "0b7c1f2e-3a4b-4c5d-8e9f-a0b1c2d3e4f5";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const resolver: DnsResolver = {
  cname: async () => [],
  a: async () => [],
  aaaa: async () => [],
  txt: async () => [],
};

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let cookie: string;
let eventId: string;

/** A request to the app as a browser on `host` makes it. */
function visit(
  host: string,
  path: string,
  o: { ua?: string; lang?: string; from?: string; form?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { "user-agent": o.ua ?? DESKTOP };
  if (o.lang) headers["accept-language"] = o.lang;
  if (o.from) headers["x-forwarded-for"] = o.from;
  if (o.form) headers["content-type"] = "application/x-www-form-urlencoded";
  return s.app.request(`https://${host}${path}`, {
    method: o.form ? "POST" : "GET",
    headers,
    ...(o.form ? { body: new URLSearchParams(o.form).toString() } : {}),
  });
}
const page = async (path: string, o: Parameters<typeof visit>[2] = {}) => {
  const res = await visit(HOST, path, o);
  expect(res.status, path).toBe(200);
  return { res, html: await res.text() };
};
const patch = (body: unknown, event = eventId) =>
  s.request(`/v1/app-identity?event=${event}`, { method: "PATCH", cookie, json: body });
async function patched(body: unknown, event = eventId) {
  const res = await patch(body, event);
  expect(res.status, await res.clone().text()).toBe(200);
  return json<Record<string, any>>(res);
}
const claim = (from: string, event = eventId) =>
  s.request(`/v1/app/link-claim?event=${event}`, {
    method: "POST",
    json: {},
    headers: { "x-forwarded-for": from },
  });
async function claimed(from: string, event = eventId): Promise<string | null> {
  const res = await claim(from, event);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await json<{ link: string | null }>(res)).link;
}
const taps = async () =>
  (await owner.query("SELECT target, address_hash FROM app_link_taps ORDER BY created_at")).rows;

const FULL = {
  iosBundleId: "org.example.fest",
  appleTeamId: "ABCDE12345",
  ascAppId: ASC,
  iosStoreListed: true,
  androidApplicationId: "org.example.fest.android",
  androidStoreListed: true,
  urlScheme: "fest",
  displayName: { en: "Fest", fr: "Fête" },
};

/**
 * What an event's domain answers a build's probe of `/_/api`: this server, through a proxy that
 * strips the prefix.
 */
const apiFetch = async (url: string, init: RequestInit): Promise<Response> => {
  const u = new URL(url);
  return s.request(`${u.pathname.replace(/^\/_\/api/, "")}${u.search}`, {
    headers: init.headers as Record<string, string>,
  });
};

beforeAll(async () => {
  s = await testServer(undefined, {
    apiFetch,
    site: {
      baseDomain: BASE,
      apiHost: API,
      ipv4: [],
      ipv6: [],
      keys: createKeyring(SECRET),
      resolver,
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@links.test");
  await s.createOrg(cookie, "links");
  const res = await s.request("/v1/events", {
    method: "POST",
    cookie,
    json: {
      name: { en: "Fest" },
      slug: "fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    },
  });
  expect(res.status).toBe(201);
  eventId = (await json<{ id: string }>(res)).id;
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the page", () => {
  beforeAll(async () => {
    await patched(FULL);
  });

  it("on an iPhone opens the app by its scheme, offers the App Store as a form and carries Safari's banner", async () => {
    const { res, html } = await page(`/app/session/${SESSION}`, { ua: IPHONE });
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'self' https://apps.apple.com");
    expect(csp).not.toContain("script-src");
    expect(html).not.toContain("<script");
    expect(html).toContain("<h1>Fest</h1>");
    expect(html).toContain(`href="fest://session/${SESSION}"`);
    expect(html).toContain('action="/app/store/ios"');
    expect(html).toContain(`name="target" value="session/${SESSION}"`);
    expect(html).toContain(
      `<meta name="apple-itunes-app" content="app-id=${ASC}, app-argument=https://${HOST}/app/session/${SESSION}">`,
    );
    expect(html).not.toContain("intent://");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("play.google.com");
    expect(html).not.toContain("x-safari-https");
  });

  it("escapes the organizer's strings", async () => {
    await patched({ displayName: { en: `<script>"'&x`, fr: "Fête" } });
    try {
      const { html } = await page("/app", { ua: IPHONE });
      expect(html).toContain("<title>&lt;script&gt;&quot;&#39;&amp;x</title>");
      expect(html).toContain("<h1>&lt;script&gt;&quot;&#39;&amp;x</h1>");
      expect(html).not.toContain("<script>");
    } finally {
      await patched({ displayName: FULL.displayName });
    }
  });
});

describe("the association files", () => {
  it("claim /app for the iOS app, and 404 without a team or a bundle id", async () => {
    const res = await visit(HOST, "/.well-known/apple-app-site-association");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({
      applinks: {
        details: [
          {
            appIDs: ["ABCDE12345.org.example.fest"],
            components: [{ "/": "/app" }, { "/": "/app/*" }],
          },
        ],
      },
    });
    await patched({ appleTeamId: null });
    try {
      expect((await visit(HOST, "/.well-known/apple-app-site-association")).status).toBe(404);
    } finally {
      await patched({ appleTeamId: "ABCDE12345" });
    }
  });
});

describe("a tap on the App Store button and the first launch's claim", () => {
  beforeEach(async () => {
    await owner.query("DELETE FROM app_link_taps");
  });
  const tap = (target: string, from: string, host = HOST) =>
    visit(host, "/app/store/ios", { ua: IPHONE, from, form: { target } });

  it("notes the target under a hash of the address, sends the browser to the store, and is claimed once", async () => {
    const res = await tap(`session/${SESSION}`, "203.0.113.5");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://apps.apple.com/app/id${ASC}`);
    const rows = await taps();
    expect(rows).toEqual([
      { target: `session/${SESSION}`, address_hash: expect.stringMatching(/^[0-9a-f]{64}$/) },
    ]);
    expect(JSON.stringify(rows)).not.toContain("203.0.113");
    // Another address claims nothing; the tapping one gets the target, then nothing.
    expect(await claimed("203.0.113.6")).toBeNull();
    expect(await claimed("203.0.113.5")).toBe(`session/${SESSION}`);
    expect(await taps()).toEqual([]);
    expect(await claimed("203.0.113.5")).toBeNull();
  });
});
