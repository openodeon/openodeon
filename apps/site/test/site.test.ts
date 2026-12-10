// The site against the real API server, in-process on a fresh test database with the seeded
// fixture event (en default, fr enabled, its site published as version 1) and the live channel.
// Needs Docker for Postgres, or ODEON_TEST_PG_URL.
import { solveFormChallenge, statDayAt } from "@openodeon/core";
import {
  fixtureArticles,
  fixtureEdition,
  fixtureEvent,
  fixtureMedia,
  fixturePages,
} from "@openodeon/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled } from "../../server/test/v1/helpers.ts";
import {
  BASE_DOMAIN,
  clientOf,
  eventually,
  server,
  siteOn,
  zone,
  type TestServer,
} from "./helpers.ts";

const CUSTOM = "www.festival.example";
const SITEMAPS = "sitemaps.festival.example";
const PLATFORM = `festival-demo.${BASE_DOMAIN}`;
const ARTICLE = fixtureArticles[0]!;
const [HOME] = fixturePages;

let s: TestServer;
let t: ReturnType<typeof siteOn>;
let formId: string;

interface Domain {
  id: string;
  kind: string;
  hostname: string;
  host: string | null;
  status: string;
  dns: { records: { type: string; name: string; value: string }[] } | null;
}

beforeAll(async () => {
  s = await server("site-org");
  t = siteOn(s);
  formId = (
    await s.api<{ id: string }>("POST", `/v1/forms?event=${s.seed.eventId}`, {
      key: "contact",
      name: "Contact",
      fields: [
        { key: "name", type: "text", label: { en: "Your name" }, required: true },
        { key: "email", type: "email", label: { en: "Email" }, required: true },
      ],
      consentText: { en: "I accept." },
      status: "published",
    })
  ).id;
  // The fixture article goes out in March 2027 by the fixtures' clock: the server's clock is today's.
  await s.api("PATCH", `/v1/articles/${ARTICLE.id}`, { publishedAt: "2026-01-01T09:00:00Z" });
  await feedSettled(s.pool);
});
afterAll(async () => {
  t?.site.close();
  await s?.close();
});

const get = (path: string, headers: Record<string, string> = {}) => t.get(PLATFORM, path, headers);
const text = async (path: string) => (await get(path)).text();

describe("hosts, through the server's lookup", () => {
  it("serves the event at its platform hostname, and nothing at an unknown one", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toContain('<html lang="en"');
    expect(html).toContain(`<link rel="canonical" href="http://${PLATFORM}/"/>`);
    expect(html).toContain(`<link rel="alternate" hreflang="fr" href="http://${PLATFORM}/fr/"/>`);
    expect(html).toContain(
      `<link rel="alternate" hreflang="x-default" href="http://${PLATFORM}/"/>`,
    );
    const unknown = await t.get(`nobody.${BASE_DOMAIN}`, "/");
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe("host_not_found\n");
  });

  it("names itself as a web client, asks by event id and for the web surface", () => {
    expect(s.calls.length).toBeGreaterThan(0);
    for (const call of s.calls) {
      expect(clientOf(call)).toMatch(/^web\/\d+\.\d+\.\d+ \(proto 1; caps [0-9a-f]{64}\)$/);
    }
    const pointer = new URL(s.calls.find((c) => c.url.includes("/v1/snapshots/current"))!.url);
    expect(pointer.searchParams.get("event")).toBe(fixtureEvent.id);
    expect(pointer.searchParams.get("surface")).toBe("web");
    expect(pointer.searchParams.has("slug")).toBe(false);
  });

  it("a verified custom domain shows the site, and once primary the other names redirect to it", async () => {
    const added = await s.api<{ items: Domain[] }>(
      "POST",
      `/v1/site-domains?event=${s.seed.eventId}`,
      { hostname: CUSTOM },
    );
    const domain = added.items.find((d) => d.hostname === CUSTOM)!;
    // Pending: the name routes nowhere yet.
    expect((await t.get(CUSTOM, "/")).status).toBe(404);

    // What the instructions say: a CNAME to the event's platform hostname.
    const cname = domain.dns!.records.find((r) => r.type === "CNAME")!;
    expect(cname.value).toBe(PLATFORM);
    zone[`CNAME ${CUSTOM}`] = [cname.value];
    const verified = await s.api<Domain>("POST", `/v1/site-domains/${domain.id}/verify`);
    expect(verified.status).toBe("verified");

    // Verified and not primary: the site, canonical on the platform name, not indexed. A second
    // site process has not cached the miss.
    const fresh = siteOn(s);
    try {
      const shown = await fresh.get(CUSTOM, "/legal");
      expect(shown.status).toBe(200);
      expect(shown.headers.get("x-robots-tag")).toBe("noindex");
      expect(await shown.text()).toContain(
        `<link rel="canonical" href="http://${PLATFORM}/legal"/>`,
      );
    } finally {
      fresh.site.close();
    }

    await s.api("POST", `/v1/site-domains/${domain.id}/primary`);
    const primary = siteOn(s);
    try {
      const page = await primary.get(CUSTOM, "/legal");
      expect(page.status).toBe(200);
      expect(page.headers.get("x-robots-tag")).toBeNull();
      expect(await page.text()).toContain(`<link rel="canonical" href="http://${CUSTOM}/legal"/>`);
      const moved = await primary.get(PLATFORM, "/fr/legal?day=2027-07-10");
      expect(moved.status).toBe(301);
      expect(moved.headers.get("location")).toBe(`http://${CUSTOM}/fr/legal?day=2027-07-10`);
      expect(moved.headers.get("cache-control")).toBe("public, max-age=3600");
      expect((await primary.get(PLATFORM, "/_/host")).status).toBe(200);
      expect(await (await primary.get(CUSTOM, "/_/host")).json()).toEqual({
        host: CUSTOM,
        eventId: fixtureEvent.id,
        canonicalHost: CUSTOM,
        redirect: false,
        customDomain: true,
        app: false,
        tickets: true,
        attribution: true,
      });
    } finally {
      primary.site.close();
    }
    // The site of these tests cached the platform name before: it keeps serving it for a minute.
    await s.api("DELETE", `/v1/site-domains/${domain.id}`);
  });
});

