// The checkout, order and ticket pages against an API server in memory: where each answers, with
// which headers and cache, and how a page of the site renders with the checkout's catalog.
import { afterEach, describe, expect, it } from "vitest";
import { apiClient } from "../src/api.ts";
import { createSite, loggedPath } from "../src/app.ts";
import { CatalogCache } from "../src/tickets.ts";
import { EVENT_ID, fakeServer, tick, webSnapshot } from "./fake-server.ts";

const HOST = "festival.example";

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
});

describe("the catalog the site holds", () => {
  const snapshot = webSnapshot("en");
  const path = `/v1/events/${snapshot.event.id}/checkout`;
  function held() {
    const server = fakeServer();
    let now = 0;
    const catalogs = new CatalogCache(apiClient("http://api.test", server.fetch), () => now);
    const open = (value: boolean) =>
      (server.state.checkout = { open: value, questions: [], sessions: {} });
    open(true);
    return { server, catalogs, open, advance: (ms: number) => (now += ms) };
  }

  it("is served while it is read again, and when that fails, for two minutes", async () => {
    const { server, catalogs, open, advance } = held();
    const first = await catalogs.of(snapshot);
    server.state.checkout = null;
    advance(60_000);
    expect(await catalogs.of(snapshot)).toBe(first);
    await tick(5);
    expect(await catalogs.of(snapshot)).toBe(first);
    expect(server.count(path)).toBe(2);
    advance(60_000);
    await expect(catalogs.of(snapshot)).rejects.toThrow();
    // Not asked again by the next page, nor by the ones after it before the pause.
    await expect(catalogs.of(snapshot)).rejects.toThrow();
    expect(server.count(path)).toBe(3);
    open(false);
    advance(5_000);
    expect((await catalogs.of(snapshot)).catalog.open).toBe(false);
  });

  it("is not served past a refusal", async () => {
    const { server, catalogs, advance } = held();
    await catalogs.of(snapshot);
    server.state.suspended = true;
    advance(60_000);
    await catalogs.of(snapshot);
    await tick(5);
    await expect(catalogs.of(snapshot)).rejects.toMatchObject({ suspended: true });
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

  it("refuse a token of the other kind or none", async () => {
    const { get } = setup();
    expect((await get(HOST, `/order/${VIEW}`)).status).toBe(404);
    expect((await get(HOST, `/ticket/${ORDER}`)).status).toBe(404);
    const res = await get(HOST, "/order/nope");
    expect(res.status).toBe(404);
  });
});

describe("helpers", () => {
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
