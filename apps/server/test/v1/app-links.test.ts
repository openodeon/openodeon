/**
 * App links: the identity's store marks and certificate fingerprints, the address a
 * build freezes, the page per platform and state, the association files, the App Store tap and
 * the first launch's claim, the switch that turns matching off, and the job that forgets taps.
 * Most of it on an install with a base domain; the API host form at the end, on one without.
 */
import {
  createAppLinkService,
  createKeyring,
  seedFixtures,
  type DnsResolver,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import { buildManifestSchema } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appLinksCleanupTask } from "../../src/jobs/tasks/app-links.ts";
import { testServer } from "../helpers.ts";
import { feedSettled, json } from "./helpers.ts";

const BASE = "sites.odeon.test";
const HOST = `fest.${BASE}`;
const API = "api.odeon.test";
const SECRET = "app-links-secret-app-links-secret-0123";
const ADMIN = { "x-odeon-client": "admin/0.0.0" };
const ASC = "1234567890";
const FP_A = Array.from({ length: 32 }, (_, i) =>
  i.toString(16).padStart(2, "0").toUpperCase(),
).join(":");
const FP_B = Array.from({ length: 32 }, () => "AB").join(":");
const SESSION = "0b7c1f2e-3a4b-4c5d-8e9f-a0b1c2d3e4f5";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const INSTAGRAM =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0 (iPhone15,2; iOS 18_5; en_US)";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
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
let orgId: string;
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
/** A custom name of the event, as DNS checks leave it. `error`: verified once, failing since. */
const domain = (
  hostname: string,
  o: { primary?: boolean; verified?: boolean; error?: boolean; at?: Date } = {},
  ev = eventId,
) =>
  owner.query(
    `INSERT INTO site_domains (org_id, event_id, kind, hostname, status, status_detail,
        verified_at, is_primary, created_at)
      VALUES ($1, $2, 'custom', $3, $4, $5, $6, $7, $8)`,
    [
      orgId,
      ev,
      hostname,
      o.verified === false ? "pending" : o.error ? "error" : "verified",
      o.error ? "dns_missing" : null,
      o.verified === false ? null : new Date(),
      o.primary ?? false,
      o.at ?? new Date(),
    ],
  );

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
 * What an event's domain answers a build's probe of `/_/api`: this server through a
 * proxy that strips the prefix, nothing (DNS), the site's 404, or another install's pointer.
 */
