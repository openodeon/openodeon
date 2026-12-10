// The checkout, order and ticket pages against an API server in memory: where each answers, with
// which headers and cache, and how a page of the site renders with the checkout's catalog.
import { afterEach, describe, expect, it } from "vitest";
import { createSite, loggedPath } from "../src/app.ts";
import { ticketingPage } from "../src/headers.ts";
import { addressLocale, pageToken } from "../src/tickets.ts";
import { appSnapshot, EVENT_ID, fakeServer, webSnapshot } from "./fake-server.ts";

const HOST = "festival.example";
const NO_EVENT = "site.install.example";
const ORDER = "0b000000-0000-4000-8000-000000000001.AAAAAAAAAAAAAAAAAAAAAA";
const VIEW = "0c000000-0000-4000-8000-000000000001.v.AAAAAAAAAAAAAAAAAAAAAA";
const SESSION = "5e000000-0000-4000-8000-000000000001";
const TYPE = "7e000000-0000-4000-8000-000000000001";

const sites: { close(): void }[] = [];
afterEach(() => {
  for (const s of sites.splice(0)) s.close();
});

function setup(open = true) {
  const server = fakeServer();
  server.hosts.set(HOST, {
    eventId: EVENT_ID,
    canonicalHost: HOST,
    redirect: false,
    customDomain: true,
    app: false,
    tickets: true,
    attribution: true,
  });
  server.publish(EVENT_ID, webSnapshot("en"));
  server.publish(EVENT_ID, webSnapshot("fr"));
  server.upsert("ticket-types", {
    id: TYPE,
    name: "Festival pass",
    kind: "admission",
    scope: "edition",
    price: 12000,
    position: 0,
    status: "published",
  });
  if (open) {
    server.state.checkout = {
      open: true,
      currency: "EUR",
      terms: "No refunds.",
      orderButtonLabel: "Buy now",
      questions: [],
      sessions: { [SESSION]: [{ ticketTypeId: TYPE, price: 900 }] },
    };
  }
  const logs: [string, Record<string, unknown>][] = [];
  const site = createSite({
    apiUrl: "http://api.test",
    fetch: server.fetch,
    now: () => new Date("2027-07-01T00:00:00Z"),
    log: (event, fields) => logs.push([event, fields]),
    streams: false,
  });
  sites.push(site);
  const get = (host: string, path: string, headers: Record<string, string> = {}) =>
    site.request(`https://${host}${path}`, { headers: { host, ...headers } });
  return { server, get, logs };
}

