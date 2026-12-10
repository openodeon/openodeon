import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole, migrate } from "@openodeon/db";
import { createKeyring } from "@openodeon/core";
import { BODY_MAX, createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { createLogger } from "../src/log.ts";
import { type SignInCode } from "../src/mail.ts";
import {
  BASE_URL,
  cookieFrom,
  freshDatabase,
  localFiles,
  testContainer,
  testServer,
} from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;

beforeAll(async () => {
  s = await testServer();
});
afterAll(() => s?.close());

describe("health", () => {
  it("GET /healthz", async () => {
    const res = await s.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("GET /readyz is 200 when migrations are applied", async () => {
    const res = await s.request("/readyz");
    expect(res.status).toBe(200);
  });

  it("GET /readyz is 503 on an unmigrated database", async () => {
    const pool = new pg.Pool({ connectionString: await freshDatabase() });
    const log = createLogger(() => {});
    const app = createApp(testContainer({ pool, log }));
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "migrations_pending" } });
    await pool.end();
  });

  it("GET /readyz is 503 until the migrate step installed the job schema", async () => {
    const url = await freshDatabase();
    await migrate(url);
    const pool = new pg.Pool({ connectionString: url });
    const log = createLogger(() => {});
    const app = createApp(testContainer({ pool, log }));
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "jobs_schema_pending" } });
    await pool.end();
  });

  it("GET /readyz is 503 when the in-process worker stopped", async () => {
    const log = createLogger(() => {});
    const app = createApp(testContainer({ pool: s.pool, log }), { worker: () => "failed" });
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "jobs_worker_stopped" } });
  });

  it("GET /readyz answers from its own pool while the request pool is taken", async () => {
    const busy = new pg.Pool({ connectionString: s.appUrl, max: 1 });
    const held = await busy.connect();
    const readyPool = new pg.Pool({ connectionString: s.appUrl, max: 1 });
    const app = createApp(
      testContainer({ pool: busy, readyPool, auth: s.auth, log: createLogger(() => {}) }),
    );
    const res = await app.request("/readyz");
    expect(res.status).toBe(200);
    held.release();
    await Promise.all([busy.end(), readyPool.end()]);
  });

  it("answers 503 database_unavailable when no connection comes in time", async () => {
    const pool = new pg.Pool({ connectionString: s.appUrl, max: 1, connectionTimeoutMillis: 100 });
    const held = await pool.connect();
    const app = createApp(testContainer({ pool, auth: s.auth, log: createLogger(() => {}) }));
    const res = await app.request("/internal/tls/ask?domain=fest.example.org");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "database_unavailable" } });
    held.release();
    await pool.end();
  });

  it("GET / goes to the admin", async () => {
    const res = await s.request("/");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/admin/");
  });

  it("unknown routes return a code, not prose", async () => {
    const res = await s.request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found" } });
  });
});