let domainAnswers: "proxy" | "down" | "site" | "elsewhere" = "proxy";
const apiFetch = async (url: string, init: RequestInit): Promise<Response> => {
  const u = new URL(url);
  if (domainAnswers === "down") {
    throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
  }
  if (domainAnswers === "site") return new Response("not found", { status: 404 });
  if (domainAnswers === "elsewhere") {
    return Response.json({ name: "a".repeat(64), proto: 1, apiUrl: "https://other.example" });
  }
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
  orgId = await s.createOrg(cookie, "links");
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

describe("the app identity", () => {
  it("answers no link while the event has no app, and 404 on its hosts", async () => {
    const identity = await json<Record<string, any>>(
      await s.request(`/v1/app-identity?event=${eventId}`, { cookie }),
    );
    expect(identity).toMatchObject({
      iosStoreListed: false,
      androidStoreListed: false,
      androidCertFingerprints: [],
      appLink: { url: null, hosts: [HOST], path: "/app", claimed: { ios: null, android: null } },
    });
    for (const path of [
      "/app",
      "/app/session/abc",
      "/.well-known/apple-app-site-association",
      "/.well-known/assetlinks.json",
    ]) {
      expect((await visit(HOST, path)).status, path).toBe(404);
    }
    expect(await json(await s.request(`/v1/site/host?name=${HOST}`))).toMatchObject({ app: false });
  });

  it("marks a store listed only with its id, and clearing the id clears the mark", async () => {
    expect(await json(await patch({ iosStoreListed: true }))).toEqual({
      error: { code: "invalid_body", field: "iosStoreListed" },
    });
    expect(await json(await patch({ androidStoreListed: true }))).toEqual({
      error: { code: "invalid_body", field: "androidStoreListed" },
    });
    const full = await patched(FULL);
    expect(full).toMatchObject({
      iosStoreListed: true,
      androidStoreListed: true,
      appLink: { url: `https://${HOST}/app`, hosts: [HOST], path: "/app" },
    });
    expect(await patched({ ascAppId: null })).toMatchObject({
      ascAppId: null,
      iosStoreListed: false,
    });
    // An id and the mark together, and a mark with an id set before.
    expect(await patched({ ascAppId: ASC, iosStoreListed: true })).toMatchObject({
      iosStoreListed: true,
    });
    expect(await patched({ androidApplicationId: null })).toMatchObject({
      androidStoreListed: false,
    });
    expect((await patch({ androidApplicationId: null, androidStoreListed: true })).status).toBe(
      400,
    );
    await patched(FULL);
    const [audit] = (
      await owner.query(
        "SELECT summary FROM audit_log WHERE action = 'app_identity.update' ORDER BY created_at DESC LIMIT 1",
      )
    ).rows;
    expect(audit.summary).toMatchObject({ iosStoreListed: true, androidStoreListed: true });
  });

  it("takes up to four certificate fingerprints, as assetlinks.json writes them", async () => {
    for (const bad of [
      [FP_A.toLowerCase()],
      [FP_A.replaceAll(":", "")],
      [FP_A.slice(0, -3)],
      [FP_A, FP_A],
      [FP_A, FP_B, FP_A.replace("00", "01"), FP_A.replace("00", "02"), FP_A.replace("00", "03")],
    ]) {
      const res = await patch({ androidCertFingerprints: bad });
      expect(res.status, bad.join()).toBe(400);
      expect(await json(res)).toMatchObject({
        error: { field: expect.stringMatching(/^androidCertFingerprints/) },
      });
    }
    expect(await patched({ androidCertFingerprints: [FP_A, FP_B] })).toMatchObject({
      androidCertFingerprints: [FP_A, FP_B],
    });
    expect(await patched({ androidCertFingerprints: [] })).toMatchObject({
      androidCertFingerprints: [],
    });
  });

  it("lists the event's verified names, the canonical one first, and says so on the host lookup", async () => {
    await domain("www.fest.example");
    await domain("fest.example", { primary: true });
    await domain("pending.example", { verified: false });
    try {
      const identity = await json<Record<string, any>>(
        await s.request(`/v1/app-identity?event=${eventId}`, { cookie }),
      );
      expect(identity.appLink).toMatchObject({
        url: "https://fest.example/app",
        hosts: ["fest.example", HOST, "www.fest.example"],
        path: "/app",
      });
      expect(await json(await s.request(`/v1/site/host?name=${HOST}`))).toMatchObject({
        app: true,
      });
      // The draft gives the same address, for openodeon Go to share items on.
      const draft = await json<Record<string, any>>(
        await s.request(`/v1/app/preview?event=${eventId}`, { cookie }),
      );
      expect(draft.event.appLinkUrl).toBe("https://fest.example/app");
      // Every verified name answers itself, never redirecting to the canonical one.
      expect((await visit("www.fest.example", "/app")).status).toBe(200);
      expect(
        (await visit("www.fest.example", "/.well-known/apple-app-site-association")).status,
      ).toBe(200);
      expect((await visit("pending.example", "/app")).status).toBe(404);
    } finally {
      await owner.query("DELETE FROM site_domains WHERE kind = 'custom'");
    }
  });

  it("claims no name in error, which still answers its page and files", async () => {
    await domain("www.fest.example");
    await domain("broken.example", { error: true });
    await domain("gone.example", { error: true, primary: true });
    try {
      const identity = await json<Record<string, any>>(
        await s.request(`/v1/app-identity?event=${eventId}`, { cookie }),
      );
      // A primary name in error is not the canonical one either.
      expect(identity.appLink).toMatchObject({
        url: `https://${HOST}/app`,
        hosts: [HOST, "www.fest.example"],
      });
      for (const host of ["broken.example", "gone.example"]) {
        expect((await visit(host, "/app/session/abc")).status, host).toBe(200);
        expect((await visit(host, "/.well-known/apple-app-site-association")).status, host).toBe(
          200,
        );
      }
    } finally {
      await owner.query("DELETE FROM site_domains WHERE kind = 'custom'");
    }
  });

  it("claims eight names at most: the canonical one, the platform name, then the oldest", async () => {
    const t0 = Date.parse("2026-01-01T00:00:00Z");
    for (let i = 1; i <= 9; i++) {
      await domain(`n${i}.fest.example`, { at: new Date(t0 + i * 60_000), primary: i === 5 });
    }
    try {
      const identity = await json<Record<string, any>>(
        await s.request(`/v1/app-identity?event=${eventId}`, { cookie }),
      );
      expect(identity.appLink.hosts).toEqual([
        "n5.fest.example",
        HOST,
        "n1.fest.example",
        "n2.fest.example",
        "n3.fest.example",
        "n4.fest.example",
        "n6.fest.example",
        "n7.fest.example",
      ]);
    } finally {
      await owner.query("DELETE FROM site_domains WHERE kind = 'custom'");
    }
  });

  it("never answers 5xx for concurrent changes of the id and its store mark", async () => {
    await patched({ ascAppId: ASC, iosStoreListed: false });
    for (let round = 0; round < 5; round++) {
      const [a, b] = await Promise.all([
        patch({ ascAppId: null }),
        patch({ iosStoreListed: true }),
      ]);
      expect([a.status, b.status].sort(), `round ${round}`).toEqual(expect.arrayContaining([200]));
      for (const r of [a, b]) expect(r.status, await r.clone().text()).toBeLessThan(500);
      const now = await json<Record<string, any>>(
        await s.request(`/v1/app-identity?event=${eventId}`, { cookie }),
      );
      expect(now.iosStoreListed && now.ascAppId === null).toBe(false);
      await patched({ ascAppId: ASC, iosStoreListed: false });
    }
  });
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

  it("in an app's webview on iOS adds Open in Safari and the menu's way out", async () => {
    const { html } = await page("/app/map/m1?feature=place:abc", { ua: INSTAGRAM });
    expect(html).toContain(`href="x-safari-https://${HOST}/app/map/m1?feature=place%3Aabc"`);
    expect(html).toContain("Open this app&#39;s menu");
    expect(html).toContain('action="/app/store/ios"');
    expect(html).toContain('href="fest://map/m1?feature=place%3Aabc"');
  });

  it("on Android opens the app through an intent whose fallback is Google Play with the target", async () => {
    const { html } = await page(`/app/place/p1`, { ua: ANDROID });
    const play = "https://play.google.com/store/apps/details?id=org.example.fest.android";
    const withTarget = `${play}&referrer=${encodeURIComponent(`odeon_link=${encodeURIComponent("place/p1")}`)}`;
    const intent = `intent://place/p1#Intent;scheme=fest;package=org.example.fest.android;S.browser_fallback_url=${encodeURIComponent(withTarget)};end`;
    expect(html).toContain(`href="${intent.replaceAll("&", "&amp;")}"`);
    expect(html).toContain(`href="${withTarget.replaceAll("&", "&amp;")}"`);
    expect(html).not.toContain("/app/store/ios");
    // The home carries no referrer.
    const home = await page("/app", { ua: ANDROID });
    expect(home.html).toContain(`href="${play}"`);
    expect(home.html).toContain("intent://#Intent;scheme=fest;");
  });

  it("on Android without a Play listing falls back to itself, which then says the app is missing", async () => {
    await patched({ androidStoreListed: false });
    try {
      const { html } = await page("/app/article/a1", { ua: ANDROID });
      const fallback = `https://${HOST}/app/article/a1?missing=1`;
      expect(html).toContain(`S.browser_fallback_url=${encodeURIComponent(fallback)};end`);
      expect(html).not.toContain("play.google.com");
      expect(html).not.toContain("The app is not on this phone.");
      const missing = await page("/app/article/a1?missing=1", { ua: ANDROID });
      expect(missing.html).toContain("The app is not on this phone.");
      const map = await page("/app/map?feature=f1", { ua: ANDROID });
      expect(map.html).toContain(
        encodeURIComponent(`https://${HOST}/app/map?feature=f1&missing=1`),
      );
    } finally {
      await patched({ androidStoreListed: true });
    }
  });

  it("elsewhere shows a QR code of the link and the listed stores", async () => {
    const { html } = await page(`/app/collection/food-trucks/t1`);
    expect(html).toMatch(
      /<svg class="qr" role="img" aria-label="[^"]+"[^>]*><rect[^>]*\/><path d="M[^"]+"/,
    );
    expect(html).toContain('action="/app/store/ios"');
    expect(html).toContain("play.google.com/store/apps/details?id=org.example.fest.android");
    expect(html).not.toContain("fest://");
    expect(html).not.toContain("intent://");
  });

  it("offers no Open button without a scheme, and says when this phone's store does not list it", async () => {
    await patched({ urlScheme: null, iosStoreListed: false });
    try {
      const { html } = await page("/app", { ua: IPHONE });
      expect(html).not.toContain("Open in the app");
      expect(html).not.toContain("apple-itunes-app");
      expect(html).not.toContain("/app/store/ios");
      expect(html).toContain("The app is not in this phone&#39;s store yet.");
      expect((await page("/app", { ua: ANDROID })).html).not.toContain("intent://");
    } finally {
      await patched({ urlScheme: "fest", iosStoreListed: true });
    }
  });

  it("speaks the browser's language when the event has it, else the event's default", async () => {
    const fr = await page("/app", { ua: IPHONE, lang: "fr-CA,fr;q=0.9,en;q=0.5" });
    expect(fr.html).toContain('<html lang="fr">');
    expect(fr.html).toContain("<h1>Fête</h1>");
    expect(fr.html).toContain("Ouvrir dans l’app");
    expect(fr.res.headers.get("content-language")).toBe("fr");
    const de = await page("/app", { ua: IPHONE, lang: "de-DE,de" });
    expect(de.html).toContain('<html lang="en">');
    expect(de.html).toContain("Open in the app");
  });

  it("answers 404 for a target the grammar refuses, an unknown host and the API host form", async () => {
    expect((await visit(HOST, "/app/session/a.b")).status).toBe(404);
    // A buyer's link that opens no order of the event is never the page: no store button carries
    // its token. (An order's redirects to its page: device-tickets.test.ts.)
    const mac = "AbCdEfGhIjKlMnOpQrSt_-";
    for (const path of [`/app/order/${SESSION}.${mac}`, `/app/ticket/${SESSION}.v.${mac}`]) {
      for (const ua of [IPHONE, ANDROID, DESKTOP]) {
        const res = await visit(HOST, path, { ua });
        expect(res.status, path).toBe(404);
        expect(await res.text()).not.toContain(mac);
      }
    }
    expect((await visit("nobody.example", "/app")).status).toBe(404);
    // With a base domain, links are on the event's hosts only.
    expect((await visit(API, `/app/${eventId}`)).status).toBe(404);
    expect((await visit(API, "/.well-known/apple-app-site-association")).status).toBe(404);
  });

  it("reads the lenient forms the apps read, and emits only the canonical one", async () => {
    const path = "/app/MAP/m1/?x=1&feature=place:p1";
    const target = "map/m1?feature=place%3Ap1";
    const ios = (await page(path, { ua: IPHONE })).html;
    expect(ios).toContain(`href="fest://${target}"`);
    expect(ios).toContain(`name="target" value="${target}"`);
    expect(ios).toContain(`app-argument=https://${HOST}/app/${target}">`);
    const play = `https://play.google.com/store/apps/details?id=org.example.fest.android&referrer=${encodeURIComponent(`odeon_link=${encodeURIComponent(target)}`)}`;
    const intent = `intent://${target}#Intent;scheme=fest;package=org.example.fest.android;S.browser_fallback_url=${encodeURIComponent(play)};end`;
    const android = (await page(path, { ua: ANDROID })).html;
    expect(android).toContain(`href="${intent.replaceAll("&", "&amp;")}"`);
    expect(android).toContain(`href="${play.replaceAll("&", "&amp;")}"`);
    // The QR code is that of the canonical address.
    const qr = (h: string) => /<path d="([^"]+)"/.exec(h)![1];
    expect(qr((await page(path)).html)).toBe(qr((await page(`/app/${target}`)).html));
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

  it("answers nothing for a suspended organization or a deleted event", async () => {
    const paths = [
      "/app",
      "/.well-known/apple-app-site-association",
      "/.well-known/assetlinks.json",
    ];
    await patched({ androidCertFingerprints: [FP_A] });
    const tap = () =>
      visit(HOST, "/app/store/ios", { ua: IPHONE, from: "192.0.2.50", form: { target: "" } });
    try {
      for (const p of paths) expect((await visit(HOST, p)).status, p).toBe(200);
      expect((await tap()).status).toBe(303);
      await owner.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [orgId]);
      for (const p of paths) expect((await visit(HOST, p)).status, `suspended ${p}`).toBe(404);
      expect((await tap()).status).toBe(404);
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [orgId]);
      await owner.query("UPDATE events SET deleted_at = now() WHERE id = $1", [eventId]);
      for (const p of paths) expect((await visit(HOST, p)).status, `deleted ${p}`).toBe(404);
      expect((await tap()).status).toBe(404);
    } finally {
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [orgId]);
      await owner.query("UPDATE events SET deleted_at = NULL WHERE id = $1", [eventId]);
      await patched({ androidCertFingerprints: [] });
    }
  });

  it("serves the association files while MCP, which shares /.well-known, is off", async () => {
    expect((await visit(HOST, "/.well-known/apple-app-site-association")).status).toBe(200);
    for (const p of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-authorization-server/api/auth",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      expect((await visit(API, p)).status, p).toBe(404);
      expect((await s.request(p)).status, p).toBe(404);
    }
  });

  it("offers the website once the event has a published one", async () => {
    expect((await page("/app")).html).not.toContain("Continue on the website");
    const ok = async (method: string, path: string, body: unknown) => {
      const res = await s.request(path, { method, cookie, json: body });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
      return json<{ id: string }>(res);
    };
    const pageId = (
      await ok("POST", `/v1/pages?event=${eventId}`, {
        slug: { en: "home" },
        title: { en: "Home" },
        status: "published",
      })
    ).id;
    await ok("PATCH", `/v1/site?event=${eventId}`, { title: { en: "Fest" }, homePageId: pageId });
    await ok("POST", `/v1/site/publish?event=${eventId}`, {});
    const { html } = await page("/app");
    expect(html).toContain(`<a class="link" href="https://${HOST}/">Continue on the website</a>`);
    // A session's link leads where its schedule row does: its first activity's page, once the
    // site has pages for activities.
    const edition = await ok("POST", `/v1/editions?event=${eventId}`, {
      eventId,
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
      timeZone: "Europe/Paris",
    });
    const opening = await ok("POST", `/v1/activities?event=${eventId}`, {
      title: { en: "Opening night", fr: "Soirée d'ouverture" },
    });
    // Published with the session, its activity gets a published entry in the edition.
    const session = await ok("POST", "/v1/sessions", {
      editionId: edition.id,
      activityIds: [opening.id],
      status: "published",
    });
    const labelled = await ok("POST", "/v1/sessions", {
      editionId: edition.id,
      label: { en: "Doors open" },
      status: "published",
    });
    const schedule = (
      await ok("POST", `/v1/pages?event=${eventId}`, {
        slug: { en: "schedule", fr: "programme" },
        title: { en: "Schedule" },
        status: "published",
      })
    ).id;
    expect((await page(`/app/session/${session.id}`)).html).toContain(`href="https://${HOST}/"`);
    await ok("PATCH", `/v1/site?event=${eventId}`, { detailPages: { activities: schedule } });
    await ok("POST", `/v1/site/publish?event=${eventId}`, {});
    const link = (lang: string) => page(`/app/session/${session.id}`, { lang });
    expect((await link("en")).html).toContain(
      `<a class="link" href="https://${HOST}/schedule/opening-night">Continue on the website</a>`,
    );
    // The slug was made in the default locale; the page's is the locale's.
    expect((await link("fr")).html).toContain(`href="https://${HOST}/fr/programme/opening-night"`);
    expect((await page(`/app/activity/${opening.id}`)).html).toContain(
      `href="https://${HOST}/schedule/opening-night"`,
    );
    // A session with a label alone leads nowhere of its own: the website's home.
    expect((await page(`/app/session/${labelled.id}`)).html).toContain(`href="https://${HOST}/"`);
    // An artist's and an article's links lead to their pages the same way: an artist once its
    // lineup entry in the current edition is public, an article once it is published.
    const artist = await ok("POST", `/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Nova Kessel" },
    });
    const article = await ok("POST", `/v1/articles?event=${eventId}`, {
      slug: { en: "lineup" },
      title: { en: "The lineup" },
      status: "draft",
    });
    const artists = (
      await ok("POST", `/v1/pages?event=${eventId}`, {
        slug: { en: "artists" },
        title: { en: "Artists" },
        status: "published",
      })
    ).id;
    await ok("PATCH", `/v1/site?event=${eventId}`, {
      detailPages: { sessions: schedule, participants: artists, articles: pageId },
    });
    await ok("POST", `/v1/site/publish?event=${eventId}`, {});
    const website = async (target: string) =>
      /<a class="link" href="([^"]+)">Continue on the website/.exec((await page(target)).html)?.[1];
    expect(await website(`/app/participant/${artist.id}`)).toBe(`https://${HOST}/`);
    expect(await website(`/app/article/${article.id}`)).toBe(`https://${HOST}/`);
    await ok("POST", "/v1/lineup-entries", {
      editionId: edition.id,
      participantId: artist.id,
      status: "published",
    });
    await ok("POST", `/v1/articles/${article.id}/publish`, {});
    expect(await website(`/app/participant/${artist.id}`)).toBe(
      `https://${HOST}/artists/nova-kessel`,
    );
    expect(await website(`/app/article/${article.id}`)).toBe(`https://${HOST}/home/lineup`);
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

  it("name the Android app and its certificates, and 404 without fingerprints", async () => {
    expect((await visit(HOST, "/.well-known/assetlinks.json")).status).toBe(404);
    await patched({ androidCertFingerprints: [FP_A, FP_B] });
    const res = await visit(HOST, "/.well-known/assetlinks.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await res.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "org.example.fest.android",
          sha256_cert_fingerprints: [FP_A, FP_B],
        },
      },
    ]);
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

  it("notes and answers the canonical form of a lenient target", async () => {
    expect((await tap("Map//m1/?x=1&feature=place:p1", "198.51.100.40")).status).toBe(303);
    expect((await taps()).map((t) => t.target)).toEqual(["map/m1?feature=place%3Ap1"]);
    expect(await claimed("198.51.100.40")).toBe("map/m1?feature=place%3Ap1");
  });

  it("notes nothing for a post another site made, still going to the store", async () => {
    const post = (site: string | null, from: string) =>
      s.app.request(`https://${HOST}/app/store/ios`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": from,
          ...(site ? { "sec-fetch-site": site } : {}),
        },
        body: "target=place%2Fp1",
      });
    for (const site of ["cross-site", "same-site", "none"]) {
      const res = await post(site, "198.51.100.41");
      expect(res.status, site).toBe(303);
      expect(res.headers.get("location")).toBe(`https://apps.apple.com/app/id${ASC}`);
    }
    expect(await taps()).toEqual([]);
    expect((await post("same-origin", "198.51.100.41")).status).toBe(303);
    expect((await post(null, "198.51.100.42")).status).toBe(303);
    expect(await taps()).toHaveLength(2);
  });

  it("notes at most a bounded number of an event's taps an hour, still going to the store", async () => {
    const bounded = createAppLinkService(createDb(s.pool), {
      baseDomain: BASE,
      baseUrl: "http://localhost:3000",
      secretsKey: "x".repeat(32),
      matching: true,
      tapEventLimit: 2,
    });
    const ev = (await bounded.eventOfHost(HOST))!;
    for (let i = 0; i < 4; i++) {
      expect(await bounded.tapIos(ev, "place/p1", `192.0.2.${60 + i}`)).toBe(ASC);
    }
    expect(await taps()).toHaveLength(2);
    // Rows older than the hour do not count.
    await owner.query("UPDATE app_link_taps SET created_at = now() - interval '2 hours'");
    expect(await bounded.tapIos(ev, "place/p1", "192.0.2.70")).toBe(ASC);
    expect(await taps()).toHaveLength(3);
  });

  it("notes nothing for a buyer's order or ticket link, still going to the store", async () => {
    const mac = "AbCdEfGhIjKlMnOpQrSt_-";
    for (const target of [`order/${SESSION}.${mac}`, `ticket/${SESSION}.m.${mac}`]) {
      const res = await tap(target, "203.0.113.9");
      expect(res.status, target).toBe(303);
      expect(res.headers.get("location")).toBe(`https://apps.apple.com/app/id${ASC}`);
    }
    expect(await taps()).toEqual([]);
    expect(await claimed("203.0.113.9")).toBeNull();
  });

  it("notes nothing for the app's home, still going to the store", async () => {
    const res = await tap("", "203.0.113.7");
    expect(res.status).toBe(303);
    expect(await taps()).toEqual([]);
  });

  it("answers no link for two different targets, and the same target twice is one", async () => {
    await tap("place/p1", "198.51.100.1");
    await tap("place/p1", "198.51.100.1");
    expect(await claimed("198.51.100.1")).toBe("place/p1");
    await tap("place/p1", "198.51.100.2");
    await tap("place/p2", "198.51.100.2");
    expect(await claimed("198.51.100.2")).toBeNull();
  });

  it("forgets a tap after an hour", async () => {
    await tap("map/m1?feature=place%3Aabc", "198.51.100.3");
    await owner.query("UPDATE app_link_taps SET created_at = now() - interval '61 minutes'");
    expect(await claimed("198.51.100.3")).toBeNull();
  });

  it("matches an IPv6 address by its /64", async () => {
    await tap("article/a1", "2001:db8:1:2::5");
    expect(await claimed("2001:db8:1:3::5")).toBeNull();
    expect(await claimed("2001:db8:1:2:aaaa:bbbb:cccc:9")).toBe("article/a1");
  });

  it("refuses a target the grammar does not allow, and an app the App Store does not list", async () => {
    const bad = await tap("settings", "203.0.113.8");
    expect(bad.status).toBe(400);
    await patched({ iosStoreListed: false });
    try {
      expect((await tap("place/p1", "203.0.113.8")).status).toBe(404);
    } finally {
      await patched({ iosStoreListed: true });
    }
    expect((await tap("place/p1", "203.0.113.8", "nobody.example")).status).toBe(404);
    expect(await taps()).toEqual([]);
  });

  it("claims for a known event only, and limits claims per address", async () => {
    const unknown = await claim("203.0.113.9", "00000000-0000-4000-8000-000000000000");
    expect(unknown.status).toBe(404);
    expect(await json(unknown)).toEqual({ error: { code: "event_not_found" } });
    const bad = await s.request("/v1/app/link-claim?event=x", { method: "POST", json: {} });
    expect(bad.status).toBe(400);
    const from = "203.0.113.10";
    for (let i = 0; i < 20; i++) expect((await claim(from)).status).toBe(200);
    const limited = await claim(from);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("with matching off notes no tap and answers no link", async () => {
    const off = createAppLinkService(createDb(s.pool), {
      baseDomain: BASE,
      baseUrl: "http://localhost:3000",
      secretsKey: "x".repeat(32),
      matching: false,
    });
    const on = createAppLinkService(createDb(s.pool), {
      baseDomain: BASE,
      baseUrl: "http://localhost:3000",
      secretsKey: "x".repeat(32),
      matching: true,
    });
    const ev = (await off.eventOfHost(HOST))!;
    expect(await off.tapIos(ev, "place/p1", "192.0.2.1")).toBe(ASC);
    expect(await taps()).toEqual([]);
    expect(await on.tapIos(ev, "place/p1", "192.0.2.1")).toBe(ASC);
    expect(await taps()).toHaveLength(1);
    expect(await off.claim(eventId, "192.0.2.1")).toBeNull();
    expect(await on.claim(eventId, "192.0.2.1")).toBe("place/p1");
  });
});

