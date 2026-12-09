/**
 * Sign-in code limits (`SignInLimits`), kept in Postgres: per client address and per email
 * address, for codes sent and failed checks, on the OAuth sign-in page, which calls Better Auth
 * in-process, and on Better Auth's HTTP endpoints, with one count for both and for every server
 * process. Concurrent checks never pass the limit together, and right codes do not count. A limiter
 * that cannot answer refuses with 503. And codes are stored hashed.
 */
import { createDb } from "@openodeon/db";
import { createKeyring } from "@openodeon/core";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createAuth,
  SIGN_IN_ADDRESS_LIMIT,
  SIGN_IN_EMAIL_LIMIT,
  type Auth,
} from "../../src/auth.ts";
import type { SignInCode } from "../../src/mail.ts";
import { mountPages } from "../../src/mcp/pages.ts";
import { BASE_URL, localFiles, testServer } from "../helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let auth: Auth;
let pages: Hono;
/** A second server process: its own pool and Better Auth on the same database. */
let otherPool: pg.Pool;
let otherAuth: Auth;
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
  otherPool = new pg.Pool({ connectionString: s.appUrl });
  otherAuth = authOn(otherPool);
  pages = new Hono();
  mountPages(pages, { auth, db: createDb(s.pool), baseUrl: BASE_URL });
});
afterAll(async () => {
  await otherPool?.end();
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

  it("sends twenty codes from one client address, then refuses; another address is not", async () => {
    for (let i = 0; i < SIGN_IN_ADDRESS_LIMIT; i++) {
      const r = await post("198.51.100.7", { email: `many${i}@limits.test` });
      expect(r.status, String(i)).toBe(200);
    }
    expect((await post("198.51.100.7", { email: "many-more@limits.test" })).status).toBe(429);
    expect((await post("198.51.100.8", { email: "many-more@limits.test" })).status).toBe(200);
  });

  it("refuses the sixth check after five wrong codes, even the right one; another email signs in", async () => {
    expect((await post("192.0.2.10", { email: "c@limits.test" })).status).toBe(200);
    for (let i = 0; i < 5; i++) {
      const r = await post("192.0.2.10", { email: "c@limits.test", otp: "000000" });
      expect(r.status).toBe(400);
      expect(await r.text()).toContain("That code is not valid");
    }
    const refused = await post("192.0.2.10", {
      email: "c@limits.test",
      otp: codeOf("c@limits.test"),
    });
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain("Too many attempts");
    expect((await post("192.0.2.10", { email: "d@limits.test" })).status).toBe(200);
    const ok = await post("192.0.2.10", { email: "d@limits.test", otp: codeOf("d@limits.test") });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toMatch(/^\/api\/auth\/oauth2\/authorize\?/);
  });

  it("refuses checks from a client address past twenty failures; another address is not", async () => {
    for (let i = 0; i < SIGN_IN_ADDRESS_LIMIT; i++) {
      const r = await post("192.0.2.20", { email: `guess${i}@limits.test`, otp: "000000" });
      expect(r.status, String(i)).toBe(400);
    }
    expect((await post("192.0.2.20", { email: "guess@limits.test", otp: "000000" })).status).toBe(
      429,
    );
    expect((await post("192.0.2.21", { email: "guess@limits.test", otp: "000000" })).status).toBe(
      400,
    );
  });
});

