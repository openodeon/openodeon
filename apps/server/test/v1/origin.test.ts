/**
 * Requests with the session cookie from another site: a write naming a foreign `Origin` is refused
 * by the three caller middlewares (organization, instance admin, operator), reads are not, and a
 * bearer caller is never checked.
 */
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, testServer } from "../helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let cookie: string;
let token: string;

const EVIL = "https://evil.example";

/** A request with exactly these headers: `s.request` always sends the base URL's origin. */
async function raw(
  method: string,
  path: string,
  o: { origin?: string; cookie?: string; token?: string; json?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (o.origin) headers.origin = o.origin;
  if (o.cookie) headers.cookie = o.cookie;
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.json !== undefined) headers["content-type"] = "application/json";
  const res = await s.app.request(BASE_URL + path, {
    method,
    headers,
    ...(o.json !== undefined ? { body: JSON.stringify(o.json) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
}

const event = (slug: string) => ({
  name: { en: "Fest" },
  slug,
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en"] },
});

beforeAll(async () => {
  s = await testServer();
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@origin.test");
  await s.createOrg(cookie, "origin-org");
  token = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(token).digest("hex"),
  ]);
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("session writes from another origin", () => {
  it("are refused for an organization's routes; the same origin and no origin pass", async () => {
    const evil = await raw("POST", "/v1/events", { origin: EVIL, cookie, json: event("evil") });
    expect(evil.status).toBe(403);
    expect(evil.body).toEqual({ error: { code: "origin_not_allowed" } });
    const same = await raw("POST", "/v1/events", {
      origin: BASE_URL,
      cookie,
      json: event("same"),
    });
    expect(same.status, JSON.stringify(same.body)).toBe(201);
    const none = await raw("POST", "/v1/events", { cookie, json: event("none") });
    expect(none.status, JSON.stringify(none.body)).toBe(201);
    // Reads are not writes.
    expect((await raw("GET", "/v1/events", { origin: EVIL, cookie })).status).toBe(200);
  });

  it("are refused for the instance admin's and the operator's routes, not for a token", async () => {
    const write = (path: string, o: Parameters<typeof raw>[2]) =>
      raw("POST", path, { ...o, json: {} });
    for (const path of ["/v1/instance/build-rollouts", "/v1/instance/organizations/nope/suspend"]) {
      const r = await write(path, { origin: EVIL, cookie });
      expect(r.status, path).toBe(403);
      expect(r.body, path).toEqual({ error: { code: "origin_not_allowed" } });
    }
    const t = await write("/v1/instance/organizations/nope/suspend", { origin: EVIL, token });
    expect(t.status).toBe(404);
  });
});