describe("locales, slugs and detail pages", () => {
  it("serves an article's detail page under its page, in each locale's slugs", async () => {
    const en = await get(`/${HOME!.slug.en}/${ARTICLE.slug.en}`);
    expect(en.status).toBe(200);
    const html = await en.text();
    expect(html).toContain('data-page="article"');
    expect(html).toContain("Lineup 2027");
    expect(html).toContain(
      `<link rel="alternate" hreflang="fr" href="http://${PLATFORM}/fr/${HOME!.slug.fr}/${ARTICLE.slug.fr}"/>`,
    );
    const fr = await get(`/fr/${HOME!.slug.fr}/${ARTICLE.slug.fr}`);
    expect(fr.status).toBe(200);
    expect(await fr.text()).toContain("La programmation 2027 est là");
    // The article's English slug under the French prefix redirects to its French one.
    const crossed = await get(`/fr/${HOME!.slug.fr}/${ARTICLE.slug.en}`);
    expect(crossed.status).toBe(301);
    expect(crossed.headers.get("location")).toBe(`/fr/${HOME!.slug.fr}/${ARTICLE.slug.fr}`);
    // A scheduled article is not public yet.
    expect((await get(`/${HOME!.slug.en}/${fixtureArticles[1]!.slug.en}`)).status).toBe(404);
  });

  it("lists pages and detail pages in the sitemap of each locale on the event's own name, without noindex pages", async () => {
    // On the platform hostname the site is not for search engines: no sitemap, noindex.
    expect((await get("/sitemap.xml")).status).toBe(404);
    expect((await get("/sitemap-fr.xml")).status).toBe(404);
    expect((await get("/")).headers.get("x-robots-tag")).toBe("noindex");
    expect(await text("/robots.txt")).not.toContain("Sitemap:");

    const added = await s.api<{ items: Domain[] }>(
      "POST",
      `/v1/site-domains?event=${s.seed.eventId}`,
      { hostname: SITEMAPS },
    );
    const domain = added.items.find((d) => d.hostname === SITEMAPS)!;
    zone[`CNAME ${SITEMAPS}`] = [PLATFORM];
    await s.api("POST", `/v1/site-domains/${domain.id}/verify`);
    await s.api("POST", `/v1/site-domains/${domain.id}/primary`);
    const own = siteOn(s);
    try {
      const on = async (path: string) => (await own.get(SITEMAPS, path)).text();
      const index = await on("/sitemap.xml");
      expect(index).toContain(`<loc>http://${SITEMAPS}/sitemap-en.xml</loc>`);
      expect(index).toContain(`<loc>http://${SITEMAPS}/sitemap-fr.xml</loc>`);
      const fr = await on("/sitemap-fr.xml");
      expect(fr).toContain(`<loc>http://${SITEMAPS}/fr/</loc>`);
      expect(fr).toContain(`<loc>http://${SITEMAPS}/fr/${HOME!.slug.fr}/${ARTICLE.slug.fr}</loc>`);
      expect(fr).toContain(
        `<xhtml:link rel="alternate" hreflang="en" href="http://${SITEMAPS}/${HOME!.slug.en}/${ARTICLE.slug.en}"/>`,
      );
      // The legal notice is marked noindex.
      expect(fr).not.toContain("/legal");
      expect(await on("/robots.txt")).toContain(`Sitemap: http://${SITEMAPS}/sitemap.xml`);
      expect((await own.get(SITEMAPS, "/")).headers.get("x-robots-tag")).toBeNull();
    } finally {
      own.site.close();
      await s.api("DELETE", `/v1/site-domains/${domain.id}`);
    }
  });
});