describe("the checkout", () => {
  it("is one page for every visitor and query, kept a minute, with Stripe in form-action", async () => {
    const { server, get } = setup();
    const res = await get(HOST, "/tickets?session=x&test=not-the-key");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/^public, max-age=60/);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("content-security-policy")).toContain(
      "form-action 'self' https://checkout.stripe.com",
    );
    const html = await res.text();
    expect(html).toContain('id="odeon-checkout"');
    expect(html).toContain("<noscript>");
    expect(html).toContain("Festival pass");
    expect(html).toContain("Buy now");
    expect(html).toContain(`/_/api/v1/events/${EVENT_ID}`);
    // No menu, no trackers.
    expect(html).not.toContain("data-odeon-menu");
    const again = await (await get(HOST, "/tickets?other=1")).text();
    expect(again).toBe(html);
    // The catalog once, and the test catalog the key asked for.
    expect(server.count(`/v1/events/${EVENT_ID}/checkout`)).toBe(2);
  });

  it("holds no hidden or code-only type, and is the same bytes whatever the query", async () => {
    const { server, get } = setup();
    const CREW = "7e000000-0000-4000-8000-0000000000c1";
    const PRESS = "7e000000-0000-4000-8000-0000000000c2";
    server.upsert("ticket-types", {
      id: CREW,
      name: "Crew wristband",
      kind: "admission",
      scope: "edition",
      price: 0,
      position: 1,
      status: "published",
      requiresCode: true,
    });
    // The feed never serves a hidden type; the page leaves one out even if it did.
    server.upsert("ticket-types", {
      id: PRESS,
      name: "Press accreditation",
      kind: "admission",
      scope: "edition",
      price: 0,
      position: 2,
      status: "published",
      hidden: true,
    });
    const pages = await Promise.all(
      [
        "/tickets",
        `/tickets?code=CREW-2027&${CREW}=2`,
        `/tickets?session=${SESSION}&source=web`,
        `/tickets?test=not-the-key&${PRESS}=1&utm_source=mail`,
      ].map(async (path) => {
        const res = await get(HOST, path);
        expect(res.headers.get("cache-control")).toMatch(/^public, max-age=60/);
        return new Uint8Array(await res.arrayBuffer());
      }),
    );
    const html = new TextDecoder().decode(pages[0]);
    expect(html).toContain("Festival pass");
    for (const leak of ["Crew wristband", CREW, "Press accreditation", PRESS, "CREW-2027"]) {
      expect(html).not.toContain(leak);
    }
    for (const page of pages.slice(1))
      expect(Buffer.from(page).equals(Buffer.from(pages[0]!))).toBe(true);
  });

  it("is drawn in the live app's look for an app's browser, one copy for every such visitor", async () => {
    const { server, get } = setup();
    server.publishApp(
      EVENT_ID,
      appSnapshot("en", (snap) => {
        snap.app!.theme = {
          ...snap.app!.theme,
          colors: { background: "#101820", text: "#f5f5f5", primary: "#ffb000" },
          radius: "large",
        };
      }),
    );
    const site = await (await get(HOST, "/tickets")).text();
    expect(site).not.toContain("from-app");
    // The checkout loads its own module, not the order and ticket pages'.
    expect(site).toMatch(/<script type="module" src="\/_\/assets\/checkout\.[0-9a-f]+\.js">/);
    expect(site).not.toMatch(/\/_\/assets\/tickets\.[0-9a-f]+\.js/);
    expect(site).toContain('class="bar');
    const paths = [
      "/tickets?source=app",
      `/tickets?source=go&session=${SESSION}`,
      // A colour in the address is never written anywhere.
      "/tickets?source=app&theme=%23ff0000&background=red&primary=%3C/style%3E",
    ];
    const pages = await Promise.all(
      paths.map(async (path) => {
        const res = await get(HOST, path);
        expect(res.headers.get("cache-control")).toMatch(/^public, max-age=60/);
        return res.text();
      }),
    );
    const app = pages[0]!;
    expect(app).toContain('class="tickets-page from-app"');
    // No bar with the event's logo: the in-app browser's own is there.
    expect(app).not.toContain('class="bar');
    // The app's palette, with its text colours worked out, and its system font.
    expect(app).toContain("--bg:#101820");
    expect(app).toContain("--primary:#ffb000");
    expect(app).toContain('<meta name="theme-color" content="#101820"/>');
    expect(app).toMatch(/\.from-app\{--font-display:[^;]*system-ui/);
    expect(app).toContain("color-scheme:dark");
    expect(app).not.toContain('rel="preload" as="font"');
    for (const page of pages.slice(1)) expect(page).toBe(app);
    for (const leak of ["#ff0000", ":red", "</style></style>"]) expect(app).not.toContain(leak);
    // The test checkout's key stays in its own copy, never kept: drawn for the app too.
    expect(server.count(`/v1/events/${EVENT_ID}/checkout`)).toBe(1);
  });

  it("takes the apps' shell colours for an app's browser when no app is published", async () => {
    const { get } = setup();
    const page = await (await get(HOST, "/tickets?source=app")).text();
    expect(page).toContain('class="tickets-page from-app"');
    expect(page).toContain("color-scheme:light");
    expect(page).toContain('<meta name="theme-color" content="#ffffff"/>');
  });

  it("speaks a locale of the event under its prefix, and leaves other first segments to pages", async () => {
    const { get } = setup();
    const fr = await get(HOST, "/fr/tickets");
    expect(fr.status).toBe(200);
    expect(await fr.text()).toContain('lang="fr"');
    expect((await get(HOST, "/nope/tickets")).status).toBe(404);
  });

  it("says sales are closed when the edition does not sell", async () => {
    const { get } = setup(false);
    const html = await (await get(HOST, "/tickets")).text();
    expect(html).not.toContain("data-tp-step");
    expect(html).toContain("not on sale");
  });

  it("renders the test checkout for the edition's key, while sales are closed too, never kept", async () => {
    const { server, get } = setup(false);
    const res = await get(HOST, "/tickets?test=staff-test-key&source=go");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const html = await res.text();
    expect(html).toContain("data-tp-step");
    expect(html).toContain('"open":true,"test":true');
    // A key that is not the edition's gets the page every visitor gets.
    const wrong = await get(HOST, "/tickets?test=other");
    expect(wrong.headers.get("cache-control")).toMatch(/^public, max-age=60/);
    const plain = await wrong.text();
    expect(plain).not.toContain("data-tp-step");
    expect(plain).toContain("not on sale");
    expect(server.count(`/v1/events/${EVENT_ID}/checkout`)).toBe(3);
  });

  it("answers under the event's id on a host that names no event, and only there", async () => {
    const { get } = setup();
    expect((await get(NO_EVENT, `/tickets/${EVENT_ID}`)).status).toBe(200);
    const fr = await get(NO_EVENT, `/tickets/${EVENT_ID}/fr`);
    expect(await fr.text()).toContain('lang="fr"');
    expect((await get(NO_EVENT, `/tickets/${EVENT_ID}/xx`)).status).toBe(404);
    expect((await get(HOST, `/tickets/${EVENT_ID}`)).status).toBe(404);
  });
});

