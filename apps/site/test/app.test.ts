// The site's routes against an API server in memory: what each host and path answers, with which
// headers.
import { afterEach, describe, expect, it } from "vitest";
import { loadClientAssets } from "@openodeon/renderer-web/client-assets";
import { createSite, type SiteOptions } from "../src/app.ts";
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

  it("values that pick nothing share the plain page's entry, and real picks have their own", async () => {
    const TAG = "7a900000-0000-4000-8000-0000000000f1";
    const OTHER = "7a900000-0000-4000-8000-0000000000f2";
    const { get, site } = setup({}, (s) => {
      for (const [id, position] of [
        [TAG, 0],
        [OTHER, 1],
      ] as const) {
        s.upsert("tags", { id, kind: "genre", name: `Genre ${position}`, position });
        s.upsert("sessions", {
          id: id.replace("7a9", "5e5"),
          title: `Set ${position}`,
          startsAt: `2027-07-1${position}T18:00:00Z`,
          tagIds: [id],
        });
      }
      s.publish(
        EVENT_ID,
        webSnapshot("en", (snap) => {
          snap.pages![1]!.blocks = [
            {
              id: "t",
              type: "schedule@1",
              variant: "timetable",
              props: { query: { source: "sessions", sort: "start" }, filterByTagKind: "genre" },
            },
          ];
        }),
      );
    });
    const plain = await get(HOST, "/legal");
    for (const query of [
      "tag=junk",
      "day=junk",
      "day=2027-07-20",
      "page=2",
      "month=2027-07",
      "place=x&type=y&season=z&tag.mood=q",
      "reason=rate&fields=a:b",
      "utm_source=mail",
    ]) {
      const res = await get(HOST, `/legal?${query}`);
      expect(res.headers.get("etag"), query).toBe(plain.headers.get("etag"));
      expect(site.stats().pages, query).toBe(1);
    }
    const day = await get(HOST, "/legal?day=2027-07-11&tag=junk");
    expect(await day.text()).toContain("Set 1");
    expect(site.stats().pages).toBe(2);
    const picked = await get(HOST, `/legal?tag=${TAG}`);
    expect(picked.headers.get("etag")).not.toBe(plain.headers.get("etag"));
    expect(site.stats().pages).toBe(3);
    // One pick, however it is written.
    await get(HOST, `/legal?tag=${TAG},${OTHER}`);
    await get(HOST, `/legal?tag=${OTHER},junk,${TAG}`);
    expect(site.stats().pages).toBe(4);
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
      { address: () => "172.18.0.5" },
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
      { address: () => "172.18.0.5" },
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

  it("shows on a page the site holds once the pointer says so, and ends when it is lifted", async () => {
    const { server, get } = setup();
    expect((await get(HOST, "/legal")).status).toBe(200);
    await tick(20);
    server.state.suspended = true;
    server.emit("layout");
    await tick(20);
    await neutral(await get(HOST, "/legal"));
    server.state.suspended = false;
    server.emit("layout");
    await tick(20);
    expect((await get(HOST, "/legal")).status).toBe(200);
  });
});
