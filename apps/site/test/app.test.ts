// The site's routes against an API server in memory: what each host and path answers, with which
// headers. `site.test.ts` runs the same site against the real server.
import { formPagesAddress } from "@openodeon/core";
import { formsUrlOf } from "@openodeon/document";
import { afterEach, describe, expect, it } from "vitest";
import { loadClientAssets } from "@openodeon/renderer-web/client-assets";
import { createSite, loggedPath, type SiteOptions } from "../src/app.ts";
import {
  appSnapshot,
  EVENT_ID,
  fakeServer,
  tick,
  until,
  webSnapshot,
  type FakeServer,
} from "./fake-server.ts";

const HOST = "festival.example";
const PLATFORM = "demo.sites.example";
const SECOND = "www.festival.example";
const sites: { close(): void }[] = [];
afterEach(() => {
  for (const s of sites.splice(0)) s.close();
});

function setup(options: Partial<SiteOptions> = {}, prepare?: (server: FakeServer) => void) {
  const server = fakeServer();
  server.hosts.set(HOST, {
    eventId: EVENT_ID,
    canonicalHost: HOST,
    redirect: false,
    customDomain: true,
    app: true,
    tickets: false,
    attribution: true,
  });
  server.hosts.set(PLATFORM, {
    eventId: EVENT_ID,
    canonicalHost: HOST,
    redirect: true,
    customDomain: true,
    app: true,
    tickets: false,
    attribution: true,
  });
  server.hosts.set(SECOND, {
    eventId: EVENT_ID,
    canonicalHost: HOST,
    redirect: false,
    customDomain: true,
    app: true,
    tickets: false,
    attribution: true,
  });
  server.publish(EVENT_ID, webSnapshot("en"));
  server.publish(EVENT_ID, webSnapshot("fr"));
  server.upsert("forms", { id: "f1", key: "contact", name: "Contact" });
  prepare?.(server);
  let now = new Date("2027-07-01T00:00:00Z");
  const logs: [string, Record<string, unknown>][] = [];
  const site = createSite({
    apiUrl: "http://api.test",
    fetch: server.fetch,
    now: () => now,
    log: (event, fields) => logs.push([event, fields]),
    adminOrigins: ["https://admin.example"],
    live: { retryMs: 10 },
    ...options,
  });
  sites.push(site);
  const get = (host: string, path: string, headers: Record<string, string> = {}) =>
    site.request(`https://${host}${path}`, { headers: { host, ...headers } });
  const post = (
    host: string,
    path: string,
    fields: Record<string, string>,
    headers: Record<string, string> = {},
  ) =>
    site.request(`https://${host}${path}`, {
      method: "POST",
      headers: { host, "content-type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams(fields).toString(),
    });
  return { server, site, get, post, logs, at: (iso: string) => (now = new Date(iso)) };
}

describe("hosts", () => {
  it("answers /healthz before the host is resolved", async () => {
    const { server, get } = setup();
    const res = await get("nobody.example", "/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect(server.calls).toHaveLength(0);
  });

  it("renders pages for the install's media host when the server names one", async () => {
    const { server, get } = setup();
    server.hosts.set(HOST, {
      ...server.hosts.get(HOST)!,
      imagesUrl: "https://media.example/v1/media-files",
    });
    const html = await (await get(HOST, "/")).text();
    expect(html).toContain('<link rel="preconnect" href="https://media.example"/>');
    // Without one, a page names no other host (the renderer's tests cover the image addresses).
    const own = setup();
    const plain = await (await own.get(HOST, "/")).text();
    expect(plain).not.toContain("preconnect");
    expect(plain).not.toContain("media.example");
  });

  it("says Built with openodeon in the footer and under the checkout, but for a white-labeled event", async () => {
    const { server, get } = setup();
    const link = ">Built with openodeon</a>";
    expect(await (await get(HOST, "/")).text()).toContain(link);
    // The server says the organization is white-labeled: the next render of the page is without.
    const labeled = setup();
    labeled.server.hosts.set(HOST, { ...server.hosts.get(HOST)!, attribution: false });
    const html = await (await labeled.get(HOST, "/")).text();
    expect(html).not.toContain("openodeon.com");
    expect(html).toContain('<footer class="colophon"');
  });

  it("finds the event from the Host header, by its name without the port", async () => {
    const { server, get } = setup();
    const res = await get(`${HOST}:8443`, "/");
    expect(res.status).toBe(200);
    expect(server.calls[0]!.path).toBe("/v1/site/host");
    expect(server.calls[0]!.query.get("name")).toBe(HOST);
    expect(res.headers.get("x-robots-tag")).toBeNull();
    // The canonical link keeps the port the visitor used.
    expect(await res.text()).toContain(`<link rel="canonical" href="https://${HOST}:8443/"/>`);
    await get(HOST, "/legal");
    expect(server.count("/v1/site/host")).toBe(1);
  });

  it("answers a plain 404 for a host no event answers at, and for a site that is not published", async () => {
    const { server, get } = setup();
    const unknown = await get("nobody.example", "/");
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await unknown.text()).toBe("host_not_found\n");
    server.hosts.set("draft.example", {
      eventId: "no-site",
      canonicalHost: "draft.example",
      redirect: false,
      customDomain: true,
      app: false,
      tickets: false,
      attribution: true,
    });
    const draft = await get("draft.example", "/");
    expect(draft.status).toBe(404);
    expect(await draft.text()).toBe("site_not_published\n");
  });

  it("sends the home of an event with an app and no website to the app's link", async () => {
    const { server, get } = setup();
    server.hosts.set("app-only.example", {
      eventId: "no-site",
      canonicalHost: "app-only.example",
      redirect: false,
      customDomain: true,
      app: true,
      tickets: false,
      attribution: true,
    });
    const home = await get("app-only.example", "/");
    expect(home.status).toBe(302);
    expect(home.headers.get("location")).toBe("/app");
    expect(home.headers.get("cache-control")).toBe("no-store");
    // Any other path is the site's 404, and an event with a site keeps its home.
    const other = await get("app-only.example", "/legal");
    expect(other.status).toBe(404);
    expect(await other.text()).toBe("site_not_published\n");
    expect((await get(HOST, "/")).status).toBe(200);
  });

  it("sends the home of an event with tickets and neither a website nor an app to the checkout", async () => {
    const { server, get } = setup();
    server.hosts.set("tickets-only.example", {
      eventId: "no-site",
      canonicalHost: "tickets-only.example",
      redirect: false,
      customDomain: true,
      app: false,
      tickets: true,
      attribution: true,
    });
    const home = await get("tickets-only.example", "/");
    expect(home.status).toBe(302);
    expect(home.headers.get("location")).toBe("/tickets");
    expect(home.headers.get("cache-control")).toBe("no-store");
    server.hosts.set("nothing.example", {
      eventId: "no-site",
      canonicalHost: "nothing.example",
      redirect: false,
      customDomain: true,
      app: false,
      tickets: false,
      attribution: true,
    });
    expect((await get("nothing.example", "/")).status).toBe(404);
  });

  it("redirects page requests on another name to the primary one, but not /_/ paths", async () => {
    const { get } = setup();
    for (const path of ["/", "/fr/legal?day=2027-07-10", "/robots.txt", "/sitemap.xml", "/nope"]) {
      const res = await get(PLATFORM, path);
      expect(res.status, path).toBe(301);
      expect(res.headers.get("location")).toBe(`https://${HOST}${path}`);
      expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    }
    expect((await get(PLATFORM, "/_/host")).status).toBe(200);
    expect((await get(PLATFORM, "/_/forms/f1/challenge")).status).toBe(200);
    expect((await get(PLATFORM, "/_/media/o/m/s")).status).toBe(200);
    expect((await get(PLATFORM, "/healthz")).status).toBe(200);
  });

  it("a verified name that is not primary shows the site, canonical on the primary, not indexed", async () => {
    const { get } = setup();
    const res = await get(SECOND, "/");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(await res.text()).toContain(`<link rel="canonical" href="https://${HOST}/"/>`);
    // Only the canonical host serves the sitemaps; robots.txt names the canonical one.
    expect((await get(SECOND, "/sitemap.xml")).status).toBe(404);
    expect((await get(SECOND, "/sitemap-en.xml")).status).toBe(404);
    const robots = await get(SECOND, "/robots.txt");
    expect(robots.headers.get("x-robots-tag")).toBe("noindex");
    expect(await robots.text()).toContain(`Sitemap: https://${HOST}/sitemap.xml`);
  });

  it("keeps a site on its platform hostname out of search engines until a name of its own is primary", async () => {
    const { get } = setup({}, (s) =>
      s.hosts.set(PLATFORM, {
        eventId: EVENT_ID,
        canonicalHost: PLATFORM,
        redirect: false,
        customDomain: false,
        app: true,
        tickets: false,
        attribution: true,
      }),
    );
    for (const path of ["/", "/fr/legal", "/practical-info/lineup-announced", "/nope"]) {
      expect((await get(PLATFORM, path)).headers.get("x-robots-tag"), path).toBe("noindex");
    }
    expect((await get(PLATFORM, "/")).status).toBe(200);
    expect((await get(PLATFORM, "/sitemap.xml")).status).toBe(404);
    expect((await get(PLATFORM, "/sitemap-en.xml")).status).toBe(404);
    const robots = await get(PLATFORM, "/robots.txt");
    expect(robots.headers.get("x-robots-tag")).toBe("noindex");
    // Crawling stays allowed, so the mark is read; there is no sitemap to name.
    expect(await robots.text()).toBe(
      "User-agent: *\nAllow: /\nAllow: /_/assets/\nAllow: /_/media/\nDisallow: /_/\n",
    );
    // The same site on its own name is listed.
    expect((await get(HOST, "/")).headers.get("x-robots-tag")).toBeNull();
  });

  it("serves the fallback event on a host that resolves to nothing", async () => {
    const { server, get } = setup({ event: "festival-demo" }, (s) =>
      s.publish("festival-demo", webSnapshot("en")),
    );
    const res = await get("localhost:3001", "/");
    expect(res.status).toBe(200);
    // No name of the organizer's own: not for search engines.
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(await res.text()).toContain('<link rel="canonical" href="https://localhost:3001/"/>');
    expect((await get("localhost:3001", "/sitemap.xml")).status).toBe(404);
    expect(server.calls.find((c) => c.path === "/v1/snapshots/current")!.query.get("slug")).toBe(
      "festival-demo",
    );
    // A host with an event of its own still gets that event.
    await get(HOST, "/");
    expect(
      server.calls
        .filter((c) => c.path === "/v1/snapshots/current")
        .at(-1)!
        .query.get("event"),
    ).toBe(EVENT_ID);
  });

  it("looks at the fallback event at start, and logs an ambiguous slug as a configuration error", async () => {
    const { site, logs } = setup({ event: "ambiguous" });
    await site.warm();
    expect(logs).toContainEqual([
      "site.config_invalid",
      expect.objectContaining({ reason: "event_ambiguous" }),
    ]);
  });

  it("believes X-Forwarded-Proto from a trusted proxy", async () => {
    const { site } = setup();
    const res = await site.request(`http://${HOST}/`, {
      headers: { host: HOST, "x-forwarded-proto": "https" },
    });
    expect(await res.text()).toContain(`<link rel="canonical" href="https://${HOST}/"/>`);
    const direct = await site.request(
      `http://${HOST}/legal`,
      { headers: { host: HOST, "x-forwarded-proto": "https" } },
      { incoming: { socket: { remoteAddress: "198.51.100.4" } } },
    );
    expect(await direct.text()).toContain(`<link rel="canonical" href="http://${HOST}/legal"/>`);
  });

  it("/_/host says what the hostname serves, readable by the admin's origin", async () => {
    const { get } = setup();
    const res = await get(PLATFORM, "/_/host", { origin: "https://admin.example" });
    expect(await res.json()).toEqual({
      host: PLATFORM,
      eventId: EVENT_ID,
      canonicalHost: HOST,
      redirect: true,
      customDomain: true,
      app: true,
      tickets: false,
      attribution: true,
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("https://admin.example");
    const other = await get(HOST, "/_/host", { origin: "https://evil.example" });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    expect((await get("nobody.example", "/_/host")).status).toBe(404);
  });

  it("keeps serving from memory while the server does not answer, and says 503 for what it never held", async () => {
    const { server, get } = setup({ streams: false });
    const first = await get(HOST, "/");
    server.state.down = true;
    const again = await get(HOST, "/");
    expect(again.status).toBe(200);
    expect(again.headers.get("etag")).toBe(first.headers.get("etag"));
    const cold = await get("other.example", "/");
    expect(cold.status).toBe(503);
    expect(cold.headers.get("retry-after")).toBe("5");
    expect(cold.headers.get("cache-control")).toBe("no-store");
    expect(await cold.text()).toBe("site_unavailable\n");
  });
});

describe("URLs", () => {
  it("serves pages by their slug in the locale of the prefix", async () => {
    const { get } = setup();
    const en = await get(HOST, "/legal");
    expect(en.status).toBe(200);
    expect(en.headers.get("content-language")).toBe("en");
    const fr = await get(HOST, "/fr/");
    expect(fr.status).toBe(200);
    expect(fr.headers.get("content-language")).toBe("fr");
    expect(await fr.text()).toContain('<html lang="fr"');
  });

  it("redirects to the one spelling of an address, keeping the query, cacheable for an hour", async () => {
    const { get } = setup();
    for (const [path, location] of [
      ["/fr", "/fr/"],
      ["/FR/legal?day=1", "/fr/legal?day=1"],
      ["/en/legal", "/legal"],
      ["/en", "/"],
      ["/legal/", "/legal"],
      ["/practical-info", "/"],
      ["/fr/practical-info", "/fr/"],
      ["/LEGAL", "/legal"],
      ["/infos", "/practical-info"],
      ["/blog/2027/hello", "https://blog.festival.example/2027/hello"],
    ] as const) {
      const res = await get(HOST, path);
      expect(res.status, path).toBe(301);
      expect(res.headers.get("location"), path).toBe(location);
      expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    }
  });

  it("never redirects to another host from the default locale's prefix", async () => {
    const { get } = setup();
    for (const [path, location] of [
      ["/en//evil.example/x", "/evil.example/x"],
      ["/en/\\evil.example/x", "/evil.example/x"],
      ["/en/%2F%2Fevil.example", "/%2F%2Fevil.example"],
      ["/en/%5Cevil.example", "/%5Cevil.example"],
      ["/FR//evil.example", "/fr//evil.example"],
    ] as const) {
      const res = await get(HOST, path);
      expect(res.status, path).toBe(301);
      expect(res.headers.get("location"), path).toBe(location);
    }
  });

  it("renders the 404 page with the chrome in the locale of the prefix", async () => {
    const { get } = setup();
    const en = await get(HOST, "/no/such/page");
    expect(en.status).toBe(404);
    expect(en.headers.get("cache-control")).toBe("public, max-age=60");
    expect(en.headers.get("etag")).toBeNull();
    expect(await en.text()).toContain("Page not found");
    const fr = await get(HOST, "/fr/nope");
    expect(fr.status).toBe(404);
    expect(await fr.text()).toContain("Page introuvable");
  });

  it("serves robots.txt, the sitemap index, a sitemap per locale and the manifest", async () => {
    const { get } = setup();
    const robots = await get(HOST, "/robots.txt");
    expect(robots.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await robots.text()).toBe(
      `User-agent: *\nAllow: /\nAllow: /_/assets/\nAllow: /_/media/\nDisallow: /_/\n\nSitemap: https://${HOST}/sitemap.xml\n`,
    );
    const index = await get(HOST, "/sitemap.xml");
    expect(index.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(index.headers.get("cache-control")).toBe("public, max-age=3600");
    const xml = await index.text();
    expect(xml).toContain(`<loc>https://${HOST}/sitemap-en.xml</loc>`);
    expect(xml).toContain(`<loc>https://${HOST}/sitemap-fr.xml</loc>`);

    const fr = await get(HOST, "/sitemap-fr.xml");
    expect(fr.status).toBe(200);
    expect(fr.headers.get("cache-control")).toBe("public, max-age=3600");
    const urls = await fr.text();
    expect(urls).toContain(`<loc>https://${HOST}/fr/</loc>`);
    expect(urls).toContain(`<xhtml:link rel="alternate" hreflang="en" href="https://${HOST}/"/>`);
    const etag = fr.headers.get("etag")!;
    expect((await get(HOST, "/sitemap-fr.xml", { "if-none-match": etag })).status).toBe(304);
    // Not a locale of the event: a path like any other.
    expect((await get(HOST, "/sitemap-de.xml")).status).toBe(404);

    const manifest = await get(HOST, "/site.webmanifest");
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
    expect(manifest.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await manifest.json()).toMatchObject({
      name: webSnapshot("en").site!.title,
      lang: "en",
      start_url: "/",
    });
  });

  it("bounds a sitemap's freshness by the next day boundary", async () => {
    const { get, at } = setup();
    // Ten minutes before 06:00 in Paris.
    at("2027-07-01T03:50:00Z");
    expect((await get(HOST, "/sitemap-en.xml")).headers.get("cache-control")).toBe(
      "public, max-age=600",
    );
  });

  it("answers /favicon.ico with the icon at 32 pixels, or 204 without one", async () => {
    const { get } = setup();
    const none = await get(HOST, "/favicon.ico");
    expect(none.status).toBe(204);
    expect(none.headers.get("cache-control")).toBe("public, max-age=3600");

    const icon = "11111111-1111-4111-8111-111111111111";
    const t = setup({}, (s) => {
      s.publish(
        EVENT_ID,
        webSnapshot("en", (snap) => (snap.site!.iconId = icon)),
      );
      s.upsert("media", {
        id: icon,
        kind: "image",
        contentType: "image/png",
        width: 512,
        height: 512,
        url: `https://api.example/v1/media-files/org1/${icon}/sig1`,
      });
    });
    const res = await t.get(HOST, "/favicon.ico");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(t.server.calls.at(-1)!.path).toBe(`/v1/media-files/org1/${icon}/sig1/w32-h32-cover.png`);
  });

  it("answers 404 for anything else under /_/", async () => {
    const { get, post } = setup();
    for (const path of ["/_/", "/_", "/_/nothing", "/_/forms", "/_/assets/nope.js"]) {
      const res = await get(HOST, path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    }
    expect((await post(HOST, "/_/host", {})).status).toBe(404);
  });
});

describe("the page cache and HTTP caching", () => {
  it("renders once, keeps the ETag with the entry, and answers 304 without rendering", async () => {
    const { get, site } = setup();
    const first = await get(HOST, "/legal");
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect(first.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
    expect(site.stats().pages).toBe(1);
    const again = await get(HOST, "/legal", { "if-none-match": etag });
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    expect(again.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
    expect(await again.text()).toBe("");
    expect((await get(HOST, "/legal", { "if-none-match": `W/${etag}` })).status).toBe(304);
    expect((await get(HOST, "/", { "if-none-match": etag })).status).toBe(200);
    expect(site.stats().pages).toBe(2);
  });

  it("keys on the parameters the renderer reads: tracking parameters share one entry", async () => {
    const { get, site } = setup();
    const plain = await get(HOST, "/legal");
    const tracked = await get(HOST, "/legal?utm_source=news&fbclid=x");
    expect(tracked.headers.get("etag")).toBe(plain.headers.get("etag"));
    expect(site.stats().pages).toBe(1);
    await get(HOST, "/legal?page=2&utm_source=news");
    await get(HOST, "/legal?utm_source=other&page=2");
    expect(site.stats().pages).toBe(2);
  });

  it("keys on the origin, because pages embed absolute URLs", async () => {
    const { get, site } = setup();
    const primary = await (await get(HOST, "/legal")).text();
    const port = await (await get(`${HOST}:8443`, "/legal")).text();
    expect(site.stats().pages).toBe(2);
    expect(primary).toContain(`https://${HOST}/legal`);
    expect(port).toContain(`https://${HOST}:8443/legal`);
  });

  it("a page with sent or error is no-store, and is not kept", async () => {
    const { get, site } = setup();
    for (const query of ["?sent=contact", "?error=contact&reason=rate"]) {
      const res = await get(HOST, `/legal${query}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toContain('<meta name="robots" content="noindex"/>');
    }
    expect(site.stats().pages).toBe(0);
  });

  it("changes at the day boundary and at the moment: a new key, a bounded max-age", async () => {
    const { get, at, site } = setup();
    at("2027-07-08T21:59:30Z");
    const before = await get(HOST, "/");
    // Thirty seconds to the edition's first instant (midnight in Paris).
    expect(before.headers.get("cache-control")).toBe("public, max-age=30");
    at("2027-07-08T22:00:00Z");
    await get(HOST, "/");
    expect(site.stats().pages).toBe(2);
    at("2027-07-08T22:00:10Z");
    await get(HOST, "/");
    expect(site.stats().pages).toBe(2);
    // Past the stale window, the policy as given.
    at("2027-07-10T12:00:00Z");
    expect((await get(HOST, "/")).headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
  });

  it("a page with a when query changes at every session start and end", async () => {
    const when = {
      id: "up",
      type: "schedule@1",
      props: { query: { source: "sessions", filter: { when: "upcoming" } } },
    };
    const { get, at, site } = setup({}, (s) => {
      s.publish(
        EVENT_ID,
        webSnapshot("en", (snap) => {
          snap.pages![0]!.blocks = [];
          snap.pages![1]!.blocks = [when] as never;
        }),
      );
      s.upsert("sessions", {
        id: "s1",
        title: "Opening",
        startsAt: "2027-07-10T12:00:00Z",
        endsAt: "2027-07-10T13:00:00Z",
      });
    });
    at("2027-07-10T11:59:40Z");
    const soon = await get(HOST, "/legal");
    expect(soon.headers.get("cache-control")).toBe("public, max-age=20");
    // The home page holds no such query: the session does not bound it.
    expect((await get(HOST, "/")).headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
    const pages = site.stats().pages;
    at("2027-07-10T12:00:00Z");
    const started = await get(HOST, "/legal");
    expect(site.stats().pages).toBe(pages + 1);
    expect(started.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
  });

  it("a feed change bumps the counter: the next request renders again", async () => {
    const place = "22222222-2222-4222-8222-222222222222";
    const t = setup({}, (s) => {
      s.publish(
        EVENT_ID,
        webSnapshot("en", (snap) => (snap.site!.detailPages = { places: snap.pages![1]!.id })),
      );
      s.upsert("places", { id: place, name: "Main stage", slug: "main-stage" });
    });
    const first = await t.get(HOST, "/legal/main-stage");
    expect(first.status).toBe(200);
    expect(await first.text()).toContain("Main stage");
    await until(() => t.site.stats().streamsUp === 1);
    t.server.upsert("places", { id: place, name: "Lake stage", slug: "main-stage" });
    t.server.emit("feed", { collection: "places" });
    await until(() => t.server.count("/v1/feeds/places") >= 4);
    await tick(20);
    const second = await t.get(HOST, "/legal/main-stage");
    expect(await second.text()).toContain("Lake stage");
    expect(second.headers.get("etag")).not.toBe(first.headers.get("etag"));
  });

  it("serves an activity's page with its type and sessions, and no page for a session", async () => {
    const type = "a7000000-0000-4000-8000-000000000001";
    const film = "a1000000-0000-4000-8000-000000000001";
    const t = setup({}, (s) => {
      s.publish(
        EVENT_ID,
        webSnapshot("en", (snap) => (snap.site!.detailPages = { activities: snap.pages![1]!.id })),
      );
      s.upsert("activity-types", {
        id: type,
        name: "Film",
        namePlural: "Films",
        sessionsName: "Screenings",
        position: 1,
      });
      s.upsert("activities", {
        id: film,
        title: "Paper Boats",
        slug: "paper-boats",
        activityTypeId: type,
        durationMinutes: 14,
        position: 1,
      });
      s.upsert("sessions", {
        id: "5e550000-0000-4000-8000-0000000000a1",
        title: "Paper Boats",
        activityIds: [film],
        startsAt: "2027-07-10T12:00:00Z",
        endsAt: "2027-07-10T12:14:00Z",
        position: 1,
      });
    });
    const res = await t.get(HOST, "/legal/paper-boats");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<p class="meta detail-kind">Film</p>');
    expect(html).toContain('<h2 class="small-heading">Screenings</h2>');
    expect(html).toContain('data-session-id="5e550000-0000-4000-8000-0000000000a1"');
    expect((await t.get(HOST, "/legal/5e550000-0000-4000-8000-0000000000a1")).status).toBe(404);
    const xml = await (await t.get(HOST, "/sitemap-en.xml")).text();
    expect(xml).toContain(`<loc>https://${HOST}/legal/paper-boats</loc>`);
  });

  it("serves a custom item's page in each locale, redirects another spelling, and lists it in the sitemap", async () => {
    const id = "3f2a9c01-0000-4000-8000-000000000001";
    const jsonSchema = {
      type: "object",
      properties: {
        name: { type: "string", "x-odeon-role": "title", "x-odeon-translatable": true },
      },
    };
    const t = setup({}, (s) => {
      for (const locale of ["en", "fr"]) {
        s.publish(
          EVENT_ID,
          webSnapshot(locale, (snap) => {
            snap.site!.detailPages = { collections: { exhibitors: snap.pages![1]!.id } };
          }),
        );
        s.upsert(
          "collections",
          { id: "c1", key: "exhibitors", name: "Exhibitors", jsonSchema },
          locale,
        );
        const name = locale === "fr" ? "Systèmes Lanterne" : "Lantern Systems";
        s.upsert("collection:exhibitors", { id, data: { name } }, locale);
      }
    });
    const en = await t.get(HOST, "/legal/lantern-systems-3f2a9c01");
    expect(en.status).toBe(200);
    const html = await en.text();
    expect(html).toContain("Lantern Systems</h1>");
    expect(html).toContain(
      `<link rel="alternate" hreflang="fr" href="https://${HOST}/fr/legal/systemes-lanterne-3f2a9c01"/>`,
    );
    const moved = await t.get(HOST, "/fr/legal/lantern-systems-3f2a9c01");
    expect(moved.status).toBe(301);
    expect(moved.headers.get("location")).toBe("/fr/legal/systemes-lanterne-3f2a9c01");
    const fr = await t.get(HOST, "/fr/legal/systemes-lanterne-3f2a9c01");
    expect(await fr.text()).toContain("Systèmes Lanterne</h1>");
    const xml = await (await t.get(HOST, "/sitemap-en.xml")).text();
    expect(xml).toContain(`<loc>https://${HOST}/legal/lantern-systems-3f2a9c01</loc>`);
    expect(xml).toContain(
      `hreflang="fr" href="https://${HOST}/fr/legal/systemes-lanterne-3f2a9c01"`,
    );
  });

  it("a publish changes the snapshot's name: the layout event makes the next request miss", async () => {
    const { server, get, site } = setup();
    const first = await get(HOST, "/legal");
    await until(() => site.stats().streamsUp === 1);
    server.publish(
      EVENT_ID,
      webSnapshot("en", (s) => (s.pages![1]!.title = "Imprint")),
    );
    server.emit("layout");
    const second = await (async () => {
      for (;;) {
        const res = await get(HOST, "/legal");
        if (res.headers.get("etag") !== first.headers.get("etag")) return res;
        await tick(10);
      }
    })();
    expect(await second.text()).toContain("Imprint");
  });

  it("ODEON_SITE_PAGE_CACHE_MAX_BYTES=0 turns the cache off, and the ETag is the same", async () => {
    const { get, site } = setup({ pageCacheMaxBytes: 0 });
    const a = await get(HOST, "/legal");
    const b = await get(HOST, "/legal", { "if-none-match": a.headers.get("etag")! });
    expect(b.status).toBe(304);
    expect(site.stats().pages).toBe(0);
  });

  it("?as= forces nothing on the live site", async () => {
    const { get, site } = setup();
    const plain = await get(HOST, "/");
    const forced = await get(HOST, "/?as=after");
    expect(forced.headers.get("etag")).toBe(plain.headers.get("etag"));
    expect(site.stats().pages).toBe(1);
  });
});

describe("security headers", () => {
  it("are on every response: a page, a cache hit, a 404, an unknown host, a file, a redirect", async () => {
    const { get } = setup();
    await get(HOST, "/");
    for (const [host, path] of [
      [HOST, "/"],
      [HOST, "/nope"],
      ["nobody.example", "/"],
      [HOST, "/robots.txt"],
      [HOST, "/sitemap.xml"],
      [HOST, "/_/media/o/m/s"],
      [HOST, "/fr"],
      [HOST, "/healthz"],
    ] as const) {
      const res = await get(host, path);
      expect(res.headers.get("x-frame-options"), path).toBe("DENY");
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(res.headers.get("referrer-policy"), path).toBe("strict-origin-when-cross-origin");
      expect(res.headers.get("strict-transport-security"), path).toBe("max-age=31536000");
      expect(res.headers.get("content-security-policy"), path).toContain("frame-ancestors 'none'");
    }
  });
});

describe("trackers", () => {
  const tracked = (server: FakeServer) => {
    for (const locale of ["en", "fr"]) {
      server.publish(
        EVENT_ID,
        webSnapshot(locale, (s) => {
          s.site!.trackers = [
            { id: "a", kind: "plausible", value: "festival.example" },
            { id: "b", kind: "ga4", value: "G-ABCD1234" },
          ];
        }),
      );
    }
  };
  const script = (res: Response) =>
    res.headers
      .get("content-security-policy")!
      .split("; ")
      .find((d) => d.startsWith("script-src"));

  it("a site without trackers loads no trackers module and keeps the strict policy", async () => {
    const { get } = setup();
    const res = await get(HOST, "/");
    expect(script(res)).toBe("script-src 'self'");
    expect(await res.text()).not.toContain("/_/assets/trackers.");
  });

  it("a site with trackers names their hosts in its pages' policy, cached or not, and serves the module", async () => {
    const { get } = setup({}, tracked);
    for (const _ of [1, 2]) {
      const res = await get(HOST, "/");
      expect(script(res)).toBe(
        "script-src 'self' https://plausible.io https://www.googletagmanager.com",
      );
      const html = await res.text();
      const module = /<script type="module" src="(\/_\/assets\/trackers\.[0-9a-f]+\.js)"/.exec(
        html,
      )![1]!;
      expect((await get(HOST, module)).status).toBe(200);
      expect(html).toContain('id="odeon-trackers"');
    }
    // The 404 page is a page of the site too. Files are not.
    expect(script(await get(HOST, "/nowhere"))).toContain("https://plausible.io");
    expect(script(await get(HOST, "/robots.txt"))).toBe("script-src 'self'");
  });
});

describe("/_/assets and /_/media", () => {
  it("serves the script, the stylesheet and the fonts under hashed names, immutable, and pages name them", async () => {
    const { get } = setup();
    const html = await (await get(HOST, "/")).text();
    const css = /<link rel="stylesheet" href="(\/_\/assets\/site\.[0-9a-f]+\.css)"/.exec(html)![1]!;
    const sheet = await get(HOST, css);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(sheet.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const font = /\/_\/assets\/fonts\/[a-z-]+\.[0-9a-f]+\.woff2/.exec(html)![0];
    const file = await get("nobody.example", font);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("font/woff2");
    expect(file.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const script = /<script type="module" src="(\/_\/assets\/site\.[0-9a-f]+\.js)"/.exec(html)![1]!;
    const js = await get(HOST, script);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    // The editor's preview script is the admin's, not the public's.
    const { manifest } = loadClientAssets();
    expect((await get(HOST, `/_/assets/${manifest.preview}`)).status).toBe(404);
  });

  it("streams media from the server's media-files route, immutable", async () => {
    const { server, get } = setup();
    const res = await get(HOST, "/_/media/org1/media1/sig1/w800.webp", {
      range: "bytes=0-3",
      cookie: "x=1",
    });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("image-bytes");
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("etag")).toBe('"m1"');
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const call = server.calls.at(-1)!;
    expect(call.path).toBe("/v1/media-files/org1/media1/sig1/w800.webp");
    expect(call.headers.get("range")).toBe("bytes=0-3");
    expect(call.headers.get("cookie")).toBeNull();
  });

  it("passes the server's redirect of a width off the ladder on, immutable", async () => {
    const { get } = setup();
    const res = await get(HOST, "/_/media/org1/media1/sig1/w300.webp");
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("w320.webp");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("does not ask the server for anything but a media path", async () => {
    const { server, get } = setup();
    const before = server.calls.length;
    for (const path of [
      "/_/media/",
      "/_/media/a/b",
      "/_/media/a/b/c/d/e",
      "/_/media/a/b/c%2F..%2Fx",
      "/_/media/a/../../v1/me",
    ]) {
      expect((await get(HOST, path)).status, path).toBe(404);
    }
    expect(server.calls.length).toBe(before);
    const missing = await get(HOST, "/_/media/org1/missing/sig1");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    server.state.down = true;
    expect((await get(HOST, "/_/media/org1/media1/sig1")).status).toBe(502);
  });
});

describe("/_/map", () => {
  const NAME = "ab".repeat(32);

  it("streams a map's tile file from the server's map-tiles route, ranges and all", async () => {
    const { server, get } = setup();
    const res = await get(HOST, `/_/map/org1/${NAME}.pmtiles`, {
      range: "bytes=0-3",
      cookie: "x=1",
    });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("PMTi");
    expect(res.headers.get("content-range")).toBe("bytes 0-3/10");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("etag")).toBe('"t1"');
    expect(res.headers.get("content-type")).toBe("application/vnd.pmtiles");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const call = server.calls.at(-1)!;
    expect(call.path).toBe(`/v1/map-tiles/org1/${NAME}.pmtiles`);
    expect(call.headers.get("range")).toBe("bytes=0-3");
    expect(call.headers.get("cookie")).toBeNull();
    const whole = await get(HOST, `/_/map/org1/${NAME}.pmtiles`);
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe("PMTiles---");
  });

  it("passes a range past the end on as 416, and a missing file as 404", async () => {
    const { get } = setup();
    const past = await get(HOST, `/_/map/org1/${NAME}.pmtiles`, { range: "bytes=99-" });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe("bytes */10");
    expect(past.headers.get("cache-control")).toBe("no-store");
    const missing = await get(HOST, `/_/map/org1/${"0".repeat(64)}.pmtiles`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
  });

  it("does not ask the server for anything but a tile file's path", async () => {
    const { server, get } = setup();
    const before = server.calls.length;
    for (const path of [
      "/_/map/",
      `/_/map/${NAME}.pmtiles`,
      `/_/map/org1/${NAME}`,
      "/_/map/org1/abc.pmtiles",
      `/_/map/a/b/${NAME}.pmtiles`,
      `/_/map/../v1/me/${NAME}.pmtiles`,
    ]) {
      expect((await get(HOST, path)).status, path).toBe(404);
    }
    expect(server.calls.length).toBe(before);
  });
});

describe("forms", () => {
  const FIELDS = {
    _next: "/fr/legal?day=1#top",
    _hp: "",
    _pow: "f1.c:42",
    _consent: "yes",
    _locale: "fr",
    name: " Ada ",
    email: "ada@example.org",
  };

  it("passes the challenge through, never cached", async () => {
    const { server, get } = setup();
    const res = await get(HOST, "/_/forms/f1/challenge");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenge: "f1.c", bits: 8 });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(server.calls.at(-1)!.path).toBe("/v1/forms/f1/challenge");
    expect((await get(HOST, "/_/forms/unknown/challenge")).status).toBe(404);
    expect((await get("nobody.example", "/_/forms/f1/challenge")).status).toBe(404);
  });

  it("forwards a post as JSON with the visitor's address and user agent, and redirects with sent", async () => {
    const { server, site } = setup();
    const res = await site.request(
      `https://${HOST}/_/forms/f1`,
      {
        method: "POST",
        headers: {
          host: HOST,
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": "198.51.100.4",
          "user-agent": "Browser/1.0",
        },
        body: new URLSearchParams(FIELDS).toString(),
      },
      { incoming: { socket: { remoteAddress: "172.18.0.5" } } },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fr/legal?day=1&sent=contact#form-contact");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const call = server.calls.at(-1)!;
    expect(call.method).toBe("POST");
    expect(call.path).toBe("/v1/forms/f1/submissions");
    expect(call.headers.get("content-type")).toBe("application/json");
    expect(call.headers.get("x-forwarded-for")).toBe("198.51.100.4, 172.18.0.5");
    expect(call.headers.get("user-agent")).toBe("Browser/1.0");
    expect(JSON.parse(call.body!)).toEqual({
      data: { name: " Ada ", email: "ada@example.org" },
      consent: true,
      pow: "f1.c:42",
      locale: "fr",
      source: "web",
    });
  });

  it("sends the repeated inputs of a multiselect as a list, and the first of any other field", async () => {
    const { server, site } = setup({}, (server) =>
      server.upsert("forms", {
        id: "f1",
        key: "contact",
        name: "Contact",
        fields: [
          { key: "name", type: "text", label: "Name" },
          { key: "days", type: "multiselect", label: "Days", options: [] },
          { key: "team", type: "multiselect", label: "Team", options: [] },
        ],
      }),
    );
    const body = new URLSearchParams(FIELDS);
    for (const day of ["fri", "sun"]) body.append("days", day);
    body.append("team", "bar");
    body.append("name", "Second");
    const res = await site.request(`https://${HOST}/_/forms/f1`, {
      method: "POST",
      headers: { host: HOST, "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    expect(res.status).toBe(303);
    expect(JSON.parse(server.calls.at(-1)!.body!).data).toEqual({
      name: " Ada ",
      email: "ada@example.org",
      days: ["fri", "sun"],
      team: ["bar"],
    });
  });

  it("answers a post to a form with a redirectUrl on its own origin, and the sent page sends on", async () => {
    const { server, post } = setup({}, (server) =>
      server.upsert("forms", {
        id: "f1",
        key: "contact",
        name: "Contact",
        redirectUrl: "https://tickets.example/thanks?from=form",
      }),
    );
    // `form-action 'self'` covers a post's redirects: the answer never names another origin.
    const sent = await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/legal" });
    expect(sent.status).toBe(303);
    expect(sent.headers.get("location")).toBe("/legal?sent=contact#form-contact");
    expect(sent.headers.get("cache-control")).toBe("no-store");
    expect(sent.headers.get("content-security-policy")).toContain("form-action 'self'");
    server.state.submit = () =>
      new Response(JSON.stringify({ error: { code: "form_closed" } }), { status: 409 });
    const closed = await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/legal" });
    expect(closed.headers.get("location")).toBe(
      "/legal?error=contact&reason=closed#form-contact-error",
    );
  });

  it("takes the locale from _next when the form names none", async () => {
    const { server, post } = setup();
    const { _locale: _, ...fields } = FIELDS;
    await post(HOST, "/_/forms/f1", fields);
    expect(JSON.parse(server.calls.at(-1)!.body!).locale).toBe("fr");
    await post(HOST, "/_/forms/f1", { ...fields, _next: "/legal" });
    expect(JSON.parse(server.calls.at(-1)!.body!).locale).toBe("en");
  });

  it("drops a post whose honeypot is filled by redirecting as if it had worked", async () => {
    const { server, post } = setup();
    const res = await post(HOST, "/_/forms/f1", { ...FIELDS, _hp: "https://spam.example" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fr/legal?day=1&sent=contact#form-contact");
    expect(server.count("/v1/forms/f1/submissions")).toBe(0);
  });

  it("redirects every failure back with a reason or the fields, never with what was typed", async () => {
    const { server, post, logs } = setup();
    const json =
      (status: number, error: object, headers: Record<string, string> = {}) =>
      () =>
        new Response(JSON.stringify({ error }), { status, headers });
    for (const [answer, location] of [
      [
        json(422, { code: "challenge_invalid" }),
        "/legal?error=contact&reason=verify#form-contact-error",
      ],
      [
        json(429, { code: "rate_limited" }, { "retry-after": "120" }),
        "/legal?error=contact&reason=rate#form-contact-error",
      ],
      [
        json(422, {
          code: "invalid_submission",
          fields: [
            { key: "email", code: "email" },
            { key: "_consent", code: "consent" },
          ],
        }),
        "/legal?error=contact&fields=email%3Aemail%2C_consent%3Aconsent#form-contact-error",
      ],
      [json(409, { code: "form_closed" }), "/legal?error=contact&reason=closed#form-contact-error"],
      [
        json(422, {
          code: "invalid_submission",
          fields: [
            { key: "phone", code: "phone" },
            { key: "seats", code: "range" },
            { key: "email", code: "duplicate" },
          ],
        }),
        "/legal?error=contact&fields=phone%3Aphone%2Cseats%3Arange%2Cemail%3Aduplicate#form-contact-error",
      ],
      [
        json(413, { code: "payload_too_large" }),
        "/legal?error=contact&reason=server#form-contact-error",
      ],
      [
        json(400, { code: "invalid_body" }),
        "/legal?error=contact&reason=server#form-contact-error",
      ],
      [json(500, { code: "internal" }), "/legal?error=contact&reason=server#form-contact-error"],
    ] as const) {
      server.state.submit = answer;
      const res = await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/legal" });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(location);
      expect(res.headers.get("location")).not.toContain("Ada");
    }
    expect(logs.filter(([e]) => e === "site.form_failed")).toHaveLength(3);
  });

  it("answers 404 for a form the site does not have, or that the server no longer has", async () => {
    const { server, post } = setup();
    expect((await post(HOST, "/_/forms/other", FIELDS)).status).toBe(404);
    server.state.submit = () =>
      new Response(JSON.stringify({ error: { code: "form_not_found" } }), { status: 404 });
    const gone = await post(HOST, "/_/forms/f1", FIELDS);
    expect(gone.status).toBe(404);
    expect(await gone.text()).toBe("form_not_found\n");
  });

  it("only redirects to a path of the same site", async () => {
    const { post } = setup();
    for (const next of [
      "https://evil.example/",
      "//evil.example",
      "/\\evil.example",
      "/_/preview/x/",
      "javascript:alert(1)",
    ]) {
      const res = await post(HOST, "/_/forms/f1", { ...FIELDS, _next: next });
      expect(res.headers.get("location"), next).toBe("/?sent=contact#form-contact");
    }
  });

  it("refuses a body that is not a form or is too large", async () => {
    const { site, post } = setup();
    const jsonPost = await site.request(`https://${HOST}/_/forms/f1`, {
      method: "POST",
      headers: { host: HOST, "content-type": "application/json" },
      body: "{}",
    });
    expect(jsonPost.status).toBe(400);
    const big = await post(HOST, "/_/forms/f1", { ...FIELDS, message: "x".repeat(200_000) });
    expect(big.status).toBe(413);
    expect(await big.text()).toBe("payload_too_large\n");
  });
});

describe("hits", () => {
  const HIT = { v: 1, m: "page_view", k: "page", id: "p1", ref: { k: "host", id: "news.example" } };
  const beacon = (
    setup_: ReturnType<typeof setup>,
    body: string,
    headers: Record<string, string> = {},
  ) =>
    setup_.site.request(
      `https://${HOST}/_/hit`,
      {
        method: "POST",
        // What `navigator.sendBeacon` sends with a string.
        headers: { host: HOST, "content-type": "text/plain;charset=UTF-8", ...headers },
        body,
      },
      { incoming: { socket: { remoteAddress: "172.18.0.5" } } },
    );

  it("passes a hit to the server with the event, the visitor's address and user agent", async () => {
    const t = setup();
    const res = await beacon(t, JSON.stringify(HIT), {
      "x-forwarded-for": "198.51.100.4",
      "user-agent": "Browser/1.0",
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const call = t.server.calls.at(-1)!;
    expect(call.method).toBe("POST");
    expect(call.path).toBe("/v1/hits");
    expect(call.headers.get("content-type")).toBe("application/json");
    expect(call.headers.get("x-forwarded-for")).toBe("198.51.100.4, 172.18.0.5");
    expect(call.headers.get("user-agent")).toBe("Browser/1.0");
    expect(call.query.get("event")).toBe(EVENT_ID);
    expect(JSON.parse(call.body!)).toEqual(HIT);
  });

  it("sends nothing for a site that does not measure", async () => {
    const t = setup({}, (server) => {
      server.publish(
        EVENT_ID,
        webSnapshot("en", (s) => (s.site!.measurement = false)),
      );
    });
    expect((await beacon(t, JSON.stringify(HIT))).status).toBe(204);
    expect(t.server.count("/v1/hits")).toBe(0);
  });

  it("answers 204 whatever the server says, and logs only a server that does not answer", async () => {
    const t = setup();
    t.server.state.hit = () =>
      new Response(JSON.stringify({ error: { code: "rate_limited" } }), { status: 429 });
    expect((await beacon(t, JSON.stringify(HIT))).status).toBe(204);
    expect(t.logs.filter(([e]) => e === "site.hit_failed")).toEqual([]);
    t.server.state.hit = () => new Response(null, { status: 502 });
    expect((await beacon(t, JSON.stringify(HIT))).status).toBe(204);
    expect(t.logs.filter(([e]) => e === "site.hit_failed")).toHaveLength(1);
  });

  it("refuses a body that is not a JSON object, or is over 1 KB, without calling the server", async () => {
    const t = setup();
    for (const body of ["nope", "[1]", "null"]) {
      expect((await beacon(t, body)).status, body).toBe(400);
    }
    const big = await beacon(t, JSON.stringify({ ...HIT, pad: "x".repeat(2000) }));
    expect(big.status).toBe(413);
    expect(t.server.count("/v1/hits")).toBe(0);
  });

  it("is a plain 404 on a host no event answers at", async () => {
    const t = setup();
    const res = await t.site.request("https://nobody.example/_/hit", {
      method: "POST",
      headers: { host: "nobody.example" },
      body: JSON.stringify(HIT),
    });
    expect(res.status).toBe(404);
  });
});

describe("the draft preview", () => {
  const TOKEN = `${EVENT_ID}.1900000000.c2lnbmF0dXJl`;
  const BASE = `/_/preview/${TOKEN}`;
  const draft = (server: FakeServer) =>
    server.drafts.set(TOKEN, {
      "": webSnapshot("en", (s) => (s.pages![1]!.title = "Draft legal notice")),
      fr: webSnapshot("fr", (s) => (s.pages![1]!.title = "Mentions en brouillon")),
    });

  it("renders the draft of the token's event on a host no event answers at, never cached and not indexed", async () => {
    const { server, get, site } = setup({}, draft);
    const res = await get("nobody.example", `${BASE}/legal`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Draft legal notice");
    expect(html).toContain("data-odeon-preview");
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    // Links stay inside the preview.
    expect(html).toContain(`href="${BASE}/"`);
    const call = server.calls.find((c) => c.path === "/v1/site/draft")!;
    expect(call.query.get("token")).toBe(TOKEN);
    expect(call.query.has("locale")).toBe(false);
    // The draft is asked for on every request, and no page is kept.
    await get(HOST, `${BASE}/legal`);
    expect(server.count("/v1/site/draft")).toBe(2);
    expect(site.stats().pages).toBe(0);
  });

  it("answers 404 on a host of another event, pages and forms alike", async () => {
    const { server, get, post } = setup({}, (s) => {
      draft(s);
      s.hosts.set("other.example", {
        eventId: "e7e00000-0000-4000-8000-000000000002",
        canonicalHost: "other.example",
        redirect: false,
        customDomain: true,
        app: false,
        tickets: false,
        attribution: true,
      });
    });
    for (const path of [`${BASE}/legal`, `${BASE}`, `${BASE}/_/forms/f1/challenge`]) {
      const res = await get("other.example", path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toBe("preview_not_found\n");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
    }
    expect((await post("other.example", `${BASE}/_/forms/f1`, { name: "Ada" })).status).toBe(404);
    expect(server.count("/v1/site/draft")).toBe(0);
    // On a name of its own event it renders, a secondary name included.
    expect((await get(HOST, `${BASE}/legal`)).status).toBe(200);
    expect((await get(SECOND, `${BASE}/legal`)).status).toBe(200);
  });

  it("may be framed by the admin's origins only, and sends no referrer", async () => {
    const { get } = setup({}, draft);
    const res = await get(HOST, `${BASE}/`);
    expect(res.headers.get("content-security-policy")).toContain(
      "frame-ancestors https://admin.example",
    );
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const denied = await get(HOST, "/_/preview/bad.token/");
    expect(denied.headers.get("x-frame-options")).toBeNull();
    expect(denied.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("serves the other locales under the base, asking the draft of that locale", async () => {
    const { server, get } = setup({}, draft);
    const res = await get(HOST, `${BASE}/fr/legal`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Mentions en brouillon");
    expect(
      server.calls.filter((c) => c.path === "/v1/site/draft").map((c) => c.query.get("locale")),
    ).toEqual([null, "fr"]);
  });

  it("redirects inside the preview, without caching the redirect", async () => {
    const { get } = setup({}, draft);
    for (const [path, location] of [
      ["", `${BASE}/`],
      ["?as=during", `${BASE}/?as=during`],
      ["/fr", `${BASE}/fr/`],
      ["/FR/legal?as=after", `${BASE}/fr/legal?as=after`],
      ["/legal/", `${BASE}/legal`],
      ["/practical-info", `${BASE}/`],
    ] as const) {
      const res = await get(HOST, `${BASE}${path}`);
      expect(res.status, path).toBe(301);
      expect(res.headers.get("location"), path).toBe(location);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("?as= forces the moment and is carried on internal links", async () => {
    const during = {
      id: "live",
      type: "richText@1",
      moments: ["during"],
      props: { body: "Happening now" },
    };
    const { get } = setup({}, (s) =>
      s.drafts.set(TOKEN, {
        "": webSnapshot("en", (snap) => (snap.pages![1]!.blocks = [during] as never)),
      }),
    );
    expect(await (await get(HOST, `${BASE}/legal`)).text()).not.toContain("Happening now");
    const forced = await (await get(HOST, `${BASE}/legal?as=during`)).text();
    expect(forced).toContain("Happening now");
    expect(forced).toContain(`href="${BASE}/?as=during"`);
    expect(await (await get(HOST, `${BASE}/legal?as=sometime`)).text()).not.toContain(
      "Happening now",
    );
  });

  it("answers a plain 404 for a token the server refuses, and 503 when it does not answer", async () => {
    const { server, get } = setup({}, draft);
    const bad = await get(HOST, "/_/preview/bad.token/legal");
    expect(bad.status).toBe(404);
    expect(await bad.text()).toBe("preview_not_found\n");
    expect(bad.headers.get("cache-control")).toBe("no-store");
    expect(bad.headers.get("x-robots-tag")).toBe("noindex");
    server.state.down = true;
    expect((await get(HOST, `${BASE}/legal`)).status).toBe(503);
  });

  it("never logs the token", async () => {
    const { server, get, logs } = setup({}, draft);
    expect((await get(HOST, `${BASE}/legal`)).status).toBe(200);
    server.state.down = true;
    expect((await get(HOST, `${BASE}/legal`)).status).toBe(503);
    expect(logs).toContainEqual([
      "site.unavailable",
      expect.objectContaining({ path: "/_/preview/{token}/legal" }),
    ]);
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
  });

  it("posts forms under the token, and comes back inside the preview", async () => {
    const { server, get, post } = setup({}, draft);
    const challenge = await get(HOST, `${BASE}/_/forms/f1/challenge`);
    expect(await challenge.json()).toEqual({ challenge: "f1.c", bits: 8 });
    expect(challenge.headers.get("cache-control")).toBe("no-store");
    const res = await post(HOST, `${BASE}/_/forms/f1`, {
      _next: `${BASE}/fr/legal`,
      _pow: "f1.c:1",
      name: "Ada",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${BASE}/fr/legal?sent=contact#form-contact`);
    expect(JSON.parse(server.calls.at(-1)!.body!).locale).toBe("fr");
    // A target outside the preview goes to the preview's home.
    const out = await post(HOST, `${BASE}/_/forms/f1`, { _next: "/legal", name: "Ada" });
    expect(out.headers.get("location")).toBe(`${BASE}/?sent=contact#form-contact`);
    expect((await post(HOST, "/_/preview/bad.token/_/forms/f1", { name: "Ada" })).status).toBe(404);
  });
});

describe("a form's own page", () => {
  const APP_ONLY = "app-only.example";
  const FORM = {
    id: "f1",
    key: "contact",
    name: "Contact",
    title: "Write to us",
    intro: "We answer **within a day**.",
    fields: [{ key: "email", type: "email", label: "Email", required: true }],
    status: "published",
  };
  /** An event with an app and no website, and the form with its fields in both locales. */
  const prepare = (server: FakeServer) => {
    server.hosts.set(APP_ONLY, {
      eventId: "no-site",
      canonicalHost: APP_ONLY,
      redirect: false,
      customDomain: true,
      app: true,
      tickets: false,
      attribution: true,
    });
    server.publishApp("no-site", appSnapshot("en"));
    server.publishApp("no-site", appSnapshot("fr"));
    server.upsert("forms", FORM);
    server.upsert("forms", { ...FORM, title: "Écrivez-nous" }, "fr");
  };
  const FIELDS = { _hp: "", _pow: "f1.c:42", email: "ada@example.org" };
  const sourceSent = (server: FakeServer) =>
    JSON.parse(server.calls.findLast((c) => c.path === "/v1/forms/f1/submissions")!.body!)
      .source as string;

  it("answers on a host with no published site, in the app's theme, never indexed", async () => {
    const { server, get } = setup({}, prepare);
    const res = await get(APP_ONLY, "/form/contact");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("cache-control")).toMatch(/^public, max-age=60/);
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).toContain('<h1 class="h2 form-title">Write to us</h1>');
    expect(html).toContain("<strong>within a day</strong>");
    expect(html).toContain('action="/_/forms/f1"');
    expect(html).toContain('name="_next" value="/form/contact"');
    expect(html).toContain('name="_source" value="link"');
    const color = Object.values(appSnapshot().app!.theme.colors).find(Boolean)!;
    expect(html.toLowerCase()).toContain(color.toLowerCase());
    expect(server.calls.some((c) => c.query.get("surface") === "app")).toBe(true);
    // The rest of the host is still the site's.
    expect(await (await get(APP_ONLY, "/legal")).text()).toBe("site_not_published\n");
  });

  it("answers on a host with a site, in the site's design, with the challenge and the post", async () => {
    const { server, get, post } = setup({}, prepare);
    const res = await get(HOST, "/form/contact");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(server.calls.some((c) => c.query.get("surface") === "app")).toBe(false);
    expect((await get(APP_ONLY, "/_/forms/f1/challenge")).status).toBe(200);
    const sent = await post(APP_ONLY, "/_/forms/f1", { ...FIELDS, _next: "/form/contact" });
    expect(sent.status).toBe(303);
    expect(sent.headers.get("location")).toBe("/form/contact?sent=contact#form-contact");
  });

  it("carries source=app and theme= through a post, back to an address that holds sent=", async () => {
    const { server, get, post } = setup({}, (server) => {
      prepare(server);
      server.upsert("forms", { ...FORM, redirectUrl: "https://tickets.example/thanks" });
    });
    const res = await get(HOST, "/form/contact?source=app&theme=light&utm_source=x");
    const html = await res.text();
    expect(html).toContain('name="_source" value="app"');
    expect(html).toContain('name="_next" value="/form/contact?source=app&amp;theme=light"');
    expect(html).not.toContain("<header");
    const next = "/form/contact?source=app&theme=light";
    // The app closes its web view on `sent=`: the form's `redirectUrl` is not followed.
    const sent = await post(HOST, "/_/forms/f1", { ...FIELDS, _source: "app", _next: next });
    expect(sent.headers.get("location")).toBe(`${next}&sent=contact#form-contact`);
    expect(sourceSent(server)).toBe("app");
    const back = await get(HOST, `${next}&sent=contact`);
    expect(back.headers.get("cache-control")).toBe("no-store");
    expect(await back.text()).toContain("data-odeon-form-sent");
    expect(await (await get(HOST, `${next}&sent=contact`)).text()).not.toMatch(
      /http-equiv|tickets\.example/,
    );
    // The same form on its page in a browser comes back too, and the page sends the visitor on.
    const link = await post(HOST, "/_/forms/f1", {
      ...FIELDS,
      _source: "link",
      _next: "/form/contact",
    });
    expect(link.headers.get("location")).toBe("/form/contact?sent=contact#form-contact");
    const onward = await (
      await get(HOST, "/form/contact?sent=contact&url=https://evil.example")
    ).text();
    expect(onward).toContain(
      '<meta http-equiv="refresh" content="0;url=https://tickets.example/thanks"/>',
    );
    expect(onward).toContain('<a class="cta" href="https://tickets.example/thanks">');
    expect(onward).not.toContain("evil.example");
    expect(await (await get(HOST, "/form/contact")).text()).not.toContain("http-equiv");
    server.state.submit = () =>
      new Response(JSON.stringify({ error: { code: "challenge_invalid" } }), { status: 400 });
    const failed = await post(HOST, "/_/forms/f1", { ...FIELDS, _source: "app", _next: next });
    expect(failed.headers.get("location")).toBe(
      `${next}&error=contact&reason=verify#form-contact-error`,
    );
  });

  it("is no copy's to keep past the instant the form closes", async () => {
    const closing = (seconds: number) => (server: FakeServer) => {
      prepare(server);
      server.upsert("forms", {
        ...FORM,
        closesAt: new Date(Date.parse("2027-07-01T00:00:00Z") + seconds * 1000).toISOString(),
      });
    };
    const soon = await setup({}, closing(20)).get(HOST, "/form/contact");
    expect(soon.headers.get("cache-control")).toBe("public, max-age=20");
    expect(await soon.text()).toContain("<form");
    const closed = await setup({}, closing(0)).get(HOST, "/form/contact");
    expect(closed.headers.get("cache-control")).toMatch(/^public, max-age=60/);
    const html = await closed.text();
    expect(html).toContain("data-odeon-form-closed");
    expect(html).not.toContain("<form");
  });

  it("is a 404 for a form that is not public", async () => {
    const { server, get } = setup({}, prepare);
    for (const [host, path] of [
      [APP_ONLY, "/form/other"],
      [HOST, "/form/other"],
      [HOST, "/fr/form/other"],
    ] as const) {
      const res = await get(host, path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toBe("form_not_found\n");
    }
    // Unpublished: the form leaves the feed, and its page goes with it.
    server.remove("forms", "f1");
    server.emit("feed", { collection: "forms" });
    const end = Date.now() + 5_000;
    while ((await get(APP_ONLY, "/form/contact")).status !== 404) {
      if (Date.now() > end) throw new Error("still served");
      await tick(20);
    }
  });

  it("is the unavailable page for a suspended organization", async () => {
    const { get } = setup({}, (s) => {
      prepare(s);
      s.state.suspended = true;
    });
    for (const host of [HOST, APP_ONLY]) {
      const res = await get(host, "/form/contact");
      expect(res.status).toBe(503);
      expect(await res.text()).toContain("Temporarily unavailable");
    }
  });

  it("serves the locale's prefix, and redirects the default locale's", async () => {
    const { get } = setup({}, prepare);
    const res = await get(APP_ONLY, "/fr/form/contact");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-language")).toBe("fr");
    const html = await res.text();
    expect(html).toContain('<html lang="fr"');
    expect(html).toContain("Écrivez-nous");
    expect(html).toContain('name="_next" value="/fr/form/contact"');
    const site = await get(HOST, "/fr/form/contact");
    expect(site.status).toBe(200);
    const bare = await get(HOST, "/en/form/contact?x=1");
    expect(bare.status).toBe(301);
    expect(bare.headers.get("location")).toBe("/form/contact?x=1");
  });

  it("serves a form where a snapshot's formsUrl says its page is, for both kinds of address", async () => {
    const { get } = setup({}, prepare);
    const pageOf = (formsUrl: string) => new URL(`${formsUrl}/contact?source=app&theme=dark`);
    // On a hostname of the event, and under its id on a host that names none.
    const onHost = formPagesAddress(HOST, { siteUrl: null }, EVENT_ID)!;
    const byId = formPagesAddress(null, { siteUrl: "https://site.example/" }, EVENT_ID)!;
    for (const [address, host] of [
      [onHost, HOST],
      [byId, "site.example"],
    ] as const) {
      for (const [locale, lang, title] of [
        [null, "en", "Write to us"],
        ["fr", "fr", "Écrivez-nous"],
      ] as const) {
        const url = pageOf(formsUrlOf(address, locale));
        expect(url.host, url.href).toBe(host);
        const res = await get(host, `${url.pathname}${url.search}`);
        expect(res.status, url.href).toBe(200);
        const html = await res.text();
        expect(html, url.href).toContain(`<html lang="${lang}"`);
        expect(html, url.href).toContain(title);
      }
    }
    expect(formsUrlOf(onHost, "fr")).toBe(`https://${HOST}/fr/form`);
    expect(formsUrlOf(byId, "fr")).toBe(`https://site.example/form/${EVENT_ID}/fr`);
  });

  it("is no-store with sent or error", async () => {
    const { get } = setup({}, prepare);
    for (const query of ["sent=contact", "error=contact&reason=rate"]) {
      const res = await get(APP_ONLY, `/form/contact?${query}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
    }
  });

  it("carries no tracker, no page counter, no menu and no footer of the site", async () => {
    const { get } = setup({}, (s) => {
      prepare(s);
      s.publish(
        EVENT_ID,
        webSnapshot("en", (snapshot) => {
          snapshot.site!.trackers = [{ id: "a", kind: "plausible", value: "festival.example" }];
          snapshot.site!.measurement = true;
        }),
      );
    });
    expect(await (await get(HOST, "/")).text()).toContain('id="odeon-trackers"');
    const res = await get(HOST, "/form/contact");
    expect(res.headers.get("content-security-policy")).toContain("script-src 'self';");
    const html = await res.text();
    for (const absent of [
      "odeon-trackers",
      "/_/assets/trackers.",
      "odeon-insights",
      "/_/assets/insights.",
      "data-odeon-consent",
      "<nav",
      "<footer",
    ]) {
      expect(html, absent).not.toContain(absent);
    }
  });

  it("passes on _source as link or app from its page and web from a page's block, and nothing else", async () => {
    const { server, post } = setup({}, prepare);
    await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/form/contact", _source: "link" });
    expect(sourceSent(server)).toBe("link");
    await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/form/contact", _source: "app" });
    expect(sourceSent(server)).toBe("app");
    await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/legal", _source: "web" });
    expect(sourceSent(server)).toBe("web");
    for (const forged of ["APP", "LINK", "link ", ""]) {
      await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/legal", _source: forged });
      expect(sourceSent(server), forged).toBe("web");
    }
    await post(HOST, "/_/forms/f1", { ...FIELDS, _next: "/legal" });
    expect(sourceSent(server)).toBe("web");
  });

  it("serves an event by id under /form/{eventId} on a host that names no event, never on one that does", async () => {
    const { server, get, post } = setup({}, prepare);
    const base = `/form/${EVENT_ID}`;
    const res = await get("site.example", `${base}/contact`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const html = await res.text();
    expect(html).toContain(`action="${base}/_/forms/f1"`);
    expect(html).toContain(`data-odeon-form-challenge="${base}/_/forms/f1/challenge"`);
    expect(html).toContain(`name="_next" value="${base}/contact"`);
    expect(await (await get("site.example", `${base}/fr/contact`)).text()).toContain(
      `name="_next" value="${base}/fr/contact"`,
    );
    expect((await get("site.example", `${base}/_/forms/f1/challenge`)).status).toBe(200);
    const sent = await post("site.example", `${base}/_/forms/f1`, {
      ...FIELDS,
      _next: `${base}/fr/contact`,
      _source: "link",
    });
    expect(sent.status).toBe(303);
    expect(sent.headers.get("location")).toBe(`${base}/fr/contact?sent=contact#form-contact`);
    expect(sourceSent(server)).toBe("link");
    expect(JSON.parse(server.calls.at(-1)!.body!).locale).toBe("fr");
    // `_next` stays under the base.
    const away = await post("site.example", `${base}/_/forms/f1`, { ...FIELDS, _next: "/legal" });
    expect(away.headers.get("location")).toBe(`${base}/?sent=contact#form-contact`);
    expect((await get("site.example", `${base}/other`)).status).toBe(404);
    expect(
      (await get("site.example", "/form/e7e00000-0000-4000-8000-00000000ffff/contact")).status,
    ).toBe(404);
    expect((await get(HOST, `${base}/contact`)).status).toBe(404);
  });

  it("reads one segment under /form/{eventId} as a key and two as a locale and a key", async () => {
    const club = { ...FORM, id: "f2", key: "fr", title: "French club" };
    const { server, get, post } = setup({}, (s) => {
      prepare(s);
      s.upsert("forms", club);
      s.upsert("forms", { ...club, title: "Club français" }, "fr");
    });
    const base = `/form/${EVENT_ID}`;
    const bare = await get("site.example", `${base}/fr`);
    expect(bare.status).toBe(200);
    const html = await bare.text();
    expect(html).toContain("French club");
    expect(html).toContain(`name="_next" value="${base}/fr"`);
    const french = await get("site.example", `${base}/fr/fr`);
    expect(french.status).toBe(200);
    expect(await french.text()).toContain("Club français");
    expect(await (await get("site.example", `${base}/fr/contact`)).text()).toContain(
      "Écrivez-nous",
    );
    // The default locale's prefix still leads to the page without it.
    const prefixed = await get("site.example", `${base}/en/fr`);
    expect(prefixed.headers.get("location")).toBe(`${base}/fr`);
    // A post from the page of the key alone is in the default locale.
    await post("site.example", `${base}/_/forms/f2`, {
      ...FIELDS,
      _pow: "f2.c:42",
      _next: `${base}/fr`,
    });
    expect(JSON.parse(server.calls.at(-1)!.body!).locale).toBe("en");
  });
});

describe("loggedPath", () => {
  it("masks a preview's token and nothing else", () => {
    expect(loggedPath("/_/preview/abc.1.sig/fr/legal")).toBe("/_/preview/{token}/fr/legal");
    expect(loggedPath("/_/preview/abc.1.sig")).toBe("/_/preview/{token}");
    expect(loggedPath("/legal/_/preview/x")).toBe("/legal/_/preview/x");
  });
});

describe("a suspended organization", () => {
  const neutral = async (res: Response) => {
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain("Temporarily unavailable");
    // Nothing of the organization's: no title, theme or link of its site.
    expect(html).not.toContain("canonical");
    expect(html).not.toContain("/_/assets/");
    return html;
  };

  it("answers the neutral page on its hosts, and keeps the answer like a host lookup", async () => {
    const { server, get } = setup({}, (s) => (s.state.suspended = true));
    await neutral(await get(HOST, "/"));
    await neutral(await get(HOST, "/legal"));
    expect(server.count("/v1/site/host")).toBe(1);
    expect(server.count("/v1/snapshots/current")).toBe(0);
  });

  it("answers it in the visitor's language", async () => {
    const { get } = setup({}, (s) => (s.state.suspended = true));
    const html = await (await get(HOST, "/", { "accept-language": "fr-CA,fr;q=0.8" })).text();
    expect(html).toContain('<html lang="fr-CA">');
    expect(html).not.toContain("Temporarily unavailable");
  });

  it("drops the site it held once the pointer says so, on the fallback event too", async () => {
    const { server, get } = setup({ event: "demo" }, (s) => {
      s.hosts.clear();
      s.publish("demo", webSnapshot("en"));
    });
    expect((await get("any.example", "/")).status).toBe(200);
    server.state.suspended = true;
    // The pointer is asked again at the polling interval; until then the held site answers.
    const end = Date.now() + 15_000;
    while ((await get("any.example", "/")).status !== 503) {
      if (Date.now() > end) throw new Error("still served");
      await tick(200);
    }
    await neutral(await get("any.example", "/"));
  }, 20_000);
});