describe("the order and ticket pages", () => {
  it("are private, unindexed and sent with no referrer, and read no catalog", async () => {
    const { server, get } = setup();
    for (const path of [`/order/${ORDER}`, `/ticket/${VIEW}`, `/fr/order/${ORDER}`]) {
      const res = await get(HOST, path);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(res.headers.get("etag")).toBeNull();
      expect(await res.text()).toContain('<meta name="robots" content="noindex"/>');
    }
    expect(server.count(`/v1/events/${EVENT_ID}/checkout`)).toBe(0);
  });

  it("are drawn in the app's look for an app's browser", async () => {
    const { server, get } = setup();
    server.publishApp(
      EVENT_ID,
      appSnapshot("en", (snap) => {
        snap.app!.theme = { ...snap.app!.theme, colors: { background: "#fdf6e3" } };
      }),
    );
    const web = await (await get(HOST, `/order/${ORDER}`)).text();
    expect(web).not.toContain("from-app");
    for (const path of [`/order/${ORDER}?source=app`, `/ticket/${VIEW}?source=go`]) {
      const res = await get(HOST, path);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      const html = await res.text();
      expect(html).toContain('class="tickets-page from-app"');
      expect(html).toContain("--bg:#fdf6e3");
      expect(html).not.toContain('class="bar');
    }
  });

  it("speak the locale their address names, as the site's pages do, whatever the browser asks", async () => {
    const { get } = setup();
    const bare = await (await get(HOST, `/order/${ORDER}`, { "accept-language": "fr" })).text();
    expect(bare).toContain('lang="en"');
    const fr = await (await get(HOST, `/fr/ticket/${VIEW}`)).text();
    expect(fr).toContain('lang="fr"');
    // Its links stay in its locale: the checkout, the order and the ticket pages.
    expect(fr).toContain('"checkout":"/fr/tickets"');
    expect(fr).toContain('"ticketBase":"/fr/ticket"');
    expect((await get(HOST, `/xx/order/${ORDER}`)).status).toBe(404);
  });

  it("refuse a token of the other kind or none", async () => {
    const { get } = setup();
    expect((await get(HOST, `/order/${VIEW}`)).status).toBe(404);
    expect((await get(HOST, `/ticket/${ORDER}`)).status).toBe(404);
    const res = await get(HOST, "/order/nope");
    expect(res.status).toBe(404);
  });

  it("answer under the event's id on a host that names no event", async () => {
    const { get } = setup();
    const res = await get(NO_EVENT, `/order/${EVENT_ID}/${ORDER}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"ticketBase":"/ticket/' + EVENT_ID + '"');
    const fr = await (await get(NO_EVENT, `/order/${EVENT_ID}/fr/${ORDER}`)).text();
    expect(fr).toContain('lang="fr"');
    expect(fr).toContain(`"orderBase":"/order/${EVENT_ID}/fr"`);
    expect(fr).toContain(`"checkout":"/tickets/${EVENT_ID}/fr"`);
    expect((await get(NO_EVENT, `/order/${EVENT_ID}/en/${ORDER}`)).status).toBe(404);
    expect((await get(NO_EVENT, `/order/${EVENT_ID}/xx/${ORDER}`)).status).toBe(404);
    expect((await get(HOST, `/order/${EVENT_ID}/${ORDER}`)).status).toBe(404);
  });
});

describe("the site's pages", () => {
  it("hold the link to the checkout while the edition sells", async () => {
    const open = setup();
    const html = await (await open.get(HOST, "/")).text();
    expect(html).toContain(`data-odeon-basket="${EVENT_ID}"`);
    const closed = setup(false);
    expect(await (await closed.get(HOST, "/")).text()).not.toContain("data-odeon-basket");
  });

  it("render without the catalog when it cannot be read, and say so in the log", async () => {
    const { server, get, logs } = setup();
    server.state.checkout = null;
    expect((await get(HOST, "/")).status).toBe(200);
    expect(logs.some(([event]) => event === "site.tickets_catalog_failed")).toBe(true);
  });
});

describe("helpers", () => {
  it("names the ticketing pages for their headers", () => {
    expect(ticketingPage("/tickets")).toBe("checkout");
    expect(ticketingPage("/fr/tickets")).toBe("checkout");
    expect(ticketingPage(`/tickets/${EVENT_ID}/fr`)).toBe("checkout");
    expect(ticketingPage(`/order/${ORDER}`)).toBe("private");
    expect(ticketingPage(`/fr/order/${ORDER}`)).toBe("private");
    expect(ticketingPage(`/ticket/${EVENT_ID}/${VIEW}`)).toBe("private");
    expect(ticketingPage("/programme")).toBeNull();
  });

  it("takes an order's token on /order and a ticket's on /ticket", () => {
    expect(pageToken("order", ORDER)).toBe(true);
    expect(pageToken("ticket", VIEW)).toBe(true);
    expect(pageToken("order", VIEW)).toBe(false);
    expect(pageToken("ticket", "x")).toBe(false);
  });

  it("reads the locale an address names in a segment of its own", () => {
    const event = { defaultLocale: "en", enabledLocales: ["en", "fr", "pt-BR"] };
    expect(addressLocale("/fr", event)).toEqual({ locale: "fr" });
    expect(addressLocale("/pt-BR", event)).toEqual({ locale: "pt-BR" });
    expect(addressLocale("/en", event)).toBeNull();
    expect(addressLocale("", event)).toEqual({});
  });

  it("never logs an order's or a ticket's token", () => {
    expect(loggedPath(`/order/${ORDER}`)).toBe("/order/{token}");
    expect(loggedPath(`/ticket/${EVENT_ID}/${VIEW}`)).toBe(`/ticket/${EVENT_ID}/{token}`);
    expect(loggedPath(`/pt-BR/order/${ORDER}`)).toBe("/pt-BR/order/{token}");
    expect(loggedPath(`/order/${EVENT_ID}/fr/${ORDER}`)).toBe(`/order/${EVENT_ID}/fr/{token}`);
    expect(loggedPath(`/_/api/v1/events/${EVENT_ID}/orders/${ORDER}/pay`)).toBe(
      `/_/api/v1/events/${EVENT_ID}/orders/{token}/pay`,
    );
    expect(loggedPath(`/_/api/v1/events/${EVENT_ID}/orders/challenge`)).toBe(
      `/_/api/v1/events/${EVENT_ID}/orders/challenge`,
    );
    expect(loggedPath("/tickets")).toBe("/tickets");
  });
});
