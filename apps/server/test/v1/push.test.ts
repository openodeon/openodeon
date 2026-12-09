/**
 * Devices, favorites and push through the API: registering with the proof of work,
 * authenticating with the secret, favorites merged by the Rust core, drafts as a resource with
 * their permissions, sending to an audience through the job with a fake transport, results,
 * resumes, dead tokens, credentials kept secret, and what MCP may not do.
 */
import { generateKeyPairSync } from "node:crypto";
import {
  createKeyring,
  createSecretBox,
  loadCore,
  solveFormChallenge,
  startSend,
  type DeliveryResult,
} from "@openodeon/core";
import { createDb, withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import toolList from "../../mcp/tools.json" with { type: "json" };
import type { TaskDeps } from "../../src/jobs/task.ts";
import { pushSendTask } from "../../src/jobs/tasks/push.ts";
import { directTransport, fakeTransport, type FakeSend } from "../../src/push/index.ts";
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

  it("refuses an unknown event and a missing proof of work", async () => {
    const unknown = "00000000-0000-4000-8000-000000000999";
    expect((await call("GET", `/v1/devices/challenge?event=${unknown}`)).status).toBe(404);
    const r = await call("POST", `/v1/devices?event=${eventId}`, {
      json: { pow: "x:1", platform: "android", appVersion: "1", locale: "en" },
    });
    expect(r.status).toBe(422);
  });

  it("update their token, which leaves any other install of the event", async () => {
    const a = await register({ pushToken: "tok-shared" });
    const b = await register();
    const r = await call("PATCH", `/v1/devices/${b.id}`, {
      secret: b.secret,
      json: { pushToken: "tok-shared", locale: "fr-CA", notificationsEnabled: true },
    });
    expect(r.body).toMatchObject({ pushToken: true, locale: "fr-CA", notificationsEnabled: true });
    expect((await call("GET", `/v1/devices/${a.id}`, { secret: a.secret })).body.pushToken).toBe(
      false,
    );
    const off = await call("PATCH", `/v1/devices/${b.id}`, {
      secret: b.secret,
      json: { pushToken: null },
    });
    expect(off.body.pushToken).toBe(false);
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

  it("are deleted with everything attached", async () => {
    const d = await register();
    await call("POST", `/v1/devices/${d.id}/favorites`, {
      secret: d.secret,
      json: {
        favorites: [{ itemId: `session:${SESSION}`, favorite: true, updatedAt: 1, deviceId: d.id }],
      },
    });
    expect((await call("DELETE", `/v1/devices/${d.id}`, { secret: d.secret })).status).toBe(204);
    expect(await rows("SELECT 1 FROM device_favorites WHERE device_id = $1", [d.id])).toEqual([]);
    expect((await call("GET", `/v1/devices/${d.id}`, { secret: d.secret })).status).toBe(401);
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

  it("are drafted with push:write, translated by a translator, and read by a viewer", async () => {
    const n = await draft({ title: { en: "Hi" }, audience: {} }, cookies.editor);
    expect(n).toMatchObject({ state: "draft", eventId });
    expect(n.results).toBeUndefined();
    const viewer = await call("POST", `/v1/push-notifications?event=${eventId}`, {
      as: cookies.viewer,
      json: { title: { en: "x" }, audience: {} },
    });
    expect(viewer.body.error).toMatchObject({ code: "forbidden", permission: "push:write" });
    const tr = await call("PATCH", `/v1/push-notifications/${n.id}`, {
      as: cookies.translator,
      json: { title: { en: "Hi", fr: "Salut" } },
    });
    expect(tr.status, JSON.stringify(tr.body)).toBe(200);
    expect(
      (await call("GET", `/v1/push-notifications/${n.id}`, { as: cookies.viewer })).status,
    ).toBe(200);
    // Server-set fields are not inputs: the API drops them.
    const state = await call("PATCH", `/v1/push-notifications/${n.id}`, {
      as: cookie,
      json: { state: "sent" },
    });
    expect(state.body.state).toBe("draft");
    const units = await rows(
      "SELECT locale FROM translation_state WHERE entity_type = 'push_notification' AND entity_id = $1 ORDER BY locale",
      [n.id],
    );
    expect(units.map((u) => u.locale)).toEqual(["en", "fr"]);
  });

  it("count their audience", async () => {
    const all = await call("POST", `/v1/push/audience?event=${eventId}`, {
      as: cookie,
      json: { audience: {} },
    });
    expect(all.body).toMatchObject({ total: 2, platforms: { ios: 1, android: 1 } });
    const fav = await call("POST", `/v1/push/audience?event=${eventId}`, {
      as: cookies.viewer,
      json: { audience: { favorited: { kind: "session", id: SESSION } } },
    });
    expect(fav.body).toEqual({
      total: 1,
      platforms: { ios: 1, android: 0 },
      locales: { "fr-CA": 1 },
    });
    const fr = await call("POST", `/v1/push/audience?event=${eventId}`, {
      as: cookie,
      json: { audience: { locales: ["fr"], platforms: ["ios"] } },
    });
    expect(fr.body.total).toBe(1);
  });

  it("link to a screen of the live app", async () => {
    const link = { kind: "screen", screenId: "schedule" };
    const before = await call("POST", `/v1/push-notifications?event=${eventId}`, {
      as: cookie,
      json: { title: { en: "Times" }, audience: {}, link },
    });
    expect(before.status).toBe(422);
    expect(before.body.error).toMatchObject({ code: "screen_not_found", field: "link" });
    const pub = await call("POST", `/v1/app/publish?event=${eventId}`, { as: cookie, json: {} });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    const n = await draft({ title: { en: "Times" }, audience: {}, link });
    expect(n.link).toEqual(link);
    const gone = await call("PATCH", `/v1/push-notifications/${n.id}`, {
      as: cookie,
      json: { link: { kind: "screen", screenId: "nope" } },
    });
    expect(gone.body.error).toMatchObject({ code: "screen_not_found" });
    const bad = await call("PATCH", `/v1/push-notifications/${n.id}`, {
      as: cookie,
      json: { link: { kind: "screen", screenId: "schedule", url: "https://festival.example" } },
    });
    expect(bad.status).toBe(400);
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

  it("need a title in the default locale to send, and a future time to schedule", async () => {
    const n = await draft({ title: { fr: "Seulement" }, audience: {} });
    const r = await call("POST", `/v1/push-notifications/${n.id}/send`, { as: cookie });
    expect(r.body.error).toMatchObject({ code: "push_text_missing", field: "title" });
    const m = await draft({ title: { en: "Later" }, audience: {} });
    const past = await call("POST", `/v1/push-notifications/${m.id}/schedule`, {
      as: cookie,
      json: { sendAt: "2020-01-01T00:00:00Z" },
    });
    expect(past.body.error.code).toBe("send_at_past");
  });

  it("are scheduled, then cancelled for good", async () => {
    const n = await draft({
      title: { en: "Tomorrow" },
      audience: {},
      sendAt: "2099-01-01T10:00:00Z",
    });
    const r = await call("POST", `/v1/push-notifications/${n.id}/schedule`, { as: cookie });
    expect(r.body).toMatchObject({ state: "scheduled", sendAt: "2099-01-01T10:00:00Z" });
    const jobs = await rows(
      `SELECT j.run_at FROM graphile_worker._private_jobs j JOIN graphile_worker._private_tasks t ON t.id = j.task_id
       WHERE t.identifier = 'push.send' AND j.key = $1`,
      [`push.send:${n.id}`],
    );
    expect(new Date(jobs[0]!.run_at).toISOString()).toBe("2099-01-01T10:00:00.000Z");
    // Not due yet: the job does nothing.
    const before = fake.sent.length;
    await runSend(n.id);
    expect(fake.sent.length).toBe(before);
    expect(
      (await call("DELETE", `/v1/push-notifications/${n.id}`, { as: cookie })).body.error.code,
    ).toBe("notification_active");
    const c = await call("POST", `/v1/push-notifications/${n.id}/cancel`, { as: cookie });
    expect(c.body.state).toBe("cancelled");
    expect(
      (await call("POST", `/v1/push-notifications/${n.id}/cancel`, { as: cookie })).status,
    ).toBe(409);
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

  it("fail cleanly without credentials when sending for real", async () => {
    const box = createSecretBox(SECRETS_KEY);
    const n = await draft({ title: { en: "Real" }, audience: {} });
    await call("POST", `/v1/push-notifications/${n.id}/send`, { as: cookie });
    await runSend(n.id, 1, { transport: directTransport(), box, core });
    const r = await call("GET", `/v1/push-notifications/${n.id}`, { as: cookie });
    expect(r.body).toMatchObject({
      state: "failed",
      error: "push_credentials_missing",
      results: { targeted: 2, sent: 0, failed: 2 },
    });
  });

  it("test-send a draft to one install", async () => {
    const n = await draft({ title: { en: "Test", fr: "Essai" }, audience: {} });
    const r = await call("POST", `/v1/push-notifications/${n.id}/test`, {
      as: cookies.editor,
      json: { deviceId: fr.id },
    });
    expect(r.body).toEqual({ status: "sent", locale: "fr" });
    expect(fake.sent.at(-1)!.message.payload.test).toBe(true);
    expect((await call("GET", `/v1/push-notifications/${n.id}`, { as: cookie })).body.state).toBe(
      "draft",
    );
  });

  it("start with the fan-out once, even when the job runs twice", async () => {
    const n = await draft({ title: { en: "Once" }, audience: {} });
    await call("POST", `/v1/push-notifications/${n.id}/send`, { as: cookie });
    await withOrg(db, orgId, (tx) => startSend(tx, n.id));
    await withOrg(db, orgId, (tx) => startSend(tx, n.id));
    expect(
      await rows("SELECT count(*)::int AS n FROM push_deliveries WHERE notification_id = $1", [
        n.id,
      ]),
    ).toEqual([{ n: 2 }]);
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

  it("keep the Android app's Firebase client beside the service account", async () => {
    const serviceAccount = JSON.stringify({
      type: "service_account",
      project_id: "demo-project",
      client_email: "push@demo-project.iam.gserviceaccount.com",
      private_key: rsa,
    });
    const googleServices = (project: string, pkg: string) => ({
      project_info: { project_number: "1234567890", project_id: project },
      client: [
        {
          client_info: {
            mobilesdk_app_id: "1:1234567890:android:0a1b2c3d4e5f",
            android_client_info: { package_name: pkg },
          },
          api_key: [{ current_key: "AIzaSyD-example_key-0123456789abcdefghi" }],
        },
      ],
    });
    const put = (json: Record<string, unknown>) =>
      call("PUT", `/v1/push-credentials/android?event=${eventId}`, { as: cookie, json });
    // The file names the event's Android application id, which it does not have yet.
    const early = await put({
      serviceAccount,
      googleServices: googleServices("demo-project", "a.b"),
    });
    expect(early.body.error).toMatchObject({
      code: "invalid_credential",
      field: "googleServices.client",
    });
    const identity = await call("PATCH", `/v1/app-identity?event=${eventId}`, {
      as: cookie,
      json: { androidApplicationId: "org.example.fest" },
    });
    expect(identity.status, JSON.stringify(identity.body)).toBe(200);
    for (const [project, pkg, field] of [
      ["other-app", "org.example.fest", "googleServices.project_info.project_id"],
      ["demo-project", "org.example.other", "googleServices.client"],
    ] as const) {
      const refused = await put({ serviceAccount, googleServices: googleServices(project, pkg) });
      expect(refused.body.error).toMatchObject({ code: "invalid_credential", field });
    }
    const stored = await put({
      serviceAccount,
      googleServices: JSON.stringify(googleServices("demo-project", "org.example.fest")),
    });
    expect(stored.body.android).toMatchObject({
      projectId: "demo-project",
      appId: "1:1234567890:android:0a1b2c3d4e5f",
    });
    // A new key of the same project keeps the client; the audit log never holds its API key.
    expect((await put({ serviceAccount })).body.android.appId).toBe(
      "1:1234567890:android:0a1b2c3d4e5f",
    );
    expect(
      JSON.stringify(
        await rows("SELECT summary FROM audit_log WHERE action = 'push_credentials.update'"),
      ),
    ).not.toContain("AIzaSyD");
    // Another project's key drops it: its phones would register where this key cannot send.
    const moved = await put({
      serviceAccount: serviceAccount.replaceAll("demo-project", "other-project"),
    });
    expect(moved.body.android).toMatchObject({ projectId: "other-project", appId: null });
  });

  it("are checked on write and need settings:manage", async () => {
    const bad = await call("PUT", `/v1/push-credentials/ios?event=${eventId}`, {
      as: cookie,
      json: { keyId: "ABC123DEFG", teamId: "TEAM123456", bundleId: "com.example.fest", p8: rsa },
    });
    expect(bad.body.error).toMatchObject({ code: "invalid_credential", field: "p8" });
    const editor = await call("GET", `/v1/push-credentials?event=${eventId}`, {
      as: cookies.editor,
    });
    expect(editor.body.error).toMatchObject({ code: "forbidden", permission: "settings:manage" });
    expect(
      (await call("DELETE", `/v1/push-credentials/android?event=${eventId}`, { as: cookie }))
        .status,
    ).toBe(204);
    expect(
      (await call("GET", `/v1/push-credentials?event=${eventId}`, { as: cookie })).body.android,
    ).toBeNull();
  });
});

describe("MCP", () => {
  it("drafts and reads, and never sends, schedules, cancels or touches credentials", () => {
    const names = toolList.tools.map((t) => t.name).filter((n) => n.includes("push"));
    expect(names.sort()).toEqual([
      "push_get_audience",
      "push_list_deliveries",
      "push_notifications_create",
      "push_notifications_delete",
      "push_notifications_get",
      "push_notifications_list",
      "push_notifications_restore",
      "push_notifications_update",
    ]);
    expect(toolList.scopes).toContain("push:write");
    expect(toolList.scopes).not.toContain("push:send");
    for (const t of toolList.tools) expect(t.permission).not.toBe("push:send");
  });
});
