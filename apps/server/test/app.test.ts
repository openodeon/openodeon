import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BODY_MAX, createApp } from "../src/app.ts";
import { createLogger } from "../src/log.ts";
import { freshDatabase, testContainer, testServer } from "./helpers.ts";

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
});

describe("email OTP sign-in", () => {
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
});
