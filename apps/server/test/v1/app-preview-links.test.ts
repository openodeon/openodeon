/**
 * App preview links: a signed token that opens the draft app of one event in openodeon
 * Go without an account, the draft snapshot and live channel it reads, and the page that hands the
 * link to the app.
 */
import { createHash } from "node:crypto";
import { createKeyring, previewToken, readPreviewToken } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LiveHub } from "../../src/live/hub.ts";
import { createLogger } from "../../src/log.ts";
import { BASE_URL, testServer } from "../helpers.ts";

const SECRET = "app-preview-links-test-secret-0123456789abcdef";
const SITE_URL = "http://localhost:3001";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let hub: LiveHub;
let owner: pg.Pool;
let cookie = "";
let orgId = "";
let eventId = "";
const roles: Record<string, string> = {};

async function call(method: string, path: string, body?: unknown, as: string = cookie) {
  const res = await s.request(path, { method, cookie: as, json: body });
  const text = await res.text();
  const isJson = res.headers.get("content-type")?.includes("json");
  return { status: res.status, headers: res.headers, text, body: isJson ? JSON.parse(text) : null };
}
async function ok(method: string, path: string, body?: unknown, as = cookie) {
  const r = await call(method, path, body, as);
  expect(r.status, `${method} ${path} ${r.text}`).toBeLessThan(300);
  return r.body;
}
const links = (event = eventId) => `/v1/app/preview-links?event=${event}`;
async function draft(query: string, headers: Record<string, string> = {}) {
  const res = await s.request(`/v1/app/draft?${query}`, { headers });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

/** Frames of an event stream, as `{ event, data }`; comments and the retry hint are skipped. */
function reader(body: ReadableStream<Uint8Array>) {
  const r = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let ended = false;
  return {
    /** The next event, null after `timeout` ms without one, undefined once the stream ended. */
    async next(timeout = 2000): Promise<{ event: string; data: unknown } | null | undefined> {
      const until = Date.now() + timeout;
      for (;;) {
        const i = buf.indexOf("\n\n");
        if (i >= 0) {
          const lines = buf.slice(0, i).split("\n");
          buf = buf.slice(i + 2);
          const event = lines.find((l) => l.startsWith("event: "))?.slice(7);
          const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
          if (event) return { event, data: data ? JSON.parse(data) : undefined };
          continue;
        }
        if (ended) return undefined;
        const left = until - Date.now();
        if (left <= 0) return null;
        const read = r.read();
        const got = await Promise.race([
          read,
          new Promise<null>((res) => setTimeout(() => res(null), left)),
        ]);
        if (got === null) {
          // Keep the pending read: the next call picks its bytes up.
          void read.then((v) => {
            if (v.done) ended = true;
            else buf += dec.decode(v.value, { stream: true });
          });
          return null;
        }
        if (got.done) ended = true;
        else buf += dec.decode(got.value, { stream: true });
      }
    },
    cancel: () => r.cancel().catch(() => {}),
  };
}

beforeAll(async () => {
  hub = new LiveHub({
    log: createLogger(() => {}),
    maxSubscribers: 10,
    debounceMs: 10,
    statsIntervalMs: 0,
  });
  s = await testServer(undefined, {
    // The secret preview links are signed with is the auth secret.
    config: { authSecret: SECRET, site: { url: SITE_URL } },
    live: hub,
    site: {
      baseDomain: null,
      apiHost: "localhost",
      ipv4: [],
      ipv6: [],
      keys: createKeyring("k".repeat(32)),
      resolver: {
        cname: async () => [],
        a: async () => [],
        aaaa: async () => [],
        txt: async () => [],
      },
    },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@go.test");
  orgId = await s.createOrg(cookie, "go-org");
  eventId = (
    await ok("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "go-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id as string;
  for (const role of ["editor", "viewer", "translator"]) {
    roles[role] = await s.memberWithRole(`${role}@go.test`, orgId, role);
  }
});
afterAll(async () => {
  hub?.close();
  await owner?.end();
  await s?.close();
});

describe("POST /v1/app/preview-links", () => {
  it("returns a link on the server's own address, good for 24 hours by default", async () => {
    const before = Math.floor(Date.now() / 1000);
    const link = await ok("POST", links(), {});
    const { eventId: named, expiresAt } = readPreviewToken(SECRET, link.token, new Date(), "app");
    expect(named).toBe(eventId);
    expect(expiresAt - before).toBeGreaterThanOrEqual(86_400);
    expect(expiresAt - before).toBeLessThan(86_400 + 60);
    expect(link).toEqual({
      url: `${BASE_URL}/go/${link.token}`,
      token: link.token,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    });
  });

  it("takes expiresIn in seconds, up to 7 days", async () => {
    await ok("POST", links(), { expiresIn: 60 });
    await ok("POST", links(), { expiresIn: 604_800 });
    for (const expiresIn of [604_801, 59, 0, -1, 1.5, "1h"]) {
      const r = await call("POST", links(), { expiresIn });
      expect(r.status, String(expiresIn)).toBe(400);
      expect(r.body.error).toMatchObject({ code: "invalid_body", field: "expiresIn" });
    }
  });

  it("needs app:write and is audited without the token", async () => {
    for (const role of ["viewer", "translator"]) {
      const r = await call("POST", links(), {}, roles[role]);
      expect(r.status, role).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", permission: "app:write" });
    }
    expect((await call("POST", links(), {}, "")).status).toBe(401);
    const link = await ok("POST", links(), {}, roles.editor);
    const audit = await owner.query(
      `SELECT entity_type, summary FROM audit_log WHERE action = 'app.preview_link'
       ORDER BY created_at DESC LIMIT 1`,
    );
    expect(audit.rows[0]).toEqual({
      entity_type: "app",
      // An editor holds no tickets:write: the draft carries no test checkout.
      summary: { eventId, expiresAt: link.expiresAt, testTickets: false },
    });
    expect(link.token.split(".")).toHaveLength(3);
    expect(JSON.stringify(audit.rows)).not.toContain(link.token.split(".")[2]);
    const unknown = await call("POST", links("00000000-0000-4000-8000-00000000dead"), {});
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("event_not_found");
  });
});

describe("GET /v1/app/draft", () => {
  it("returns the draft as canonical JSON named by its sha256, without a session", async () => {
    const { token } = await ok("POST", links(), {});
    const res = await draft(`token=${token}`);
    expect(res.status, res.text).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const name = createHash("sha256").update(res.text).digest("hex");
    expect(res.headers.get("etag")).toBe(`"${name}"`);
    const body = JSON.parse(res.text);
    expect(body).toEqual(await ok("GET", `/v1/app/preview?event=${eventId}`));
    expect(body.event.id).toBe(eventId);

    const same = await draft(`token=${token}`, { "if-none-match": `"${name}"` });
    expect(same.status).toBe(304);
    expect(same.text).toBe("");

    const fr = await draft(`token=${token}&locale=fr`);
    expect(JSON.parse(fr.text).locale).toBe("fr");
    // Where the forms' pages are, as a published app snapshot has it: without it the apps show
    // no form block and no form link.
    expect(body.event.formsUrl).toBe(`${SITE_URL}/form/${eventId}`);
    expect(JSON.parse(fr.text).event.formsUrl).toBe(`${SITE_URL}/form/${eventId}/fr`);
    // The app link to the app's home, which openodeon Go shares items on: the same in every locale.
    expect(body.event.appLinkUrl).toBe(`${BASE_URL}/app/${eventId}`);
    expect(JSON.parse(fr.text).event.appLinkUrl).toBe(`${BASE_URL}/app/${eventId}`);
    expect((await draft(`token=${token}&locale=not_a_locale`)).status).toBe(400);
  });

  it("follows the draft, not what is published", async () => {
    const { token } = await ok("POST", links(), {});
    const before = await draft(`token=${token}`);
    const app = await ok("GET", `/v1/app?event=${eventId}`);
    const screens = app.screens.map((sc: { id: string; title: Record<string, string> }) =>
      sc.id === app.homeScreenId
        ? { ...sc, title: { ...sc.title, en: "Edited in the draft" } }
        : sc,
    );
    await ok("PATCH", `/v1/app?event=${eventId}`, { screens });
    const after = await draft(`token=${token}`, {
      "if-none-match": before.headers.get("etag")!,
    });
    expect(after.status).toBe(200);
    const home = JSON.parse(after.text).screens.find(
      (sc: { id: string }) => sc.id === app.homeScreenId,
    );
    expect(home.title).toBe("Edited in the draft");
    // Nothing was published: the pointer still serves the default app.
    const pointer = await ok("GET", `/v1/snapshots/current?event=${eventId}`, undefined, "");
    const live = await ok("GET", `/v1/snapshots/${pointer.name}`, undefined, "");
    expect(JSON.stringify(live)).not.toContain("Edited in the draft");
  });

  it("ignores maintenance mode and update gates", async () => {
    await ok("PATCH", `/v1/app-controls?event=${eventId}`, {
      maintenance: { enabled: true },
      minSupportedBuild: { ios: 99, android: 99 },
    });
    const { token } = await ok("POST", links(), {});
    const res = await draft(`token=${token}`, {
      "x-odeon-client": "ios/1.0.0 (build 1; proto 1)",
    });
    const body = JSON.parse(res.text);
    expect(body.maintenance).toBeUndefined();
    expect(body.minSupportedBuild).toBe(0);
    await ok("PATCH", `/v1/app-controls?event=${eventId}`, {
      maintenance: { enabled: false },
      minSupportedBuild: {},
    });
  });

  it("compiles for the block types the client names", async () => {
    const { token } = await ok("POST", links(), {});
    const all = JSON.parse((await draft(`token=${token}`)).text);
    const few = JSON.parse((await draft(`token=${token}&caps=schedule@1`)).text);
    const types = (snap: { screens: { blocks: { type: string }[] }[] }) =>
      new Set(snap.screens.flatMap((sc) => sc.blocks.map((b) => b.type)));
    expect(types(all).size).toBeGreaterThan(1);
    expect([...types(few)]).toEqual(["schedule@1"]);
    const unknown = await draft(`token=${token}`, {
      "x-odeon-client": `ios/1.0.0 (build 1; proto 1; caps ${"0".repeat(64)})`,
    });
    expect(unknown.status).toBe(400);
    expect(JSON.parse(unknown.text).error.code).toBe("caps_unknown");
  });

  it("answers 401 for a token it did not sign and 410 for an expired one", async () => {
    const { token } = await ok("POST", links(), {});
    const [event, expiry, signature] = token.split(".") as [string, string, string];
    for (const bad of [
      "nope",
      `${event}.${Number(expiry) + 1}.${signature}`,
      `${event}.${expiry}.${signature.slice(0, -2)}AA`,
      previewToken("another-secret-another-secret-0123456789", event, Number(expiry), "app"),
      // A link to the draft website does not open the draft app.
      previewToken(SECRET, event, Number(expiry), "site"),
    ]) {
      const res = await draft(`token=${encodeURIComponent(bad)}`, {
        // A refused token is refused before the capabilities are looked at.
        "x-odeon-client": `ios/1.0.0 (build 1; proto 1; caps ${"0".repeat(64)})`,
      });
      expect(res.status, bad).toBe(401);
      expect(JSON.parse(res.text)).toEqual({ error: { code: "preview_token_invalid" } });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    // And the other way round: an app link does not open the draft website.
    const site = await s.request(`/v1/site/draft?token=${token}`);
    expect(site.status).toBe(401);
    const past = previewToken(SECRET, eventId, Math.floor(Date.now() / 1000) - 1, "app");
    const expired = await draft(`token=${past}`);
    expect(expired.status).toBe(410);
    expect(JSON.parse(expired.text)).toEqual({ error: { code: "preview_token_expired" } });
  });
});

describe("a link's test tickets", () => {
  it("is signed with the token: adding or removing it breaks the signature", async () => {
    const link = await ok("POST", links(), {});
    const parts = link.token.split(".") as string[];
    // The owner holds tickets:write.
    expect(parts).toHaveLength(4);
    expect(parts[2]).toBe("t");
    expect(readPreviewToken(SECRET, link.token, new Date(), "app").tickets).toBe(true);
    const stripped = [parts[0], parts[1], parts[3]].join(".");
    expect((await draft(`token=${stripped}`)).status).toBe(401);
    const plain = previewToken(SECRET, eventId, Number(parts[1]), "app");
    const added = [...plain.split(".").slice(0, 2), "t", plain.split(".")[2]].join(".");
    expect((await draft(`token=${added}`)).status).toBe(401);
    expect(readPreviewToken(SECRET, plain, new Date(), "app").tickets).toBe(false);
    // A site token never carries it.
    expect(() =>
      readPreviewToken(SECRET, previewToken(SECRET, eventId, Number(parts[1]), "site", true)),
    ).not.toThrow();
    expect(previewToken(SECRET, eventId, Number(parts[1]), "site", true).split(".")).toHaveLength(
      3,
    );
  });
});

describe("GET /v1/app/draft/live", () => {
  const open = (token: string) => s.request(`/v1/app/draft/live?token=${token}`);

  it("sends draft when the draft is written, to preview streams only", async () => {
    const { token } = await ok("POST", links(), {});
    const res = await open(token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const preview = reader(res.body!);
    // An attendee's stream of the same event, as GET /v1/live opens it.
    const attendee = reader(hub.subscribe({ orgId, eventId, editionId: "" })!);

    hub.notify({ scope: "event", id: eventId, collection: "app-draft" });
    expect(await preview.next()).toEqual({ event: "draft", data: {} });
    hub.notify({ scope: "event", id: eventId, collection: "layout" });
    expect(await preview.next()).toEqual({ event: "layout", data: {} });
    // The attendee heard the layout and nothing about the draft.
    expect(await attendee.next()).toEqual({ event: "layout", data: {} });
    expect(await attendee.next(100)).toBeNull();
    // Another event's draft is not this stream's.
    hub.notify({
      scope: "event",
      id: "00000000-0000-4000-8000-00000000dead",
      collection: "app-draft",
    });
    expect(await preview.next(100)).toBeNull();
    await preview.cancel();
    await attendee.cancel();
  });

  it("is notified by every write of the draft, and by nothing else of the app", async () => {
    const client = new pg.Client({ connectionString: s.ownerUrl });
    await client.connect();
    const heard: string[] = [];
    client.on("notification", (n) => heard.push(JSON.parse(n.payload!).collection));
    await client.query("LISTEN odeon_feed");
    const app = await ok("GET", `/v1/app?event=${eventId}`);
    await ok("PATCH", `/v1/app?event=${eventId}`, {
      theme: { ...app.theme, density: app.theme.density === "compact" ? "regular" : "compact" },
    });
    await ok("POST", `/v1/app/publish?event=${eventId}`, {});
    await client.query("SELECT 1");
    await new Promise((r) => setTimeout(r, 50));
    await client.end();
    expect(heard).toEqual(["app-draft", "layout"]);
  });

  it("ends when the link expires, and refuses a token as the draft does", async () => {
    const soon = previewToken(SECRET, eventId, Math.floor(Date.now() / 1000) + 1, "app");
    const res = await open(soon);
    expect(res.status).toBe(200);
    const stream = reader(res.body!);
    expect(await stream.next(3000)).toBeUndefined();
    const again = await open(soon);
    expect(again.status).toBe(410);
    expect((await open("nope")).status).toBe(401);
    expect(hub.stats().subscribers).toBe(0);
  });
});

describe("GET /go/{token}", () => {
  it("hands the link to openodeon Go", async () => {
    const link = await ok("POST", links(), {});
    const res = await s.request(`/go/${link.token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await res.text();
    expect(html).toContain(`href="openodeon-go://open?link=${encodeURIComponent(link.url)}"`);
    const fr = await s.request(`/go/${link.token}`, { headers: { "accept-language": "fr-FR" } });
    expect(await fr.text()).toContain('<html lang="fr">');
  });

  it("says when the link expired or is not one", async () => {
    const past = previewToken(SECRET, eventId, Math.floor(Date.now() / 1000) - 1, "app");
    const expired = await s.request(`/go/${past}`);
    expect(expired.status).toBe(410);
    expect(await expired.text()).not.toContain("openodeon-go://");
    const bad = await s.request("/go/nope");
    expect(bad.status).toBe(404);
    expect(await bad.text()).not.toContain("openodeon-go://");
  });
});
