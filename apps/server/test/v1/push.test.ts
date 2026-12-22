/**
 * Devices, favorites and push through the API: registering with the proof of work, authenticating
 * with the secret, favorites merged by the Rust core, sending to an audience through the job with
 * a fake transport, resumes, dead tokens, and credentials kept secret.
 */
import { generateKeyPairSync } from "node:crypto";
import { createKeyring, loadCore, solveFormChallenge, type DeliveryResult } from "@openodeon/core";
import { createDb, withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TaskDeps } from "../../src/jobs/task.ts";
import { pushRecoverTask, pushSendTask } from "../../src/jobs/tasks/push.ts";
import { fakeTransport, type FakeSend } from "../../src/push/index.ts";
import { localFiles, testServer } from "../helpers.ts";

const SECRET = "push-test-secret-push-test-secret-0123456789";
const SECRETS_KEY = "push-test-secrets-key-push-test-secrets-key-0123";
const BITS = 8;

let respond: (s: FakeSend) => DeliveryResult = () => ({ status: "sent" });
const fake = fakeTransport(undefined, (s) => respond(s));
const core = loadCore("napi");

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let db: ReturnType<typeof createDb>;
let owner: pg.Pool;
let cookie: string;
let orgId: string;
let eventId: string;
const cookies: Record<string, string> = {};
const SESSION = "00000000-0000-4000-8000-0000000000aa";