describe("Better Auth's sign-in endpoints", () => {
  it("send five codes to an address, then refuse with 429 rate_limited", async () => {
    for (let i = 0; i < SIGN_IN_EMAIL_LIMIT; i++) {
      const r = await api("/email-otp/send-verification-otp", {
        email: "e@limits.test",
        type: "sign-in",
      });
      expect(r.status).toBe(200);
    }
    const refused = await api("/email-otp/send-verification-otp", {
      email: "E@limits.test",
      type: "sign-in",
    });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await refused.json()).toMatchObject({ code: "rate_limited" });
    const other = await api("/email-otp/send-verification-otp", {
      email: "f@limits.test",
      type: "sign-in",
    });
    expect(other.status).toBe(200);
  });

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

describe("checks at once", () => {
  /** A check over HTTP, from `address`. */
  const check = (path: string, email: string, otp: string, address: string, on = auth) =>
    on.handler(
      new Request(`${BASE_URL}/api/auth${path}`, {
        method: "POST",
        headers: {
          origin: BASE_URL,
          "content-type": "application/json",
          "x-forwarded-for": address,
        },
        body: JSON.stringify({ email, otp, type: "sign-in" }),
      }),
    );

  it("let no more than five wrong codes for one email reach the check, from two processes", async () => {
    await api("/email-otp/send-verification-otp", { email: "m@limits.test", type: "sign-in" });
    const r = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        check(
          "/sign-in/email-otp",
          "m@limits.test",
          "000000",
          `198.51.100.${60 + i}`,
          i % 2 ? auth : otherAuth,
        ),
      ),
    );
    expect(r.filter((x) => x.status !== 429)).toHaveLength(SIGN_IN_EMAIL_LIMIT);
  });

  it("do not use up the budget with right codes, one after another", async () => {
    const email = "n@limits.test";
    await api("/email-otp/send-verification-otp", { email, type: "sign-in" });
    expect((await api("/sign-in/email-otp", { email, otp: codeOf(email) })).status).toBe(200);
    await api("/email-otp/send-verification-otp", { email, type: "sign-in" });
    for (let i = 0; i < SIGN_IN_EMAIL_LIMIT + 3; i++) {
      const r = await check(
        "/email-otp/check-verification-otp",
        email,
        codeOf(email),
        "198.51.100.90",
      );
      expect(r.status, String(i)).toBe(200);
    }
    for (let i = 0; i < SIGN_IN_EMAIL_LIMIT; i++) {
      const r = await check("/email-otp/check-verification-otp", email, "000000", "198.51.100.90");
      expect(r.status, String(i)).not.toBe(429);
    }
    const refused = await check(
      "/email-otp/check-verification-otp",
      email,
      codeOf(email),
      "198.51.100.90",
    );
    expect(refused.status).toBe(429);
  });
});

describe("one count for every way in and every process", () => {
  it("counts codes sent on the page, over HTTP and by another process against the same email", async () => {
    for (let i = 0; i < 2; i++) {
      expect((await post("203.0.113.30", { email: "j@limits.test" })).status).toBe(200);
    }
    const send = (on: Auth) =>
      api("/email-otp/send-verification-otp", { email: "j@limits.test", type: "sign-in" }, on);
    expect((await send(auth)).status).toBe(200);
    expect((await send(otherAuth)).status).toBe(200);
    expect((await send(otherAuth)).status).toBe(200);
    expect((await send(auth)).status).toBe(429);
    expect((await send(otherAuth)).status).toBe(429);
    expect((await post("203.0.113.31", { email: "j@limits.test" })).status).toBe(429);
    expect(sent.filter((m) => m.email === "j@limits.test")).toHaveLength(SIGN_IN_EMAIL_LIMIT);
  });

  it("counts failed checks of two processes against the same client address", async () => {
    const check = (on: Auth, i: number) =>
      on.handler(
        new Request(`${BASE_URL}/api/auth/sign-in/email-otp`, {
          method: "POST",
          headers: {
            origin: BASE_URL,
            "content-type": "application/json",
            "x-forwarded-for": "198.51.100.40",
          },
          body: JSON.stringify({ email: `k${i}@limits.test`, otp: "000000" }),
        }),
      );
    for (let i = 0; i < SIGN_IN_ADDRESS_LIMIT; i++) {
      const r = await check(i % 2 ? auth : otherAuth, i);
      expect(r.status, String(i)).not.toBe(429);
    }
    expect((await check(auth, 99)).status).toBe(429);
    expect((await check(otherAuth, 99)).status).toBe(429);
    // The page counts the same address.
    expect((await post("198.51.100.40", { email: "k99@limits.test", otp: "000000" })).status).toBe(
      429,
    );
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
