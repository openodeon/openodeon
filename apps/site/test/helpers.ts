// The site against the real API server, in-process on a fresh test database with the seeded
// fixture event (en default, fr enabled, its site published as version 1). The server runs with
// a base domain, a fake DNS resolver, a form secret and the live channel.
import { createKeyring, seedFixtures, type DnsResolver, type SeedResult } from "@openodeon/core";
import { createDb } from "../../../packages/db/src/index.ts";
import { CLIENT_HEADER } from "@openodeon/schema";
import { createApp } from "../../server/src/app.ts";
import { startLive, type Live } from "../../server/src/live/index.ts";
import { createLogger } from "../../server/src/log.ts";
import { localFiles, testContainer, testServer } from "../../server/test/helpers.ts";
import { createSite, type SiteOptions } from "../src/app.ts";

export const BASE_DOMAIN = "sites.odeon.test";
export const FORM_SECRET = "site-test-secret-site-test-secret-0123456789";

/** The zone the fake resolver answers from: `"<type> <name>"` to its records. */
export const zone: Record<string, string[]> = {};
const lookup = (type: string) => async (name: string) => zone[`${type} ${name}`] ?? [];
const resolver: DnsResolver = {
  cname: lookup("CNAME"),
  a: lookup("A"),
  aaaa: lookup("AAAA"),
  txt: lookup("TXT"),
};

export type TestServer = Awaited<ReturnType<typeof server>>;

/** The API server with the fixture event, and a second app that serves its live channel. */
export async function server(slug: string) {
  const s = await testServer(localFiles(), {
    site: {
      baseDomain: BASE_DOMAIN,
      apiHost: "api.odeon.test",
      ipv4: [],
      ipv6: [],
      keys: createKeyring(FORM_SECRET),
      resolver,
    },
    // The auth secret signs preview links and form challenges.
    config: { authSecret: FORM_SECRET, forms: { powBits: 8 } },
  });
  const cookie = await s.signIn(`${slug}@example.test`);
  const orgId = await s.createOrg(cookie, slug);
  const db = createDb(s.pool);
  const seed: SeedResult = await seedFixtures(db, orgId);
  const live: Live = startLive({
    connectionString: s.appUrl,
    log: createLogger(() => {}),
    maxSubscribers: 100,
    debounceMs: 20,
    statsIntervalMs: 0,
  });
  const liveApp = createApp(
    testContainer({ pool: s.pool, log: createLogger(() => {}), live: live.hub }),
  );
  /** Every request the site made of the server. */
  const calls: { url: string; method: string; headers: Headers }[] = [];
  let down = false;
  const fetch: NonNullable<SiteOptions["fetch"]> = (url, init) => {
    calls.push({ url, method: init.method ?? "GET", headers: new Headers(init.headers) });
    if (down) return Promise.reject(new Error("connection refused"));
    const app = new URL(url).pathname === "/v1/live" ? liveApp : s.app;
    return Promise.resolve(app.request(url, init));
  };
  const api = async <T = Record<string, unknown>>(method: string, path: string, body?: unknown) => {
    const res = await s.request(path, {
      method,
      cookie,
      ...(body !== undefined ? { json: body } : {}),
    });
    const text = await res.text();
    if (res.status >= 400) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return (text ? JSON.parse(text) : {}) as T;
  };
  return {
    ...s,
    db,
    cookie,
    orgId,
    seed,
    live,
    liveApp,
    calls,
    fetch,
    api,
    /** Makes every request of the site fail, as when the server is restarting. */
    setDown: (value: boolean) => (down = value),
    close: async () => {
      await live.close();
      await s.close();
    },
  };
}

/** A site over the test server. `host` requests it as a visitor of that hostname would. */
export function siteOn(s: TestServer, options: Partial<SiteOptions> = {}) {
  const site = createSite({
    apiUrl: "http://api.test",
    fetch: s.fetch,
    // Before the fixture edition (9 to 11 July 2027).
    now: () => new Date("2027-07-01T00:00:00Z"),
    log: () => {},
    live: { retryMs: 50 },
    ...options,
  });
  const get = async (host: string, path: string, headers: Record<string, string> = {}) =>
    site.request(`http://${host}${path}`, { headers: { host, ...headers } });
  return { site, get };
}

export async function eventually<T>(
  fn: () => Promise<T>,
  ok: (value: T) => boolean | Promise<boolean>,
  ms = 10_000,
): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if ((await ok(value)) || Date.now() > until) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
}

export const clientOf = (call: { headers: Headers }) => call.headers.get(CLIENT_HEADER);