describe("caching and changes", () => {
  it("makes no request of the server for a page it holds, while the stream is up", async () => {
    await get("/legal");
    await eventually(
      async () => t.site.stats().streamsUp,
      (up) => up === 1,
    );
    await get("/legal");
    const before = s.calls.length;
    for (let i = 0; i < 5; i++) expect((await get("/legal")).status).toBe(200);
    expect(s.calls.length).toBe(before);
  });

  it("a feed change reaches the page: an article renamed through the API", async () => {
    const path = `/${HOME!.slug.en}/${ARTICLE.slug.en}`;
    const before = await get(path);
    const etag = before.headers.get("etag")!;
    await eventually(
      async () => t.site.stats().streamsUp,
      (up) => up === 1,
    );
    s.calls.length = 0;
    await s.api("PATCH", `/v1/articles/${ARTICLE.id}`, {
      title: { en: "The lineup, revised", fr: "La programmation, revue" },
      seoTitle: null,
    });
    // No polling: the live stream announces the change.
    const after = await eventually(
      () => get(path),
      async (r) => (await r.clone().text()).includes("The lineup, revised"),
    );
    expect(await after.text()).toContain("The lineup, revised");
    expect(after.headers.get("etag")).not.toBe(etag);
    const reads = s.calls.filter((c) => c.url.includes("/v1/feeds/articles"));
    expect(reads.length).toBeGreaterThan(0);
    // Caught up from the cursor, not from the start.
    expect(reads.every((c) => /[?&]since=\d+/.test(c.url))).toBe(true);
    expect((await get(path, { "if-none-match": etag })).status).toBe(200);
    expect(await text(`/fr/${HOME!.slug.fr}/${ARTICLE.slug.fr}`)).toContain(
      "La programmation, revue",
    );
  });

  it("a publish invalidates the page cache through the layout event", async () => {
    const before = await get("/legal");
    const etag = before.headers.get("etag")!;
    await eventually(
      async () => t.site.stats().streamsUp,
      (up) => up === 1,
    );
    await s.api("PATCH", `/v1/site?event=${s.seed.eventId}`, {
      title: { en: "Demo Festival 2027", fr: "Festival démo 2027" },
    });
    // The draft changed, the live site did not.
    expect((await get("/legal", { "if-none-match": etag })).status).toBe(304);
    s.calls.length = 0;
    await s.api("POST", `/v1/site/publish?event=${s.seed.eventId}`, {});
    const after = await eventually(
      () => get("/legal"),
      (r) => r.headers.get("etag") !== etag,
    );
    expect(await after.text()).toContain("Demo Festival 2027");
    expect(s.calls.some((c) => c.url.includes("/v1/snapshots/current"))).toBe(true);
    expect(await text("/fr/legal")).toContain("Festival démo 2027");
  });

  it("unpublishing takes the site away, and publishing brings it back", async () => {
    await s.api("POST", `/v1/site/unpublish?event=${s.seed.eventId}`, {});
    const gone = await eventually(
      () => get("/legal"),
      (r) => r.status === 404,
    );
    expect(await gone.text()).toBe("site_not_published\n");
    await s.api("POST", `/v1/site/publish?event=${s.seed.eventId}`, {});
    const back = await eventually(
      () => get("/legal"),
      (r) => r.status === 200,
    );
    expect(back.status).toBe(200);
  });
});