type Body = Record<string, any>;
async function call(
  method: string,
  path: string,
  o: { json?: unknown; as?: string; secret?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (o.secret) headers.authorization = `Bearer ${o.secret}`;
  const res = await s.request(path, {
    method,
    headers,
    ...(o.as !== undefined ? { cookie: o.as } : {}),
    ...(o.json !== undefined ? { json: o.json } : {}),
  });
  const text = await res.text();
  return { status: res.status, res, body: (text ? JSON.parse(text) : {}) as Body };
}
const rows = async (q: string, v: unknown[] = []) => (await owner.query(q, v)).rows as Body[];

async function register(extra: Record<string, unknown> = {}) {
  const ch = await call("GET", `/v1/devices/challenge?event=${eventId}`);
  expect(ch.status).toBe(200);
  const pow = await solveFormChallenge(ch.body.challenge, ch.body.bits);
  const r = await call("POST", `/v1/devices?event=${eventId}`, {
    json: { pow, platform: "ios", appVersion: "1.0.0", build: 3, locale: "en", ...extra },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.id as string, secret: r.body.secret as string, pow, device: r.body.device };
}

/** Runs the send job as the server's queue does, or with another transport as `push`. */
const runSend = (id: string, attempts = 1, push: TaskDeps["push"] = s.container.taskDeps.push) =>
  pushSendTask.run(
    { notificationId: id },
    {
      log: s.log,
      deps: { ...s.container.taskDeps, push },
      jobs: s.jobs,
      job: { id: "1", attempts, maxAttempts: 10 },
      signal: new AbortController().signal,
      orgId,
      withOrg: (fn) => withOrg(db, orgId, fn),
    },
  );

async function draft(body: Record<string, unknown>, as = cookie) {
  const r = await call("POST", `/v1/push-notifications?event=${eventId}`, {
    as,
    json: { ...body },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}

beforeAll(async () => {
  s = await testServer(localFiles(), {
    config: { secrets: createKeyring(SECRETS_KEY), authSecret: SECRET, push: { powBits: BITS } },
    pushTransport: fake,
  });
  db = createDb(s.pool);
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@push.test");
  orgId = await s.createOrg(cookie, "push-org");
  const ev = await call("POST", "/v1/events", {
    as: cookie,
    json: {
      name: { en: "Fest" },
      slug: "push-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    },
  });
  eventId = ev.body.id;
  for (const role of ["editor", "translator", "viewer"]) {
    cookies[role] = await s.memberWithRole(`${role}@push.test`, orgId, role);
  }
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("devices", () => {
  it("register with a proof of work spent once, and authenticate with their secret", async () => {
    const d = await register({ pushToken: "aa01", notificationsEnabled: true, topics: ["news"] });
    expect(d.device).toMatchObject({
      eventId,
      platform: "ios",
      locale: "en",
      pushToken: true,
      apnsEnvironment: "production",
      notificationsEnabled: true,
      topics: ["news"],
    });
    expect(JSON.stringify(d.device)).not.toContain("aa01");
    const again = await call("POST", `/v1/devices?event=${eventId}`, {
      json: { pow: d.pow, platform: "ios", appVersion: "1.0.0", locale: "en" },
    });
    expect(again.body.error.code).toBe("challenge_invalid");
    expect((await call("GET", `/v1/devices/${d.id}`, { secret: d.secret })).status).toBe(200);
    for (const secret of [undefined, "wrong", d.secret + "x"]) {
      const r = await call("GET", `/v1/devices/${d.id}`, { secret });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe("device_unauthorized");
    }
    const [row] = await rows("SELECT secret_hash FROM devices WHERE id = $1", [d.id]);
    expect(row!.secret_hash).not.toBe(d.secret);
  });

  it("merge favorites last-writer-wins and return the whole set", async () => {
    const d = await register();
    const fav = (itemId: string, favorite: boolean, updatedAt: number, deviceId = d.id) => ({
      itemId,
      favorite,
      updatedAt,
      deviceId,
    });
    const first = await call("POST", `/v1/devices/${d.id}/favorites`, {
      secret: d.secret,
      json: { favorites: [fav(`session:${SESSION}`, true, 1000), fav("future_kind:x1", true, 5)] },
    });
    expect(first.status).toBe(200);
    // An older un-favorite loses, a newer one wins; the set comes back sorted by itemId.
    const older = await call("POST", `/v1/devices/${d.id}/favorites`, {
      secret: d.secret,
      json: { favorites: [fav(`session:${SESSION}`, false, 900)] },
    });
    expect(older.body.favorites).toEqual([
      fav("future_kind:x1", true, 5),
      fav(`session:${SESSION}`, true, 1000),
    ]);
    const newer = await call("POST", `/v1/devices/${d.id}/favorites`, {
      secret: d.secret,
      json: { favorites: [fav(`session:${SESSION}`, false, 2000)] },
    });
    expect(newer.body.favorites[1]).toEqual(fav(`session:${SESSION}`, false, 2000));
    // The same merge again changes nothing; the Rust merge agrees with the server.
    const stored = await call("GET", `/v1/devices/${d.id}/favorites`, { secret: d.secret });
    expect(stored.body.favorites).toEqual(newer.body.favorites);
    expect(JSON.parse(core.mergeFavorites(JSON.stringify(stored.body.favorites), "[]"))).toEqual(
      stored.body.favorites,
    );
    const other = await call("POST", `/v1/devices/${d.id}/favorites`, {
      secret: d.secret,
      json: { favorites: [fav("session:x", true, 1), fav("session:y", true, 1, "someone")] },
    });
    expect(other.status).toBe(422);
    expect(other.body.error).toEqual({ code: "device_mismatch", index: 1 });
    const bad = await call("POST", `/v1/devices/${d.id}/favorites`, {
      secret: d.secret,
      json: { favorites: [fav("no kind", true, 1)] },
    });
    expect(bad.status).toBe(400);
  });
});

describe("push notifications", () => {
  let fr: Awaited<ReturnType<typeof register>>;
  let en: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    // Only the two installs below: earlier tests leave others with tokens.
    await owner.query("DELETE FROM devices");
    fr = await register({ locale: "fr-CA", pushToken: "tok-fr", notificationsEnabled: true });
    en = await register({
      platform: "android",
      locale: "en",
      pushToken: "tok-en",
      notificationsEnabled: true,
    });
    await call("POST", `/v1/devices/${fr.id}/favorites`, {
      secret: fr.secret,
      json: {
        favorites: [
          { itemId: `session:${SESSION}`, favorite: true, updatedAt: 1, deviceId: fr.id },
        ],
      },
    });
  });

  it("send to installs that favorited an item, each in its language, once", async () => {
    const n = await draft({
      title: { en: "Your set starts", fr: "Votre concert commence" },
      body: { en: "Main stage" },
      link: { kind: "entity", entity: "session", id: SESSION },
      audience: { favorited: { kind: "session", id: SESSION } },
    });
    const translator = await call("POST", `/v1/push-notifications/${n.id}/send`, {
      as: cookies.translator,
    });
    expect(translator.body.error).toMatchObject({ code: "forbidden", permission: "push:send" });
    const sent = await call("POST", `/v1/push-notifications/${n.id}/send`, { as: cookies.editor });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.state).toBe("sending");
    const before = fake.sent.length;
    await runSend(n.id);
    await runSend(n.id);
    const mine = fake.sent.slice(before);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.target).toEqual({
      platform: "ios",
      token: "tok-fr",
      apnsEnvironment: "production",
    });
    expect(mine[0]!.message).toMatchObject({
      title: "Votre concert commence",
      body: "Main stage",
      payload: {
        v: 1,
        notificationId: n.id,
        eventId,
        link: { kind: "entity", entity: "session", id: SESSION },
      },
    });
    const after = await call("GET", `/v1/push-notifications/${n.id}`, { as: cookie });
    expect(after.body).toMatchObject({
      state: "sent",
      results: { targeted: 1, sent: 1, failed: 0, invalid: 0 },
    });
    const deliveries = await call("GET", `/v1/push-notifications/${n.id}/deliveries`, {
      as: cookie,
    });
    expect(deliveries.body.items).toEqual([
      expect.objectContaining({
        deviceId: fr.id,
        platform: "ios",
        locale: "fr",
        status: "sent",
        attempts: 1,
      }),
    ]);
    const unknown = await call("GET", "/v1/push-notifications/nope/deliveries", { as: cookie });
    expect(unknown.status).toBe(404);
    const changed = await call("PATCH", `/v1/push-notifications/${n.id}`, {
      as: cookie,
      json: { title: { en: "Late" } },
    });
    expect(changed.body.error.code).toBe("notification_not_draft");
    const audit = await rows(
      "SELECT action, source FROM audit_log WHERE entity_id = $1 ORDER BY created_at",
      [n.id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "push_notification.create",
      "push_notification.send",
      "push_notification.finish",
    ]);
  });

  it("drop dead tokens, retry later, and never resend what a dead worker claimed", async () => {
    respond = (x) =>
      x.target.platform === "android"
        ? { status: "invalid", error: "UNREGISTERED" }
        : { status: "retry", error: "http_503", retryAfterMs: 60_000 };
    const n = await draft({ title: { en: "Everyone" }, audience: {} });
    await call("POST", `/v1/push-notifications/${n.id}/send`, { as: cookie });
    await runSend(n.id);
    respond = () => ({ status: "sent" });
    expect((await call("GET", `/v1/devices/${en.id}`, { secret: en.secret })).body.pushToken).toBe(
      false,
    );
    const [retry] = await rows(
      "SELECT status, attempts, next_attempt_at > now() + interval '50 seconds' AS later FROM push_deliveries WHERE notification_id = $1 AND device_id = $2",
      [n.id, fr.id],
    );
    expect(retry).toEqual({ status: "pending", attempts: 1, later: true });
    const state = await call("GET", `/v1/push-notifications/${n.id}`, { as: cookie });
    expect(state.body).toMatchObject({ state: "sending", results: { targeted: 2, invalid: 1 } });
    // A worker died holding the row: the next run fails it instead of sending it again.
    await owner.query(
      "UPDATE push_deliveries SET status = 'in_flight', updated_at = now() - interval '1 hour' WHERE notification_id = $1 AND device_id = $2",
      [n.id, fr.id],
    );
    const before = fake.sent.length;
    await runSend(n.id);
    expect(fake.sent.length).toBe(before);
    const done = await call("GET", `/v1/push-notifications/${n.id}`, { as: cookie });
    expect(done.body).toMatchObject({
      state: "failed",
      error: "interrupted",
      results: { targeted: 2, sent: 0, failed: 1, invalid: 1 },
    });
    await call("PATCH", `/v1/devices/${en.id}`, {
      secret: en.secret,
      json: { pushToken: "tok-en" },
    });
  });
});

describe("a send whose worker died", () => {
  const devices: string[] = [];
  beforeAll(async () => {
    await owner.query("DELETE FROM devices");
    for (const t of ["r1", "r2"]) {
      devices.push((await register({ pushToken: t, notificationsEnabled: true })).id);
    }
  });

  const recover = () =>
    pushRecoverTask.run(
      {},
      {
        log: s.log,
        deps: s.container.taskDeps,
        jobs: s.jobs,
        job: { id: "2", attempts: 1, maxAttempts: 1 },
        signal: new AbortController().signal,
        db,
      },
    );
  const jobsOf = (id: string) =>
    rows(
      `SELECT id, key, locked_at IS NOT NULL AS held, attempts < max_attempts AS runs
       FROM graphile_worker.jobs WHERE id = ANY($2::bigint[]) OR key = $1 ORDER BY id`,
      [`push.send:${id}`, [held[id] ?? "0"]],
    );
  const held: Record<string, string> = {};
  /** The send's job as a worker took it `seconds` ago, and nothing recorded since. */
  async function take(id: string, seconds: number) {
    const [j] = await rows(
      `UPDATE graphile_worker._private_jobs SET locked_by = 'gone', attempts = 1,
         locked_at = now() - make_interval(secs => $2) WHERE key = $1 RETURNING id`,
      [`push.send:${id}`, seconds],
    );
    held[id] = j!.id;
    await silent(id, seconds);
  }
  const silent = (id: string, seconds: number) =>
    owner.query(
      "UPDATE push_notifications SET updated_at = now() - make_interval(secs => $2) WHERE id = $1",
      [id, seconds],
    );
  async function sending(title: string) {
    const n = await draft({ title: { en: title }, audience: {} });
    await call("POST", `/v1/push-notifications/${n.id}/send`, { as: cookie });
    return n.id as string;
  }

  it("is queued again once, and no install gets it twice though the old run is alive", async () => {
    const id = await sending("Slow");
    // The old run has claimed both rows and waits for the provider's answers.
    const gate = Promise.withResolvers<void>();
    const claimed = Promise.withResolvers<void>();
    const slow: string[] = [];
    const old = runSend(id, 1, {
      ...s.container.taskDeps.push,
      transport: {
        ...fake,
        async send(_c, target) {
          slow.push(target.token);
          if (slow.length === 2) claimed.resolve();
          await gate.promise;
          return { status: "sent" };
        },
      },
    });
    await claimed.promise;
    // A third install's row, which nobody has claimed.
    const late = await register({ pushToken: "r3", notificationsEnabled: true });
    await owner.query(
      `INSERT INTO push_deliveries (org_id, notification_id, device_id, platform)
       VALUES ($1, $2, $3, 'ios')`,
      [orgId, id, late.id],
    );

    await take(id, 170);
    await recover();
    expect(await jobsOf(id)).toMatchObject([{ held: true, key: `push.send:${id}` }]);
    await take(id, 200);
    await silent(id, 20);
    await recover();
    expect(await jobsOf(id)).toHaveLength(1);

    await silent(id, 200);
    await recover();
    await recover();
    expect(await jobsOf(id)).toMatchObject([
      { id: held[id], key: null, held: true, runs: false },
      { key: `push.send:${id}`, held: false, runs: true },
    ]);

    const before = fake.sent.length;
    await runSend(id);
    expect(fake.sent.slice(before).map((x) => x.target.token)).toEqual(["r3"]);
    gate.resolve();
    await old;
    expect(slow.sort()).toEqual(["r1", "r2"]);
    const after = await call("GET", `/v1/push-notifications/${id}`, { as: cookie });
    expect(after.body).toMatchObject({ state: "sent", results: { sent: 3, failed: 0 } });
    await owner.query("DELETE FROM devices WHERE id = $1", [late.id]);
  });

  it("leaves alone a send that waits for a retry, and one cancelled", async () => {
    const id = await sending("Backoff");
    respond = () => ({ status: "retry", error: "http_503", retryAfterMs: 3_600_000 });
    await runSend(id);
    respond = () => ({ status: "sent" });
    await silent(id, 600);
    const waiting = () =>
      rows("SELECT run_at FROM graphile_worker.jobs WHERE key = $1", [`push.send:${id}`]);
    const [before] = await waiting();
    expect(new Date(before!.run_at).getTime()).toBeGreaterThan(Date.now() + 3_000_000);
    await recover();
    expect(await waiting()).toEqual([before]);

    const gone = await sending("Cancelled");
    await take(gone, 600);
    await call("POST", `/v1/push-notifications/${gone}/cancel`, { as: cookie });
    await silent(gone, 600);
    await recover();
    expect(await jobsOf(gone)).toMatchObject([{ id: held[gone], held: true }]);
  });
});

describe("credentials", () => {
  const p8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();

  it("are stored sealed and never come back", async () => {
    const ios = await call("PUT", `/v1/push-credentials/ios?event=${eventId}`, {
      as: cookie,
      json: { keyId: "ABC123DEFG", teamId: "TEAM123456", bundleId: "com.example.fest", p8 },
    });
    expect(ios.status, JSON.stringify(ios.body)).toBe(200);
    const android = await call("PUT", `/v1/push-credentials/android?event=${eventId}`, {
      as: cookie,
      json: {
        serviceAccount: JSON.stringify({
          type: "service_account",
          project_id: "demo-project",
          client_email: "push@demo-project.iam.gserviceaccount.com",
          private_key: rsa,
          token_uri: "http://169.254.169.254/",
        }),
      },
    });
    expect(android.status, JSON.stringify(android.body)).toBe(200);
    const got = await call("GET", `/v1/push-credentials?event=${eventId}`, { as: cookie });
    expect(got.body).toMatchObject({
      ios: {
        keyId: "ABC123DEFG",
        teamId: "TEAM123456",
        bundleId: "com.example.fest",
        readable: true,
      },
      android: {
        projectId: "demo-project",
        clientEmail: "push@demo-project.iam.gserviceaccount.com",
        readable: true,
      },
    });
    const all =
      JSON.stringify(got.body) + JSON.stringify(await rows("SELECT * FROM push_credentials"));
    expect(all).not.toContain("PRIVATE KEY");
    const audit = JSON.stringify(
      await rows("SELECT summary FROM audit_log WHERE action LIKE 'push_credentials.%'"),
    );
    expect(audit).toContain("ABC123DEFG");
    expect(audit).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(s.logs)).not.toContain("PRIVATE KEY");
  });
});