describe("app_links.cleanup", () => {
  it("deletes the taps older than an hour", async () => {
    await owner.query("DELETE FROM app_link_taps");
    await owner.query(
      `INSERT INTO app_link_taps (org_id, event_id, target, address_hash, created_at)
        SELECT $1, $2, 'place/p' || m, repeat('a', 64), now() - make_interval(mins => m)
        FROM unnest(ARRAY[5, 59, 61, 600]) m`,
      [orgId, eventId],
    );
    await appLinksCleanupTask.run(
      {},
      {
        db: createDb(s.pool),
        log: s.log,
        deps: s.container.taskDeps,
        jobs: s.jobs,
        job: { id: "1", attempts: 1, maxAttempts: 1 },
        signal: new AbortController().signal,
      },
    );
    expect((await taps()).map((t) => t.target).sort()).toEqual(["place/p5", "place/p59"]);
  });
});

describe("a build", () => {
  it("freezes the event's verified names, the canonical one first, and /app", async () => {
    const seed = await seedFixtures(createDb(s.pool), orgId);
    // The fixture map names a tile file and the app an icon nobody stored: a build would refuse
    // them, and neither is what this test is about.
    await owner.query("UPDATE maps SET tiles = NULL");
    await owner.query("UPDATE apps SET doc = doc - 'iconId' - 'splashId'");
    await owner.query("UPDATE app_versions SET body = body #- '{app,iconId}' #- '{app,splashId}'");
    await patched(
      { androidApplicationId: "org.example.demo", displayName: { en: "Demo" } },
      seed.eventId,
    );
    await domain("www.demo.example", {}, seed.eventId);
    await domain("demo.example", { primary: true }, seed.eventId);
    await domain("later.example", { verified: false }, seed.eventId);
    const draft = await s.request(`/v1/builds?event=${seed.eventId}`, {
      method: "POST",
      cookie,
      headers: ADMIN,
      json: { platform: "android", shellVersion: "0.1.0", dryRun: true },
    });
    expect(draft.status, await draft.clone().text()).toBe(201);
    const id = (await json<{ id: string }>(draft)).id;
    await feedSettled(s.pool);
    const start = () =>
      s.request(`/v1/builds/${id}/start`, { method: "POST", cookie, headers: ADMIN });
    // The domain is asked for the event's pointer first; a build that would call an
    // address that does not answer it does not start.
    const refusals: [typeof domainAnswers, Record<string, unknown>][] = [
      ["down", { reason: "unreachable", detail: "ENOTFOUND" }],
      ["site", { reason: "status", status: 404 }],
      ["elsewhere", { reason: "not_this_event" }],
    ];
    for (const [answer, details] of refusals) {
      domainAnswers = answer;
      const refused = await start();
      expect(refused.status, answer).toBe(409);
      expect(await json(refused), answer).toEqual({
        error: { code: "api_domain_unreachable", url: "https://demo.example/_/api", ...details },
      });
    }
    domainAnswers = "proxy";
    const started = await start();
    expect(started.status, await started.clone().text()).toBe(200);
    const { manifest } = await json<{ manifest: unknown }>(
      await s.request(`/v1/builds/${id}/manifest`, { cookie, headers: ADMIN }),
    );
    const m = buildManifestSchema.parse(manifest);
    expect(m.linkHosts).toEqual(["demo.example", `festival-demo.${BASE}`, "www.demo.example"]);
    expect(m.linkPath).toBe("/app");
    // The API on the event's primary domain, which the pointer names too.
    expect(m.api.baseUrl).toBe("https://demo.example/_/api");
    // The bundle also holds the install's own address, for a round when the domain stops
    // leading here.
    const bundled = m.content.files.find((f) => f.path === "manifest.json")!;
    const stored = await owner.query("SELECT body FROM build_files WHERE sha256 = $1", [
      bundled.sha256,
    ]);
    const inBundle = JSON.parse((stored.rows[0].body as Buffer).toString()) as {
      apiUrl: string;
      installApiUrl?: string;
    };
    expect(inBundle.apiUrl).toBe("https://demo.example/_/api");
    expect(inBundle.installApiUrl).toMatch(/^https?:\/\/[^/]+$/);
    expect(inBundle.installApiUrl).not.toContain("demo.example");
    const pointer = await s.request(
      `/v1/snapshots/current?event=${seed.eventId}&locale=en&surface=app`,
    );
    expect((await json<{ apiUrl?: string }>(pointer)).apiUrl).toBe("https://demo.example/_/api");
    const identity = await s.request(`/v1/app-identity?event=${seed.eventId}`, {
      cookie,
      headers: ADMIN,
    });
    expect((await json<{ api: unknown }>(identity)).api).toEqual({
      url: "https://demo.example/_/api",
      onDomain: true,
      built: { ios: null, android: null },
    });
    // Without a primary domain: the install's address, in the pointer and the identity.
    await owner.query("UPDATE site_domains SET is_primary = false WHERE event_id = $1", [
      seed.eventId,
    ]);
    const plain = await s.request(`/v1/snapshots/current?event=${seed.eventId}&surface=app`);
    const apiUrl = (await json<{ apiUrl?: string }>(plain)).apiUrl;
    expect(apiUrl).toMatch(/^http:\/\/localhost/);
    const again = await s.request(`/v1/app-identity?event=${seed.eventId}`, {
      cookie,
      headers: ADMIN,
    });
    expect((await json<{ api: { url: string; onDomain: boolean } }>(again)).api).toMatchObject({
      url: apiUrl,
      onDomain: false,
    });
    // A web pointer names none.
    const web = await s.request(`/v1/snapshots/current?event=${seed.eventId}&surface=web`);
    if (web.status === 200) expect((await json<{ apiUrl?: string }>(web)).apiUrl).toBeUndefined();
  });
});