describe("promos, through the server", () => {
  // The test server gives media items no public address, so no promo's image can show here: what
  // the site does with promos shows in the feeds it reads and in how long a page may be kept,
  // which ends when a promo of the page's slots starts. The site's clock is 2027-07-01T00:00Z.
  const maxAge = (r: Response) => Number(/max-age=(\d+)/.exec(r.headers.get("cache-control")!)![1]);
  const place = async (name: string, startsAt: string, status: "draft" | "published") => {
    const promo = await s.api<{ id: string }>("POST", `/v1/promos?event=${s.seed.eventId}`, {
      name,
      imageId: { en: fixtureMedia[2]!.id },
      link: { en: { kind: "url", url: "https://brand.example/" } },
    });
    await s.api("POST", "/v1/promo-entries", {
      editionId: fixtureEdition.id,
      promoId: promo.id,
      placements: [{ slot: "block", weight: 100 }],
      startsAt,
      status,
    });
    await feedSettled(s.pool);
    return promo.id;
  };

  it("never draws from an entry that is not public: a draft starting soon changes nothing", async () => {
    await place("Draft", "2027-07-01T00:00:20Z", "draft");
    for (let i = 0; i < 3; i++) {
      const res = await get("/");
      expect(maxAge(res)).toBe(60);
      expect(res.headers.get("cache-control")).toContain("stale-while-revalidate");
    }
  });

  it("a promo about to start ends the page's freshness when it does", async () => {
    await place("Soon", "2027-07-01T00:00:30Z", "published");
    const res = await eventually(
      () => get("/"),
      (r) => maxAge(r) <= 30,
    );
    expect(maxAge(res)).toBe(30);
    // The stale window would cross the start: it is dropped.
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    // A page without a slot keeps its minute.
    expect(maxAge(await get("/legal"))).toBe(60);
  });
});

