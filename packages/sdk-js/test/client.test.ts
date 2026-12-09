/** The runtime against a mock fetch: URLs, headers, bodies, errors, pagination and feed syncs. */
import { describe, expect, it } from "vitest";
import {
  CLIENT_HEADER_VALUE,
  createClient,
  OdeonApiError,
  paginate,
  pages,
  PROTO,
  SDK_VERSION,
  syncFeed,
  type FeedState,
} from "../src/index.ts";
import pkg from "../package.json" with { type: "json" };

interface Call {
  url: URL;
  method: string;
  headers: Headers;
  body: string | undefined;
  credentials: RequestInit["credentials"];
}

/** A fetch that records each request and answers with the next of `responses`. */
function mockFetch(...responses: (Response | ((c: Call) => Response))[]) {
  const calls: Call[] = [];
  const fetch = async (input: string, init: RequestInit) => {
    const call: Call = {
      url: new URL(input),
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: typeof init.body === "string" ? init.body : undefined,
      credentials: init.credentials,
    };
    calls.push(call);
    const next = responses.shift();
    if (!next) throw new Error(`unexpected request ${call.method} ${input}`);
    return typeof next === "function" ? next(call) : next;
  };
  return { fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const BASE = "https://odeon.example.org";
const session = {
  id: "00000000-0000-4000-8000-000000000001",
  label: { en: "Talk" },
  position: 0,
  status: "draft",
  schemaVersion: 1,
  editionId: "00000000-0000-4000-8000-0000000000e1",
  updatedAt: "2027-01-01T00:00:00.000001Z",
  createdAt: "2027-01-01T00:00:00Z",
} as const;

describe("requests", () => {
  it("prefixes /v1, encodes path parameters and sends the query", async () => {
    const m = mockFetch(json(session), json({ items: [], nextCursor: null }));
    const c = createClient({ baseUrl: `${BASE}/`, fetch: m.fetch });
    await c.sessions.get("a b/c");
    await c.sessions.list({ edition: "e1", status: "published", limit: 10, tag: undefined });
    expect(m.calls[0]!.url.href).toBe(`${BASE}/v1/sessions/a%20b%2Fc`);
    expect(m.calls[0]!.method).toBe("GET");
    expect(m.calls[1]!.url.pathname).toBe("/v1/sessions");
    expect([...m.calls[1]!.url.searchParams]).toEqual([
      ["edition", "e1"],
      ["status", "published"],
      ["limit", "10"],
    ]);
  });

  it("sends X-Odeon-Client in the contract's format, the token and the client's headers", async () => {
    const m = mockFetch(json(session), json(session));
    const c = createClient({
      baseUrl: BASE,
      fetch: m.fetch,
      token: "t0k",
      headers: { cookie: "a=b", "x-extra": "client" },
      credentials: "include",
    });
    await c.sessions.get(session.id);
    await c.sessions.get(session.id, { headers: { "x-extra": "call" } });
    const h = m.calls[0]!.headers;
    expect(CLIENT_HEADER_VALUE).toBe(`sdk-js/${pkg.version} (proto ${PROTO})`);
    expect(SDK_VERSION).toBe(pkg.version);
    expect(h.get("x-odeon-client")).toBe(CLIENT_HEADER_VALUE);
    expect(h.get("x-odeon-client")).toMatch(/^sdk-js\/\d+\.\d+\.\d+\S* \(proto \d+\)$/);
    expect(h.get("authorization")).toBe("Bearer t0k");
    expect(h.get("cookie")).toBe("a=b");
    expect(h.get("x-extra")).toBe("client");
    expect(m.calls[0]!.credentials).toBe("include");
    expect(m.calls[1]!.headers.get("x-extra")).toBe("call");
  });

  it("sends a JSON body and If-Match", async () => {
    const m = mockFetch(json(session), json(session));
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    await c.sessions.update(session.id, { label: { en: "Hi" }, day: null }, { ifMatch: '"v1"' });
    await c.sessions.schedule(session.id, { publishedAt: "2027-07-01T10:00:00Z" });
    const [u, s] = m.calls;
    expect(u!.method).toBe("PATCH");
    expect(u!.headers.get("content-type")).toBe("application/json");
    expect(u!.headers.get("if-match")).toBe('"v1"');
    expect(JSON.parse(u!.body!)).toEqual({ label: { en: "Hi" }, day: null });
    expect(s!.url.pathname).toBe(`/v1/sessions/${session.id}/schedule`);
    expect(s!.headers.has("if-match")).toBe(false);
  });

  it("resolves a 204 to undefined", async () => {
    const m = mockFetch(new Response(null, { status: 204 }));
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    await expect(c.sessions.delete(session.id, { ifMatch: "x" })).resolves.toBeUndefined();
    expect(m.calls[0]!.method).toBe("DELETE");
  });

  it("calls the configured fetch unbound", async () => {
    let unbound = false;
    const c = createClient({
      baseUrl: BASE,
      fetch: function (this: unknown) {
        unbound = this === undefined;
        return Promise.resolve(json(session));
      },
    });
    await c.sessions.get(session.id);
    expect(unbound).toBe(true);
  });
});

describe("errors", () => {
  it("throws OdeonApiError with the status, code, details and request id", async () => {
    const m = mockFetch(
      json({ error: { code: "version_mismatch" } }, 412, { "x-request-id": "req-1" }),
      json({ error: { code: "reference_not_found", field: "placeId" } }, 422),
    );
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    const e1 = await c.sessions.update(session.id, {}, { ifMatch: "old" }).catch((e) => e);
    expect(e1).toBeInstanceOf(OdeonApiError);
    expect(e1).toMatchObject({ status: 412, code: "version_mismatch", requestId: "req-1" });
    expect(e1.message).toContain("412 version_mismatch");
    const e2 = (await c.sessions
      .create({ label: { en: "Talk" }, editionId: session.editionId, placeId: "p" })
      .catch((e) => e)) as OdeonApiError;
    expect(e2.code).toBe("reference_not_found");
    expect(e2.details).toEqual({ field: "placeId" });
    expect(e2.body).toEqual({ error: { code: "reference_not_found", field: "placeId" } });
  });

  it("names a response that is not the API's error format by its status", async () => {
    const m = mockFetch(new Response("<html>bad gateway</html>", { status: 502 }));
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    const e = (await c.sessions.get(session.id).catch((e) => e)) as OdeonApiError;
    expect(e.status).toBe(502);
    expect(e.code).toBe("http_502");
    expect(e.body).toBeUndefined();
  });

  it("fails before sending when a path parameter is missing", async () => {
    const m = mockFetch();
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    await expect((c.sessions.get as (id?: string) => Promise<unknown>)()).rejects.toThrow(
      /path parameter id is missing/,
    );
    expect(m.calls).toHaveLength(0);
  });
});

describe("pagination", () => {
  const s = (n: number) => ({ ...session, id: `id-${n}` });

  it("follows nextCursor until it is null", async () => {
    const m = mockFetch(
      json({ items: [s(1), s(2)], nextCursor: "c1" }),
      json({ items: [s(3)], nextCursor: "c2" }),
      json({ items: [], nextCursor: null }),
    );
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    const ids: string[] = [];
    for await (const x of paginate(c.sessions.list, { edition: "e1", limit: 2 })) ids.push(x.id);
    expect(ids).toEqual(["id-1", "id-2", "id-3"]);
    expect(m.calls.map((x) => x.url.searchParams.get("cursor"))).toEqual([null, "c1", "c2"]);
    expect(m.calls.every((x) => x.url.searchParams.get("edition") === "e1")).toBe(true);
  });

  it("yields pages, and works without params", async () => {
    const m = mockFetch(json({ items: [s(1)], nextCursor: null }));
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    const got = [];
    for await (const p of pages(c.events.list)) got.push(p);
    expect(got).toHaveLength(1);
  });
});

describe("feeds", () => {
  const feed = (cursor: string, n: number, more = false) => ({
    proto: 1,
    collection: "sessions",
    cursor,
    more,
    upserts: Array.from({ length: n }, (_, i) => ({ id: `u${i}`, updatedAt: "x" })),
    tombstones: [],
  });

  it("reads while a page says more, whatever its size, then keeps the cursor", async () => {
    const m = mockFetch(json(feed("10", 1, true)), json(feed("20", 2), 200, { etag: 'W/"e20"' }));
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    const sync = syncFeed(c.feeds.sessions, { edition: "e1", limit: 2 });
    const got = [];
    for await (const p of sync) got.push(p.cursor);
    expect(got).toEqual(["10", "20"]);
    expect(m.calls.map((x) => x.url.searchParams.get("since"))).toEqual([null, "10"]);
    expect(m.calls.every((x) => x.url.searchParams.get("limit") === "2")).toBe(true);
    // The ETag of the read at 10 does not belong to cursor 20.
    expect(sync.state).toEqual({ cursor: "20" });
    expect(sync.notModified).toBe(false);
  });

  it("keeps the ETag of an empty read and answers the next sync with 304", async () => {
    const m = mockFetch(json(feed("20", 0), 200, { etag: 'W/"e20"' }), (call) =>
      call.headers.get("if-none-match") === 'W/"e20"'
        ? new Response(null, { status: 304 })
        : json(feed("20", 0)),
    );
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    let state: FeedState = { cursor: "20" };
    const first = syncFeed(c.feeds.sessions, { edition: "e1" }, state);
    for await (const _ of first) {
      // nothing to apply
    }
    state = first.state;
    expect(state).toEqual({ cursor: "20", etag: 'W/"e20"' });
    expect(m.calls[0]!.url.searchParams.get("limit")).toBeNull();

    const second = syncFeed(c.feeds.sessions, { edition: "e1" }, state);
    const pagesSeen = [];
    for await (const p of second) pagesSeen.push(p);
    expect(pagesSeen).toEqual([]);
    expect(second.notModified).toBe(true);
    expect(second.state).toEqual(state);
  });

  it("binds a path parameter for custom collection feeds", async () => {
    const m = mockFetch(json({ ...feed("5", 0), collection: "collection:exhibitors" }));
    const c = createClient({ baseUrl: BASE, fetch: m.fetch });
    const sync = syncFeed((p, o) => c.feeds.collection("exhibitors", p, o), { edition: "e1" });
    for await (const _ of sync) {
      // nothing to apply
    }
    expect(m.calls[0]!.url.pathname).toBe("/v1/feeds/collections/exhibitors");
    expect(sync.state.cursor).toBe("5");
  });
});