describe("on an install without a base domain", () => {
  let a: Server;
  let event: string;
  beforeAll(async () => {
    a = await testServer();
    const c = await a.signIn("owner@api-links.test");
    await a.createOrg(c, "api-links");
    const res = await a.request("/v1/events", {
      method: "POST",
      cookie: c,
      json: {
        name: { en: "Fest" },
        slug: "fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      },
    });
    event = (await json<{ id: string }>(res)).id;
    const p = await a.request(`/v1/app-identity?event=${event}`, {
      method: "PATCH",
      cookie: c,
      json: { ...FULL, androidCertFingerprints: [FP_A] },
    });
    expect(p.status, await p.clone().text()).toBe(200);
    expect((await json<Record<string, any>>(p)).appLink).toMatchObject({
      url: `http://localhost:3000/app/${event}`,
      hosts: ["localhost"],
      path: `/app/${event}`,
    });
  });
  afterAll(async () => {
    await a?.close();
  });

  it("serves the links on the API host under the event's id", async () => {
    const res = await a.request(`/app/${event}/session/abc`, { headers: { "user-agent": IPHONE } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="fest://session/abc"');
    expect(html).toContain(`action="/app/${event}/store/ios"`);
    expect(html).toContain(`app-argument=http://localhost:3000/app/${event}/session/abc`);
    expect((await a.request(`/app/${event}`)).status).toBe(200);
    expect((await a.request("/app/session/abc")).status).toBe(404);
    expect((await a.request("/app/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    const tapped = await a.request(`/app/${event}/store/ios`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": "203.0.113.20",
      },
      body: "target=session%2Fabc",
    });
    expect(tapped.status).toBe(303);
    const back = await a.request(`/v1/app/link-claim?event=${event}`, {
      method: "POST",
      json: {},
      headers: { "x-forwarded-for": "203.0.113.20" },
    });
    expect(await back.json()).toEqual({ link: "session/abc" });
  });

  it("names every app of the install in the API host's association files, each with its path", async () => {
    const aasa = await a.request("/.well-known/apple-app-site-association");
    expect(aasa.status).toBe(200);
    expect(await aasa.json()).toEqual({
      applinks: {
        details: [
          {
            appIDs: ["ABCDE12345.org.example.fest"],
            components: [{ "/": `/app/${event}` }, { "/": `/app/${event}/*` }],
          },
        ],
      },
    });
    const assets = await a.request("/.well-known/assetlinks.json");
    expect(assets.status).toBe(200);
    expect(await assets.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "org.example.fest.android",
          sha256_cert_fingerprints: [FP_A],
        },
      },
    ]);
  });
});