describe("forms, through the server", () => {
  let senders = 0;
  /** A new address prefix for each post, so one test never meets another's rate limit. */
  const sender = () => `198.51.${++senders}.7`;

  async function solved(): Promise<string> {
    const res = await get(`/_/forms/${formId}/challenge`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { challenge, bits } = (await res.json()) as { challenge: string; bits: number };
    return (await solveFormChallenge(challenge, bits))!;
  }

  const post = (fields: Record<string, string>, address = sender()) =>
    t.site.request(`http://${PLATFORM}/_/forms/${formId}`, {
      method: "POST",
      headers: {
        host: PLATFORM,
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": address,
        "user-agent": "SiteTest/1.0",
      },
      body: new URLSearchParams(fields).toString(),
    });
  const ANSWERS = {
    _next: "/legal",
    _hp: "",
    _consent: "yes",
    _locale: "en",
    name: "Ada",
    email: "ada@example.org",
  };
  const stored = async () =>
    (
      await s.api<{
        items: {
          data: Record<string, unknown>;
          ipPrefix: string;
          userAgent: string;
          locale: string;
          consent: boolean;
          source: string;
        }[];
      }>("GET", `/v1/form-submissions?form=${formId}`)
    ).items;

  it("stores a post and redirects back with sent", async () => {
    const res = await post(
      { ...ANSWERS, _pow: await solved(), _next: "/fr/legal", _locale: "fr" },
      "203.0.113.77",
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fr/legal?sent=contact#form-contact");
    const [row] = await stored();
    expect(row).toMatchObject({
      data: { name: "Ada", email: "ada@example.org" },
      consent: true,
      locale: "fr",
      source: "web",
      // The server reads the visitor's address from the list the site forwards.
      ipPrefix: "203.0.113.0",
      userAgent: "SiteTest/1.0",
    });
    // The page it lands on is not cached.
    const landing = await get("/fr/legal?sent=contact");
    expect(landing.headers.get("cache-control")).toBe("no-store");
  });

  it("comes back with reason=verify without a solved challenge, and when one is replayed", async () => {
    const none = await post(ANSWERS);
    expect(none.headers.get("location")).toBe(
      "/legal?error=contact&reason=verify#form-contact-error",
    );
    const pow = await solved();
    expect((await post({ ...ANSWERS, _pow: pow })).headers.get("location")).toContain(
      "sent=contact",
    );
    expect((await post({ ...ANSWERS, _pow: pow })).headers.get("location")).toBe(
      "/legal?error=contact&reason=verify#form-contact-error",
    );
  });

  it("comes back with the fields that failed and why, never with what was typed", async () => {
    const res = await post({
      _next: "/legal",
      _pow: await solved(),
      name: "",
      email: "not an email",
    });
    expect(res.status).toBe(303);
    const location = res.headers.get("location")!;
    expect(location).toBe(
      `/legal?error=contact&fields=${encodeURIComponent("name:required,email:email,_consent:consent")}#form-contact-error`,
    );
    expect(location).not.toContain("not");
  });

  it("comes back with reason=rate past the limit of an address", async () => {
    const address = sender();
    const locations: string[] = [];
    for (let i = 0; i < 6; i++) {
      locations.push(
        (await post({ ...ANSWERS, _pow: await solved() }, address)).headers.get("location")!,
      );
    }
    expect(locations.slice(0, 5).every((l) => l.includes("sent=contact"))).toBe(true);
    expect(locations[5]).toBe("/legal?error=contact&reason=rate#form-contact-error");
  });

  it("comes back with reason=server when the server refuses the body", async () => {
    const res = await post({ ...ANSWERS, _pow: await solved(), name: "x".repeat(80_000) });
    expect(res.headers.get("location")).toBe(
      "/legal?error=contact&reason=server#form-contact-error",
    );
  });

  it("answers 404 for a form that is not public on this site", async () => {
    const draft = await s.api<{ id: string }>("POST", `/v1/forms?event=${s.seed.eventId}`, {
      key: "draft",
      name: "Draft",
      fields: [{ key: "name", type: "text", label: { en: "Name" } }],
      status: "draft",
    });
    const res = await t.site.request(`http://${PLATFORM}/_/forms/${draft.id}`, {
      method: "POST",
      headers: { host: PLATFORM, "content-type": "application/x-www-form-urlencoded" },
      body: "name=Ada",
    });
    expect(res.status).toBe(404);
    expect((await get(`/_/forms/${draft.id}/challenge`)).status).toBe(404);
    expect((await get("/form/draft")).status).toBe(404);
  });

  it("serves the form's own page with the site unpublished, and its post is stored as link", async () => {
    await s.api("POST", `/v1/site/unpublish?event=${s.seed.eventId}`, {});
    try {
      await eventually(
        () => get("/legal"),
        (r) => r.status === 404,
      );
      const page = await get("/form/contact");
      expect(page.status).toBe(200);
      expect(page.headers.get("x-robots-tag")).toBe("noindex");
      const html = await page.text();
      expect(html).toContain('name="_source" value="link"');
      // Without a site, the page reads the event's app snapshot.
      expect(s.calls.some((c) => new URL(c.url).searchParams.get("surface") === "app")).toBe(true);
      const res = await post({
        ...ANSWERS,
        _pow: await solved(),
        _next: "/form/contact",
        _source: "link",
      });
      expect(res.headers.get("location")).toBe("/form/contact?sent=contact#form-contact");
      expect((await stored()).filter((r) => r.source === "link")).toHaveLength(1);
    } finally {
      await s.api("POST", `/v1/site/publish?event=${s.seed.eventId}`, {});
      await eventually(
        () => get("/legal"),
        (r) => r.status === 200,
      );
    }
  });
});

describe("hits, through the server", () => {
  const send = (body: Record<string, unknown>, userAgent = "Mozilla/5.0 SiteTest/1.0") =>
    t.site.request(`http://${PLATFORM}/_/hit`, {
      method: "POST",
      headers: {
        host: PLATFORM,
        "content-type": "text/plain;charset=UTF-8",
        "x-forwarded-for": "203.0.113.50",
        "user-agent": userAgent,
      },
      body: JSON.stringify(body),
    });

  it("counts page views, the day's visitor and the referrer, and not a bot or the site's own name", async () => {
    const view = { v: 1, m: "page_view", k: "page", id: HOME!.id };
    expect((await send({ ...view, ref: { k: "host", id: "news.example" } })).status).toBe(204);
    expect((await send({ ...view, ref: { k: "host", id: PLATFORM } })).status).toBe(204);
    expect((await send(view, "Mozilla/5.0 (compatible; Googlebot/2.1)")).status).toBe(204);
    expect((await send({ v: 1, m: "ticket_click" })).status).toBe(204);
    const day = statDayAt(fixtureEdition.timeZone);
    const website = async () =>
      (
        await s.api<{
          website: {
            pageViews: number;
            visitors: number;
            ticketClicks: number;
            referrers: unknown[];
          };
        }>("GET", `/v1/insights?event=${s.seed.eventId}&section=website&from=${day}&to=${day}`)
      ).website;
    // The server sums hits in memory and writes them about once a second.
    await expect.poll(website, { timeout: 10_000, interval: 100 }).toMatchObject({
      pageViews: 2,
      visitors: 1,
      ticketClicks: 1,
      referrers: [{ kind: "host", value: "news.example", visits: 1 }],
    });
  });
});