describe("email OTP sign-in", () => {
  it("names the session cookie __Host-odeon_session over https: Secure, Path=/, no Domain", async () => {
    const https = await testServer(localFiles(), { baseUrl: "https://admin.example.test" });
    try {
      const email = "ada@https.test";
      await https.account(email);
      await https.request("/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        json: { email, type: "sign-in" },
      });
      const otp = https.logs.findLast((l) => l.event === "auth.otp" && l.email === email)!.otp;
      const res = await https.request("/api/auth/sign-in/email-otp", {
        method: "POST",
        json: { email, otp },
      });
      expect(res.status).toBe(200);
      const set = res.headers.getSetCookie().find((c) => c.startsWith("__Host-odeon_session="));
      expect(set).toBeDefined();
      expect(set).toMatch(/; Secure/i);
      expect(set).toMatch(/; Path=\//i);
      expect(set).not.toMatch(/; Domain=/i);
      const me = await https.request("/api/auth/get-session", { cookie: cookieFrom(res) });
      expect(((await me.json()) as { user: { email: string } }).user.email).toBe(email);
    } finally {
      await https.close();
    }
  });

  it("rejects a wrong code", async () => {
    await s.request("/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      json: { email: "eve@example.test", type: "sign-in" },
    });
    const res = await s.request("/api/auth/sign-in/email-otp", {
      method: "POST",
      json: { email: "eve@example.test", otp: "000000" },
    });
    expect(res.status).toBe(400);
  });

  it("makes an account for an invited address only, and tells a stranger nothing", async () => {
    const send = (email: string) =>
      s.request("/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        json: { email, type: "sign-in" },
      });
    const codeOf = (email: string) =>
      s.logs.findLast((l) => l.event === "auth.otp" && l.email === email)?.otp;
    const check = (email: string, otp: unknown) =>
      s.request("/api/auth/sign-in/email-otp", { method: "POST", json: { email, otp } });
    const accounts = async (email: string) =>
      (await s.pool.query("SELECT 1 FROM users WHERE email = $1", [email])).rowCount;

    // A stranger: the same answer as anyone, and no code.
    const stranger = "stranger@signup.test";
    expect((await send(stranger)).status).toBe(200);
    expect(codeOf(stranger)).toBeUndefined();
    expect(await accounts(stranger)).toBe(0);

    const owner = await s.signIn("owner@signup.test");
    await s.createOrg(owner, "signup-org");
    const invite = (email: string) =>
      s.request("/api/auth/organization/invite-member", {
        method: "POST",
        cookie: owner,
        json: { email, role: "member" },
      });

    // An invited address gets a code, and its account when it signs in.
    const invited = "invited@signup.test";
    expect((await invite(invited)).status).toBe(200);
    await s.signIn(invited, { account: false });
    expect(await accounts(invited)).toBe(1);

    // An invitation that ended before the code is checked makes no account, right code or not.
    const late = "late@signup.test";
    expect((await invite(late)).status).toBe(200);
    expect((await send(late)).status).toBe(200);
    const code = codeOf(late);
    expect(code).toBeDefined();
    await s.pool.query("UPDATE invitations SET status = 'canceled' WHERE email = $1", [late]);
    expect((await check(late, code)).status).toBe(400);
    expect(await accounts(late)).toBe(0);
  });

  /** The codes an auth on the test database hands its mailer, and a way to ask it for one. */
  const capturing = () => {
    const sent: SignInCode[] = [];
    const auth = createAuth({
      pool: s.pool,
      baseUrl: BASE_URL,
      secret: "x".repeat(40),
      secrets: createKeyring("s".repeat(40)),
      trustedOrigins: [],
      sendSignInCode: async (m) => void sent.push(m),
    });
    const ask = (path: string, json: unknown, acceptLanguage: string) =>
      auth.handler(
        new Request(`${BASE_URL}/api/auth${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: BASE_URL,
            "accept-language": acceptLanguage,
          },
          body: JSON.stringify(json),
        }),
      );
    return { sent, ask };
  };

  it("mails the code in the account's admin language, or the browser's without one", async () => {
    const { sent, ask } = capturing();
    const email = "lang@example.test";
    await s.account(email);
    const send = { email, type: "sign-in" };
    expect((await ask("/email-otp/send-verification-otp", send, "ja, fr-CA;q=0.8")).status).toBe(
      200,
    );
    expect(sent.at(-1)).toMatchObject({ email, type: "sign-in", locale: "fr" });

    const cookie = await s.signIn(email);
    const saved = await s.request("/api/auth/update-user", {
      method: "POST",
      cookie,
      json: { adminLocale: "de" },
    });
    expect(saved.status).toBe(200);
    expect((await ask("/email-otp/send-verification-otp", send, "fr")).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ email, locale: "de" });
  });

  it("mails no code of another type", async () => {
    const { sent, ask } = capturing();
    const email = "other-type@example.test";
    await s.signIn(email);
    for (const [path, json] of [
      ["/email-otp/send-verification-otp", { email, type: "email-verification" }],
      ["/email-otp/send-verification-otp", { email, type: "forget-password" }],
      ["/email-otp/request-password-reset", { email }],
    ] as const) {
      expect((await ask(path, json, "en")).status).toBe(200);
    }
    expect(sent).toEqual([]);
    expect(
      (await ask("/email-otp/send-verification-otp", { email, type: "sign-in" }, "en")).status,
    ).toBe(200);
    expect(sent).toHaveLength(1);
  });
});

describe("app role", () => {
  it("is idempotent to re-create", async () => {
    const url = await freshDatabase();
    const { migrate } = await import("@openodeon/db");
    await migrate(url);
    await ensureAppRole(url, { user: "odeon_test_server", password: "server-pw" });
    await ensureAppRole(url, { user: "odeon_test_server", password: "server-pw" });
  });
});

describe("organization creation", () => {
  it("is refused for a user who is not an instance admin", async () => {
    const cookie = await s.signIn("mallory@example.test");
    const res = await s.requestCreateOrg(cookie, "not-allowed");
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION");
  });

  it("the server's role cannot make anyone an instance admin", async () => {
    await s.signIn("trudy@example.test");
    await expect(
      s.pool.query(
        "INSERT INTO instance_admins (user_id) SELECT id FROM users WHERE email = 'trudy@example.test'",
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("request bodies", () => {
  const big = new Uint8Array(BODY_MAX + 1);

  it("are refused over the default limit on a route without one of its own", async () => {
    for (const path of ["/api/auth/sign-in/email-otp", "/v1/build-agent/claim", "/mcp"]) {
      const res = await s.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: big,
      });
      expect(res.status, path).toBe(413);
      expect(await res.json()).toEqual({ error: { code: "payload_too_large" } });
    }
  });

  it("are refused over the default limit without a Content-Length", async () => {
    const body = new ReadableStream({
      start(c) {
        c.enqueue(big);
        c.close();
      },
    });
    const res = await s.app.request(`${BASE_URL}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body,
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
  });

  it("are left to the limit of a /v1 operation that sets one", async () => {
    // The member check runs before the route's own 8 MB limit: without a session, 401.
    for (const [method, path] of [
      ["POST", "/v1/sessions"],
      ["PATCH", "/v1/sessions/s1"],
    ]) {
      const res = await s.request(path!, {
        method,
        headers: { "content-type": "application/json" },
        body: big,
      });
      expect(res.status, path).toBe(401);
    }
  });

  it("keep a route's own larger limit", async () => {
    const files = await testServer(localFiles(4 * BODY_MAX));
    try {
      const cookie = await files.signIn("big@example.test");
      await files.createOrg(cookie, "big-files");
      const up = await files.request("/v1/files", {
        method: "POST",
        cookie,
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(2 * BODY_MAX),
      });
      expect(up.status).toBe(201);
      const over = await files.request("/v1/files", {
        method: "POST",
        cookie,
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(4 * BODY_MAX + 1),
      });
      expect(over.status).toBe(413);
    } finally {
      await files.close();
    }
  });
});

