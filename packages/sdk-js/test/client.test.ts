/** The runtime against a mock fetch: URLs, headers, bodies, errors, pagination and feed syncs. */
import { describe, expect, it } from "vitest";
import {
  CLIENT_HEADER_VALUE,
  createClient,
  OdeonApiError,
  paginate,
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
});
