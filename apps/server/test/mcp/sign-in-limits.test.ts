/**
 * Sign-in code limits (`SignInLimits`), kept in Postgres: per email address, for codes sent on
 * the OAuth sign-in page, which calls Better Auth in-process, and for failed checks on Better
 * Auth's HTTP endpoints. A limiter that cannot answer refuses with 503. And codes are stored
 * hashed.
 */
import { createDb } from "@openodeon/db";
import { createKeyring } from "@openodeon/core";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, SIGN_IN_EMAIL_LIMIT, type Auth } from "../../src/auth.ts";
import type { SignInCode } from "../../src/mail.ts";
import { mountPages } from "../../src/mcp/pages.ts";
import { BASE_URL, localFiles, testServer } from "../helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let auth: Auth;
let pages: Hono;
const sent: SignInCode[] = [];

const codeOf = (email: string) => sent.findLast((m) => m.email === email)!.otp;

/** The page's form post, from `address`. */
function post(address: string, form: Record<string, string>) {
  return pages.request(BASE_URL + "/oauth/sign-in", {
    method: "POST",
    headers: {
      origin: BASE_URL,
      "x-forwarded-for": address,
      "content-type": "application/x-www-form-urlencoded",
      "accept-language": "en",
    },
    body: new URLSearchParams({ oauth_query: "client_id=x", ...form }),
  });
}

/** Better Auth's own HTTP endpoint. */
function api(path: string, json: unknown, on: Auth = auth) {
  return on.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: "POST",
      headers: { origin: BASE_URL, "content-type": "application/json" },
      body: JSON.stringify(json),
    }),
  );
}

beforeAll(async () => {
  s = await testServer();
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  // The limits are on in production only; these instances have them on.
  const authOn = (pool: pg.Pool) =>
    createAuth({
      pool,
      baseUrl: BASE_URL,
      secret: "test-secret-test-secret-test-secret-0123456789",
      secrets: createKeyring("s".repeat(40)),
      trustedOrigins: [],
      sendSignInCode: async (m) => void sent.push(m),
      signInLimits: true,
    });
  // Codes are sent to addresses with an account only.
  for (const name of "abcdefghijmn") await s.account(`${name}@limits.test`);
  auth = authOn(s.pool);
  pages = new Hono();
  mountPages(pages, { auth, db: createDb(s.pool), baseUrl: BASE_URL });
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the OAuth sign-in page", () => {
  it("sends five codes to an address, then refuses with 429; another email is not refused", async () => {
    for (let i = 0; i < SIGN_IN_EMAIL_LIMIT; i++) {
      expect((await post("203.0.113.1", { email: "A@limits.test" })).status).toBe(200);
    }
    const refused = await post("203.0.113.1", { email: "a@limits.test" });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await refused.text()).toContain("Too many attempts");
    expect(sent.filter((m) => m.email.toLowerCase() === "a@limits.test")).toHaveLength(5);
    // From another client address too: the limit is the email's.
    expect((await post("203.0.113.2", { email: "a@limits.test" })).status).toBe(429);
    expect((await post("203.0.113.1", { email: "b@limits.test" })).status).toBe(200);
  });
});

describe("Better Auth's sign-in endpoints", () => {
  it("refuse the sixth check after five wrong codes; another email signs in", async () => {
    await api("/email-otp/send-verification-otp", { email: "g@limits.test", type: "sign-in" });
    for (let i = 0; i < 5; i++) {
      const r = await api("/sign-in/email-otp", { email: "g@limits.test", otp: "000000" });
      expect(r.status).not.toBe(200);
      expect(r.status).not.toBe(429);
    }
    const refused = await api("/sign-in/email-otp", {
      email: "g@limits.test",
      otp: codeOf("g@limits.test"),
    });
    expect(refused.status).toBe(429);
    await api("/email-otp/send-verification-otp", { email: "h@limits.test", type: "sign-in" });
    const ok = await api("/sign-in/email-otp", {
      email: "h@limits.test",
      otp: codeOf("h@limits.test"),
    });
    expect(ok.status).toBe(200);
  });
});

describe("a limiter that cannot answer", () => {
  it("refuses sign-in with 503 and sends no code, on every way in", async () => {
    const t = await testServer(localFiles(), { signInLimits: true });
    const tOwner = new pg.Pool({ connectionString: t.ownerUrl });
    try {
      await tOwner.query(
        `INSERT INTO instance_settings (key, value, updated_at) VALUES ('mcp.enabled', 'true', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      );
      await tOwner.query("REVOKE ALL ON rate_limits FROM odeon_app");
      const sendCode = await t.request("/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        json: { email: "down@limits.test", type: "sign-in" },
      });
      expect(sendCode.status).toBe(503);
      expect(await sendCode.json()).toMatchObject({ code: "database_unavailable" });
      const check = await t.request("/api/auth/sign-in/email-otp", {
        method: "POST",
        json: { email: "down@limits.test", otp: "000000" },
      });
      expect(check.status).toBe(503);
      // Better Auth's own limiter, on the rest of /api/auth, refuses the same way.
      const session = await t.request("/api/auth/get-session");
      expect(session.status).toBe(503);
      expect(await session.json()).toEqual({ error: { code: "database_unavailable" } });
      const forms: Record<string, string>[] = [
        { email: "down@limits.test" },
        { email: "down@limits.test", otp: "000000" },
      ];
      for (const form of forms) {
        const page = await t.request("/oauth/sign-in", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ oauth_query: "client_id=x", ...form }),
        });
        expect(page.status, JSON.stringify(form)).toBe(503);
      }
      expect(t.logs.filter((l) => l.event === "auth.otp")).toEqual([]);

      await tOwner.query("GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limits TO odeon_app");
      const again = await t.request("/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        json: { email: "down@limits.test", type: "sign-in" },
      });
      expect(again.status).toBe(200);
    } finally {
      await tOwner.end();
      await t.close();
    }
  });
});

describe("stored codes", () => {
  it("are hashes: the mailed code is not in the database, and it signs in", async () => {
    await api("/email-otp/send-verification-otp", { email: "i@limits.test", type: "sign-in" });
    const code = codeOf("i@limits.test");
    const r = await owner.query<{ value: string }>(
      "SELECT value FROM verifications WHERE identifier = 'sign-in-otp-i@limits.test'",
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.value).not.toContain(code);
    expect((await api("/sign-in/email-otp", { email: "i@limits.test", otp: code })).status).toBe(
      200,
    );
  });
});