describe("the client address Better Auth sees", () => {
  /** Signs `email` in with these headers and connection, and answers the session's address. */
  const sessionAddress = async (
    email: string,
    headers: Record<string, string>,
    peer?: string,
  ): Promise<string | null | undefined> => {
    const env = peer ? { incoming: { socket: { remoteAddress: peer } } } : undefined;
    const post = (path: string, json: unknown) =>
      s.app.request(
        `${BASE_URL}/api/auth${path}`,
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json", origin: BASE_URL },
          body: JSON.stringify(json),
        },
        env,
      );
    await s.account(email);
    await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    const otp = s.logs.findLast((l) => l.event === "auth.otp" && l.email === email)?.otp;
    const res = await post("/sign-in/email-otp", { email, otp });
    expect(res.status).toBe(200);
    const session = await s.request("/api/auth/get-session", {
      headers: {
        cookie: res.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      },
    });
    return ((await session.json()) as { session: { ipAddress?: string | null } }).session.ipAddress;
  };

  it("is the client behind two trusted proxies", async () => {
    expect(
      await sessionAddress("hops@example.test", { "x-forwarded-for": "203.0.113.7, 10.0.0.2" }),
    ).toBe("203.0.113.7");
  });

  it("is the peer when the peer is not a trusted proxy, whatever it forwards", async () => {
    expect(
      await sessionAddress("spoof@example.test", { "x-forwarded-for": "1.2.3.4" }, "198.51.100.9"),
    ).toBe("198.51.100.9");
  });
});
