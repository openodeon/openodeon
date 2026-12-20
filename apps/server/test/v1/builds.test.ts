/**
 * Native app builds through the API: the app identity, sealed store credentials, drafts,
 * starting a build as a person, the agent protocol from claim to upload, leases, cancelling,
 * rollouts with their stop, and what never shows: secrets in answers, logs and the audit log.
 */
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedFixtures, type Build } from "@openodeon/core";
import { BUNDLED_FEEDS, buildManifestSchema, contentName } from "@openodeon/schema";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addBuildAgent, testServer } from "../helpers.ts";
import { feedSettled, json } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
/** App Store Connect's API, faked: what was asked of it and what it answers. */
const apple = {
  calls: [] as { method: string; url: string; body: unknown }[],
  answer: (_method: string, _url: string): Response => Response.json({ data: [] }),
};
/** An Apple that has the identifier and the app of whatever bundle id it is asked for. */
const appleKnows = (_method: string, url: string): Response => {
  const id = new URL(url).searchParams.get(
    url.includes("/apps?") ? "filter[bundleId]" : "filter[identifier]",
  );
  return Response.json({ data: [{ id: "A1", attributes: { identifier: id, bundleId: id } }] });
};
apple.answer = appleKnows;
/** Google's token endpoint and the Play Developer API, faked: a Play that has every app. */
const play = {
  calls: [] as { method: string; url: string }[],
  token: (): Response => Response.json({ access_token: "play-token", expires_in: 3600 }),
  edit: (): Response => Response.json({ id: "E1" }),
};
let s: Server;
let owner: pg.Pool;
let cookie: string;
let editor: string;
let orgId: string;
let eventId: string;
let iconId: string;
/** The platforms the server asked a build runner for, in order. */
const woken: string[] = [];

const ADMIN = { "x-odeon-client": "admin/0.0.0" };
const P8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const RSA = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const KEYSTORE = randomBytes(256).toString("base64");
const STORE_PASSWORD = "store-pass-0123456789";
const KEY_PASSWORD = "key-pass-0123456789";
/** A line of the RSA key, as a tool might print it. */
const RSA_LINE = RSA.split("\n")[3]!;

/** A certificate and its key as a build lane makes them: the key in PEM, the certificate in DER. */
function distCert(): { privateKey: string; certificate: string } {
  const dir = mkdtempSync(join(tmpdir(), "odeon-cert-"));
  const key = join(dir, "key.pem");
  const cer = join(dir, "cert.cer");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "30",
      "-subj",
      "/CN=Apple Distribution: Fest (TEAM123456)",
      "-keyout",
      key,
      "-outform",
      "DER",
      "-out",
      cer,
    ],
    { stdio: "ignore" },
  );
  return {
    privateKey: readFileSync(key, "utf8"),
    certificate: readFileSync(cer).toString("base64"),
  };
}

async function req(path: string, init: Parameters<Server["request"]>[1] = {}) {
  return s.request(path, { cookie, ...init, headers: { ...ADMIN, ...init.headers } });
}
async function ok<T>(res: Response, status = 200): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(status);
  return json<T>(res);
}

const agent = (name: string, platforms = ["ios", "android"]) =>
  addBuildAgent(owner, name, platforms);
const asAgent = (token: string, path: string, init: RequestInit & { json?: unknown } = {}) =>
  s.request(path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) },
  });

interface Claim {
  buildId: string;
  platform: string;
  manifestSha256: string;
  manifest: Record<string, unknown>;
  jobToken: string;
  attempt: number;
}
async function claim(token: string): Promise<Claim | null> {
  const res = await asAgent(token, "/v1/build-agent/claim", { method: "POST", json: {} });
  if (res.status === 204) return null;
  return ok<Claim>(res);
}
const job = (token: string, c: Claim, path: string, init: RequestInit & { json?: unknown } = {}) =>
  asAgent(token, `/v1/build-agent/jobs/${c.buildId}${path}`, {
    ...init,
    headers: { "x-odeon-job-token": c.jobToken },
  });

async function draft(input: Record<string, unknown>): Promise<Build> {
  return ok<Build>(
    await req(`/v1/builds?event=${eventId}`, {
      method: "POST",
      json: { shellVersion: "0.1.0", ...input },
    }),
    201,
  );
}
const start = (id: string, as = cookie) =>
  s.request(`/v1/builds/${id}/start`, { method: "POST", cookie: as, headers: ADMIN });

beforeAll(async () => {
  s = await testServer(undefined, {
    buildWake: async (platform) => {
      woken.push(platform);
      return true;
    },
    appleFetch: (async (url: string | URL | Request, init?: RequestInit) => {
      apple.calls.push({ method: init?.method ?? "GET", url: String(url), body: init?.body });
      return apple.answer(init?.method ?? "GET", String(url));
    }) as typeof fetch,
    googleFetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      play.calls.push({ method, url: String(url) });
      if (String(url).includes("oauth2")) return play.token();
      return method === "DELETE" ? new Response(null, { status: 204 }) : play.edit();
    }) as typeof fetch,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@builds.test");
  orgId = await s.createOrg(cookie, "builds");
  editor = await s.memberWithRole("editor@builds.test", orgId, "editor");
  const { createDb } = await import("@openodeon/db");
  const seed = await seedFixtures(createDb(s.pool), orgId);
  eventId = seed.eventId;
  // The fixture map names a tile file nobody stored; a build would refuse it (map_file_missing).
  // The maps' files of a build are build-maps.test.ts's.
  await owner.query("UPDATE maps SET tiles = NULL");
  const png = await sharp({
    create: { width: 1024, height: 1024, channels: 3, background: "#cc3366" },
  })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "icon.png");
  iconId = (
    await ok<{ id: string }>(await req("/v1/media/upload", { method: "POST", body: form }), 201)
  ).id;
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the app identity and its credentials", () => {
  it("says what a build lacks, and is changed with settings:manage", async () => {
    const before = await ok<{ missing: { ios: string[] } }>(
      await req(`/v1/app-identity?event=${eventId}`),
    );
    expect(before.missing.ios).toEqual(
      expect.arrayContaining(["iosBundleId", "displayName", "appleTeamId"]),
    );
    const patch = {
      iosBundleId: "org.example.fest",
      androidApplicationId: "org.example.fest",
      displayName: { en: "Fest", fr: "Fête" },
      appleTeamId: "ABCDE12345",
      urlScheme: "fest",
    };
    const denied = await s.request(`/v1/app-identity?event=${eventId}`, {
      method: "PATCH",
      cookie: editor,
      json: patch,
    });
    expect(denied.status).toBe(403);
    await ok(await req(`/v1/app-identity?event=${eventId}`, { method: "PATCH", json: patch }));
    // The icon and the launch background are the app document's, in its live version.
    await ok(
      await req(`/v1/app?event=${eventId}`, {
        method: "PATCH",
        json: { iconId, splashColor: "#146eb4" },
      }),
    );
    await ok(await req(`/v1/app/publish?event=${eventId}`, { method: "POST", json: {} }));
    const after = await ok<{
      missing: { ios: string[] };
      displayName: Record<string, string>;
      iconId: string;
      splashColor: string;
      appVersion: number;
    }>(await req(`/v1/app-identity?event=${eventId}`));
    expect(after).toMatchObject({
      iconId,
      splashColor: "#146eb4",
      appVersion: expect.any(Number),
    });
    expect(after.displayName.fr).toBe("Fête");
    expect(after.missing.ios).toEqual(["credentials.asc_api_key"]);
  });

  it("stores credentials sealed and never answers, logs or audits a secret", async () => {
    const bad = await req(`/v1/app-identity/credentials/asc_api_key?event=${eventId}`, {
      method: "PUT",
      json: { issuerId: crypto.randomUUID(), keyId: "KEY1234567", p8: "not a key" },
    });
    expect(bad.status).toBe(422);
    expect(await json(bad)).toEqual({ error: { code: "invalid_credential", field: "p8" } });
    await ok(
      await req(`/v1/app-identity/credentials/asc_api_key?event=${eventId}`, {
        method: "PUT",
        json: { issuerId: crypto.randomUUID(), keyId: "KEY1234567", p8: P8 },
      }),
    );
    await ok(
      await req(`/v1/app-identity/credentials/android_upload_key?event=${eventId}`, {
        method: "PUT",
        json: {
          keystore: KEYSTORE,
          storePassword: STORE_PASSWORD,
          keyAlias: "upload",
          keyPassword: KEY_PASSWORD,
        },
      }),
    );
    const read = await req(`/v1/app-identity/credentials/play_service_account?event=${eventId}`, {
      method: "PUT",
      json: {
        serviceAccount: {
          type: "service_account",
          project_id: "fest-play-123",
          client_email: "builds@fest-play-123.iam.gserviceaccount.com",
          private_key: RSA,
        },
      },
    });
    const text = await read.clone().text();
    expect(read.status, text).toBe(200);
    for (const secret of [P8, KEYSTORE, STORE_PASSWORD, KEY_PASSWORD, RSA_LINE]) {
      expect(text).not.toContain(secret.slice(40, 70) || secret);
    }
    const creds = await json<{ ascApiKey: { keyId: string; readable: boolean } }>(read);
    expect(creds.ascApiKey).toMatchObject({ keyId: "KEY1234567", readable: true });
    const stored = await owner.query("SELECT sealed FROM app_store_credentials");
    for (const r of stored.rows as { sealed: string }[]) {
      expect(r.sealed).toMatch(/^v1\./);
      expect(r.sealed).not.toContain("BEGIN");
    }
    // Credentials are out of reach of an editor, and out of the audit log.
    expect(
      (await s.request(`/v1/app-identity/credentials?event=${eventId}`, { cookie: editor })).status,
    ).toBe(403);
    const audit = JSON.stringify((await owner.query("SELECT summary FROM audit_log")).rows);
    for (const secret of [STORE_PASSWORD, KEY_PASSWORD, RSA_LINE, P8.split("\n")[1]!]) {
      expect(audit).not.toContain(secret);
    }
  });
});

describe("the iOS bundle id", () => {
  it("is registered at Apple with the stored key, once, and Apple's refusal is passed on", async () => {
    const register = () =>
      req(`/v1/app-identity/apple-bundle-id?event=${eventId}`, { method: "POST" });
    const bundleId = (
      await ok<{ iosBundleId: string }>(await req(`/v1/app-identity?event=${eventId}`))
    ).iosBundleId;
    // Apple knows another id that starts the same: not this one.
    let known = [`${bundleId}.widget`];
    let capabilities: string[] = [];
    apple.answer = (method, url) => {
      if (url.includes("/bundleIdCapabilities")) {
        return method === "POST"
          ? Response.json({ data: {} }, { status: 201 })
          : Response.json({
              data: capabilities.map((capabilityType) => ({ attributes: { capabilityType } })),
            });
      }
      return method === "POST"
        ? Response.json({ data: { id: "B1" } }, { status: 201 })
        : Response.json({
            data: known.map((identifier, i) => ({ id: `B${i + 1}`, attributes: { identifier } })),
          });
    };
    const enabled = () =>
      apple.calls
        .filter((c) => c.method === "POST" && c.url.endsWith("/v1/bundleIdCapabilities"))
        .map((c) => JSON.parse(String(c.body)).data);
    expect(await ok(await register())).toEqual({ identifier: bundleId, created: true });
    const post = apple.calls.find((c) => c.method === "POST")!;
    expect(JSON.parse(String(post.body)).data.attributes).toMatchObject({
      identifier: bundleId,
      platform: "IOS",
    });
    // What the app is signed for: push and the associated domains of its links.
    expect(enabled().map((d) => d.attributes.capabilityType)).toEqual([
      "PUSH_NOTIFICATIONS",
      "ASSOCIATED_DOMAINS",
    ]);
    expect(enabled()[0].relationships.bundleId.data).toEqual({ type: "bundleIds", id: "B1" });
    // An identifier Apple has, made by hand with push alone, gets the capability it lacks.
    known = [bundleId];
    capabilities = ["PUSH_NOTIFICATIONS"];
    apple.calls.length = 0;
    expect(await ok(await register())).toEqual({ identifier: bundleId, created: false });
    expect(enabled().map((d) => d.attributes.capabilityType)).toEqual(["ASSOCIATED_DOMAINS"]);
    capabilities = ["PUSH_NOTIFICATIONS", "ASSOCIATED_DOMAINS"];
    apple.calls.length = 0;
    expect(await ok(await register())).toEqual({ identifier: bundleId, created: false });
    expect(apple.calls.map((c) => c.method)).toEqual(["GET", "GET"]);
    apple.answer = () =>
      Response.json({ errors: [{ detail: "This key was revoked." }] }, { status: 401 });
    const refused = await register();
    expect(refused.status).toBe(502);
    expect(await refused.text()).toContain("This key was revoked.");
    // An editor holds no credentials, so calls nothing with them.
    expect(
      (
        await s.request(`/v1/app-identity/apple-bundle-id?event=${eventId}`, {
          method: "POST",
          cookie: editor,
          headers: ADMIN,
        })
      ).status,
    ).toBe(403);
    apple.answer = appleKnows;
  });
});

describe("builds", () => {
  let agentToken: string;

  it("are drafted with builds:write and started only by a person with builds:start", async () => {
    const d = await draft({ platform: "ios", releaseNotes: { en: "First" } });
    expect(d.state).toBe("draft");
    expect((await start(d.id, editor)).status).toBe(403);
    // The feeds serve the seed (and its map) once older transactions on the cluster have ended.
    await feedSettled(s.pool);
    const started = await ok<Build>(await start(d.id));
    expect(started).toMatchObject({ state: "requested", version: "1.0.0", buildNumber: 1 });
    // A started build asks for a runner at once. The sweep asks again for one that has waited
    // long enough (here: at all) and not too long.
    expect(woken).toEqual(["ios"]);
    const waiting = async (min: number, max: number) =>
      (await s.pool.query("SELECT platform FROM odeon_builds_waiting($1, $2)", [min, max])).rows;
    expect(await waiting(0, 7200)).toEqual([{ platform: "ios" }]);
    expect(await waiting(300, 7200)).toEqual([]);
    expect(await waiting(0, 0)).toEqual([]);
    const m = await ok<{ sha256: string; manifest: Record<string, unknown> }>(
      await req(`/v1/builds/${d.id}/manifest`),
    );
    const manifest = buildManifestSchema.parse(m.manifest);
    expect(contentName(m.manifest)).toBe(m.sha256);
    expect(started.manifestSha256).toBe(m.sha256);
    expect(manifest.identity.appId).toBe("org.example.fest");
    expect(manifest.identity.splashColor).toBe("#146eb4");
    expect(manifest.linkHosts).toEqual(["localhost"]);
    expect(manifest.linkPath).toBe(`/app/${eventId}`);
    expect(manifest.content.locales.length).toBeGreaterThan(0);
    // The openodeon release it is frozen from and its exact source (LICENSE-APP-STORE): the
    // repository at the release's tag, or at the checkout's commit while unreleased.
    expect(manifest.source.url).toMatch(
      /^https:\/\/github\.com\/openodeon\/openodeon(\/tree\/(v[0-9.]+|[0-9a-f]{40}))?$/,
    );
    // The bundle holds what the shared script writes: every bundled feed in every locale, and
    // the maps' app styles.
    const paths = manifest.content.files
      .map((f) => f.path)
      .filter((p) => !p.startsWith("map-styles/"))
      .sort();
    expect(manifest.content.files.some((f) => f.path.startsWith("map-styles/"))).toBe(true);
    const want = [
      "manifest.json",
      ...manifest.content.locales.flatMap((l) => [
        `${l}/snapshot.json`,
        ...BUNDLED_FEEDS.map((f) => `${l}/${f}.json`),
      ]),
    ].sort();
    expect(paths).toEqual(want);
    expect(manifest.credentials.map((c) => c.kind)).toEqual(["asc_api_key"]);
    expect(JSON.stringify(manifest)).not.toContain(P8.split("\n")[1]!);
    // A started build is frozen.
    expect(
      (await req(`/v1/builds/${d.id}`, { method: "PATCH", json: { releaseNotes: {} } })).status,
    ).toBe(409);
    // Nobody chooses where a build goes, or its store version.
    for (const chosen of [{ target: "store" }, { version: "2.0.0" }]) {
      expect(
        (
          await req(`/v1/builds?event=${eventId}`, {
            method: "POST",
            json: { platform: "ios", ...chosen },
          })
        ).status,
      ).toBe(400);
    }
  });

  it("go through the agent protocol, with credentials only for the job", async () => {
    agentToken = await agent("mac-1");
    expect(
      (await asAgent("odeon_ba_wrong", "/v1/build-agent/claim", { method: "POST" })).status,
    ).toBe(401);
    const c = (await claim(agentToken))!;
    expect(c.platform).toBe("ios");
    const manifest = buildManifestSchema.parse(c.manifest);
    for (const f of [...manifest.content.files, ...manifest.assets]) {
      const res = await job(agentToken, c, `/files/${f.sha256}`);
      expect(res.status).toBe(200);
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(f.sha256);
    }
    expect((await job(agentToken, c, `/files/${"0".repeat(64)}`)).status).toBe(404);
    // Without the job token, nothing.
    expect(
      (await asAgent(agentToken, `/v1/build-agent/jobs/${c.buildId}/credentials`)).status,
    ).toBe(400);
    const creds = await ok<{ credentials: { kind: string; values: Record<string, string> }[] }>(
      await job(agentToken, c, "/credentials"),
    );
    expect(creds.credentials[0]).toMatchObject({ kind: "asc_api_key", values: { p8: P8 } });
    // The event has no distribution certificate yet: the build makes one and stores it, checked
    // against its key, and the builds that follow are given it.
    expect(creds.credentials.map((x) => x.kind)).toEqual(["asc_api_key"]);
    const made = distCert();
    const storeCert = (body: unknown) =>
      job(agentToken, c, "/credentials/apple_dist_cert", { method: "PUT", json: body });
    const mismatch = await storeCert({ ...made, privateKey: distCert().privateKey });
    expect(mismatch.status).toBe(422);
    expect(await json(mismatch)).toEqual({
      error: { code: "invalid_credential", field: "privateKey" },
    });
    await ok(await storeCert(made));
    const again = await ok<typeof creds>(await job(agentToken, c, "/credentials"));
    expect(again.credentials.find((x) => x.kind === "apple_dist_cert")?.values).toMatchObject({
      source: "agent",
      privateKey: made.privateKey,
      certificate: made.certificate,
    });
    const shown = await req(`/v1/app-identity/credentials?event=${eventId}`);
    const shownText = await shown.clone().text();
    expect(shownText).not.toContain(made.privateKey.split("\n")[2]);
    expect((await json<{ appleDistCert: unknown }>(shown)).appleDistCert).toMatchObject({
      source: "agent",
      name: "Apple Distribution: Fest (TEAM123456)",
      serial: expect.stringMatching(/^[0-9A-F]+$/),
      expiresAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]+Z$/),
      fileSha256: null,
      readable: true,
    });
    // A person may store their own instead, as a .p12: only what recognizes the file is shown.
    const p12 = Buffer.concat([Buffer.from([0x30, 0x82]), randomBytes(64)]);
    const own = await ok<{ appleDistCert: Record<string, unknown> }>(
      await req(`/v1/app-identity/credentials/apple_dist_cert?event=${eventId}`, {
        method: "PUT",
        json: { p12: p12.toString("base64"), password: "p12-pass-0123456789" },
      }),
    );
    expect(own.appleDistCert).toMatchObject({
      source: "upload",
      serial: null,
      fileSha256: createHash("sha256").update(p12).digest("hex"),
    });
    expect(
      (
        await req(`/v1/app-identity/credentials/apple_dist_cert?event=${eventId}`, {
          method: "PUT",
          json: {
            p12: Buffer.from("not a p12 file, just some text here").toString("base64"),
            password: "",
          },
        })
      ).status,
    ).toBe(422);
    await ok(await storeCert(made));
    await ok(await job(agentToken, c, "/status", { method: "POST", json: { state: "building" } }));
    await ok(
      await job(agentToken, c, "/logs", {
        method: "POST",
        json: { from: 0, lines: ["hello", `leaked ${P8.split("\n")[1]} here`] },
      }),
    );
    // A retried call stores nothing twice.
    await ok(
      await job(agentToken, c, "/logs", { method: "POST", json: { from: 0, lines: ["x"] } }),
    );
    const logs = await ok<{ items: { seq: number; line: string }[] }>(
      await req(`/v1/builds/${c.buildId}/logs`),
    );
    expect(logs.items.map((l) => l.line)).toEqual(["hello", "leaked *** here"]);
    // The largest batch an agent sends: 500 lines of 8000 characters, each escaped in JSON.
    const longest = "\u001b".repeat(8000);
    expect(
      await ok<{ next: number }>(
        await job(agentToken, c, "/logs", {
          method: "POST",
          json: { from: 2, lines: Array.from({ length: 500 }, () => longest) },
        }),
      ),
    ).toMatchObject({ next: 502 });
    await ok(
      await job(agentToken, c, "/artifacts", {
        method: "POST",
        json: { artifacts: [{ name: "app.ipa", kind: "ipa", sha256: "a".repeat(64), size: 10 }] },
      }),
    );
    expect(
      (await job(agentToken, c, "/status", { method: "POST", json: { state: "built" } })).status,
    ).toBe(200);
    // The job token ends with the job.
    expect((await job(agentToken, c, "/heartbeat", { method: "POST" })).status).toBe(409);
    const b = await ok<Build>(await req(`/v1/builds/${c.buildId}`));
    expect(b).toMatchObject({ state: "built", agent: { name: "mac-1" } });
    expect(b.artifacts[0]).toMatchObject({ name: "app.ipa", kind: "ipa" });
    // Once uploaded, the identity says which hosts that build claims.
    await owner.query("UPDATE builds SET state = 'uploaded' WHERE id = $1", [c.buildId]);
    const identity = await ok<{ appLink: { claimed: unknown } }>(
      await req(`/v1/app-identity?event=${eventId}`),
    );
    expect(identity.appLink.claimed).toEqual({ ios: ["localhost"], android: null });
    await owner.query("UPDATE builds SET state = 'built' WHERE id = $1", [c.buildId]);
  });

  it("give a dry run no credentials, and number builds after the last real one", async () => {
    const d = await draft({ platform: "android", dryRun: true });
    await ok(await start(d.id));
    const c = (await claim(agentToken))!;
    expect(c.buildId).toBe(d.id);
    expect((await job(agentToken, c, "/credentials")).status).toBe(409);
    await ok(await job(agentToken, c, "/status", { method: "POST", json: { state: "building" } }));
    expect(
      (await job(agentToken, c, "/status", { method: "POST", json: { state: "uploaded" } })).status,
    ).toBe(409);
    await ok(await job(agentToken, c, "/status", { method: "POST", json: { state: "built" } }));
    const taken = await draft({ platform: "ios", buildNumber: 1 });
    // Build 1 of iOS was built, not uploaded: the number is free again.
    await ok(await start(taken.id));
  });

  it("go back to the queue when a lease runs out, and stop when cancelled", async () => {
    const c1 = (await claim(agentToken))!;
    await owner.query("UPDATE builds SET lease_until = now() - interval '1 second' WHERE id = $1", [
      c1.buildId,
    ]);
    const other = await agent("mac-2", ["ios"]);
    const c2 = (await claim(other))!;
    expect(c2).toMatchObject({ buildId: c1.buildId, attempt: 2 });
    expect((await job(agentToken, c1, "/heartbeat", { method: "POST" })).status).toBe(409);
    await ok(await req(`/v1/builds/${c2.buildId}/cancel`, { method: "POST" }));
    const stopped = await job(other, c2, "/heartbeat", { method: "POST" });
    expect(await json(stopped)).toEqual({ error: { code: "build_cancelled" } });
  });

  it("are built by several machines on one token at once", async () => {
    const a = await draft({ platform: "ios", dryRun: true });
    const b = await draft({ platform: "ios", dryRun: true });
    await ok(await start(a.id));
    await ok(await start(b.id));
    const c1 = (await claim(agentToken))!;
    const c2 = (await claim(agentToken))!;
    expect([c1.buildId, c2.buildId].sort()).toEqual([a.id, b.id].sort());
    // Each holds its own: the second claim took nothing from the first.
    for (const c of [c1, c2]) {
      await ok(
        await job(agentToken, c, "/status", { method: "POST", json: { state: "building" } }),
      );
      await ok(await job(agentToken, c, "/status", { method: "POST", json: { state: "built" } }));
    }
    expect(await ok<Build>(await req(`/v1/builds/${a.id}`))).toMatchObject({ state: "built" });
    expect(await ok<Build>(await req(`/v1/builds/${b.id}`))).toMatchObject({ state: "built" });
  });

  it("sign with the certificate another event on the same Apple team has", async () => {
    const other = await ok<{ id: string }>(
      await req("/v1/events", {
        method: "POST",
        json: {
          name: { en: "Second" },
          slug: "second-fest",
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        },
      }),
      201,
    );
    const certOf = async (event: string) =>
      (
        await ok<{ appleDistCert: { serial: string | null; source: string } | null }>(
          await req(`/v1/app-identity/credentials?event=${event}`),
        )
      ).appleDistCert;
    const first = await certOf(eventId);
    expect(first?.source).toBe("agent");
    const rows = async () =>
      (
        await owner.query(
          "SELECT event_id FROM app_store_credentials WHERE kind = 'apple_dist_cert'",
        )
      ).rows.map((r: { event_id: string }) => r.event_id);
    expect(await rows()).toEqual([eventId]);
    // The same team: the event takes the certificate. Another team, or none: it does not.
    const { createDb, withOrg } = await import("@openodeon/db");
    const { adoptTeamDistCert, createSecretBox } = await import("@openodeon/core");
    const box = createSecretBox(s.secrets);
    const adopt = () =>
      withOrg(createDb(s.pool), orgId, (tx) => adoptTeamDistCert(tx, box, orgId, other.id));
    expect(await adopt()).toBeNull();
    const team = (
      await owner.query("SELECT apple_team_id FROM app_identities WHERE event_id = $1", [eventId])
    ).rows[0].apple_team_id as string;
    await ok(
      await req(`/v1/app-identity?event=${other.id}`, {
        method: "PATCH",
        json: { iosBundleId: "org.example.second", appleTeamId: team },
      }),
    );
    expect(await adopt()).toBe(eventId);
    expect(await certOf(other.id)).toEqual({ ...first, updatedAt: expect.any(String) });
    // It has one now: nothing more to take.
    expect(await adopt()).toBeNull();
  });

  it("are queued again when the machine failed, and never when the build did", async () => {
    const fail = async (c: Claim, error: string) =>
      ok<{ state: string }>(
        await job(agentToken, c, "/status", { method: "POST", json: { state: "failed", error } }),
      );
    // The build's own failure ends it.
    const own = await draft({ platform: "ios", dryRun: true });
    await ok(await start(own.id));
    expect((await fail((await claim(agentToken))!, "lane_build_failed")).state).toBe("failed");
    expect(await claim(agentToken)).toBeNull();

    // The machine's queues it again, with a machine started for it, three attempts in all. Each
    // attempt's log goes on after the one before.
    const d = await draft({ platform: "ios", dryRun: true });
    await ok(await start(d.id));
    woken.length = 0;
    const first = (await claim(agentToken))!;
    expect(first).toMatchObject({ buildId: d.id, attempt: 1, logFrom: 0 });
    await ok(
      await job(agentToken, first, "/logs", {
        method: "POST",
        json: { from: 0, lines: ["a", "b"] },
      }),
    );
    expect((await fail(first, "agent_error")).state).toBe("requested");
    expect(woken).toEqual(["ios"]);
    expect(await ok<Build>(await req(`/v1/builds/${d.id}`))).toMatchObject({
      state: "requested",
      error: null,
    });
    // The first machine's job token is over.
    expect((await job(agentToken, first, "/heartbeat", { method: "POST" })).status).toBe(409);
    const second = (await claim(agentToken))!;
    expect(second).toMatchObject({ buildId: d.id, attempt: 2, logFrom: 2 });
    expect((await fail(second, "http_error")).state).toBe("requested");
    const third = (await claim(agentToken))!;
    expect(third.attempt).toBe(3);
    expect((await fail(third, "agent_error")).state).toBe("failed");
    expect(await ok<Build>(await req(`/v1/builds/${d.id}`))).toMatchObject({
      state: "failed",
      error: "agent_error",
      attempts: 3,
    });
  });

  it("are rolled out to a ring, and a stopped rollout is not claimed", async () => {
    await ok(
      await req(`/v1/instance/app-identity/ring?event=${eventId}`, {
        method: "PUT",
        json: { ring: "canary" },
      }),
    );
    type Rolled = {
      rollout: { id: string; builds: number };
      started: unknown[];
      skipped: { platform: string; error: string }[];
    };
    const roll = async () =>
      ok<Rolled>(
        await req("/v1/instance/build-rollouts", {
          method: "POST",
          json: { ring: "canary", shellVersion: "0.2.0", platforms: ["ios", "android"] },
        }),
        201,
      );
    // No store has the app yet: a rollout leaves an app that is still being set up alone.
    const early = await roll();
    expect(early.rollout.builds).toBe(0);
    expect(early.skipped.map((x) => [x.platform, x.error])).toEqual([
      ["ios", "not_in_store"],
      ["android", "not_in_store"],
    ]);
    // Once a store has the iOS app, the rollout builds it, and still not the Android one.
    const {
      rows: [was],
    } = await owner.query(
      "SELECT id, state FROM builds WHERE platform = 'ios' AND NOT dry_run AND state IN ('failed', 'cancelled') LIMIT 1",
    );
    await owner.query("UPDATE builds SET state = 'uploaded' WHERE id = $1", [was.id]);
    const r = await roll();
    await owner.query("UPDATE builds SET state = $2 WHERE id = $1", [was.id, was.state]);
    expect(r.rollout.builds).toBe(1);
    expect(r.skipped.map((x) => [x.platform, x.error])).toEqual([["android", "not_in_store"]]);
    // The operator's list of the install's apps names it with its ring.
    const apps = await ok<{ items: { eventId: string; ring: string; platforms: string[] }[] }>(
      await req("/v1/instance/apps"),
    );
    expect(apps.items.find((a) => a.eventId === eventId)).toMatchObject({
      ring: "canary",
      platforms: ["ios", "android"],
    });
    // A rollout goes to testers like any build: it names no target.
    expect(
      (
        await req("/v1/instance/build-rollouts", {
          method: "POST",
          json: { ring: "canary", shellVersion: "0.2.0", platforms: ["ios"], target: "store" },
        })
      ).status,
    ).toBe(400);
    await ok(await req(`/v1/instance/build-rollouts/${r.rollout.id}/stop`, { method: "POST" }));
    expect(await claim(agentToken)).toBeNull();
    const list = await ok<{ items: Build[] }>(
      await req(`/v1/builds?event=${eventId}&state=cancelled`),
    );
    expect(list.items.filter((b) => b.rolloutId === r.rollout.id)).toHaveLength(1);
    // An editor is not an instance admin.
    expect((await s.request("/v1/instance/build-rollouts", { cookie: editor })).status).toBe(403);
  });

  it("leave every transition in the audit log", async () => {
    const actions = (
      await owner.query("SELECT DISTINCT action FROM audit_log WHERE action LIKE 'build.%'")
    ).rows.map((r: { action: string }) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "build.create",
        "build.start",
        "build.claim",
        "build.credentials",
        "build.building",
        "build.built",
        "build.artifacts",
        "build.cancel",
        "build.failed",
      ]),
    );
  });

  it("keep the store file of a file build for download, without a Play account", async () => {
    expect(
      (
        await req(`/v1/app-identity/credentials/play_service_account?event=${eventId}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    // Without the Play account an Android build is a file, which is only signed.
    const d = await draft({ platform: "android" });
    expect(d.target).toBe("file");
    const started = await ok<Build>(await start(d.id));
    expect(started.target).toBe("file");
    const c = (await claim(agentToken))!;
    expect(c.buildId).toBe(d.id);
    const creds = await ok<{ credentials: { kind: string }[] }>(
      await job(agentToken, c, "/credentials"),
    );
    expect(creds.credentials.map((x) => x.kind)).toEqual(["android_upload_key"]);
    await ok(await job(agentToken, c, "/status", { method: "POST", json: { state: "building" } }));
    const aab = Buffer.from("a signed bundle");
    const sha256 = createHash("sha256").update(aab).digest("hex");
    const put = (name: string, body: Buffer) =>
      job(agentToken, c, `/artifacts/${name}/file`, { method: "PUT", body: new Uint8Array(body) });
    // Nothing reported under that name yet.
    expect((await put("app.aab", aab)).status).toBe(404);
    await ok(
      await job(agentToken, c, "/artifacts", {
        method: "POST",
        json: {
          artifacts: [
            { name: "app.aab", kind: "aab", sha256, size: aab.length },
            { name: "mapping.txt", kind: "mapping", sha256, size: aab.length },
          ],
        },
      }),
    );
    expect((await put("app.aab", Buffer.from("other bytes"))).status).toBe(422);
    // Only the file a store takes is kept.
    expect((await put("mapping.txt", aab)).status).toBe(409);
    await ok(await put("app.aab", aab));
    await ok(await job(agentToken, c, "/status", { method: "POST", json: { state: "built" } }));
    const b = await ok<Build>(await req(`/v1/builds/${d.id}`));
    expect(b.artifacts.map((a) => [a.name, a.stored])).toEqual([
      ["app.aab", true],
      ["mapping.txt", false],
    ]);
    const file = await req(`/v1/builds/${d.id}/artifacts/app.aab/file`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="app.aab"');
    expect(Buffer.from(await file.arrayBuffer())).toEqual(aab);
    expect((await req(`/v1/builds/${d.id}/artifacts/mapping.txt/file`)).status).toBe(404);
    // A person uploads the file to Play: its number is taken.
    const again = await start(
      (await draft({ platform: "android", buildNumber: started.buildNumber })).id,
    );
    expect(again.status).toBe(409);
    expect(await again.text()).toContain("build_number_taken");
    // The next file build of the platform replaces the file kept.
    const d2 = await draft({ platform: "android" });
    await ok(await start(d2.id));
    const c2 = (await claim(agentToken))!;
    await ok(await job(agentToken, c2, "/status", { method: "POST", json: { state: "building" } }));
    await ok(
      await job(agentToken, c2, "/artifacts", {
        method: "POST",
        json: { artifacts: [{ name: "app.aab", kind: "aab", sha256, size: aab.length }] },
      }),
    );
    await ok(
      await job(agentToken, c2, "/artifacts/app.aab/file", {
        method: "PUT",
        body: new Uint8Array(aab),
      }),
    );
    // The event has an upload keystore, so a build that made one keeps the event's.
    const made = {
      keystore: randomBytes(64).toString("base64"),
      storePassword: "made-store-password",
      keyAlias: "upload",
      keyPassword: "made-store-password",
    };
    const storeKey = () =>
      job(agentToken, c2, "/credentials/android_upload_key", { method: "PUT", json: made });
    expect((await storeKey()).status).toBe(409);
    // Without one, the build's is stored, and is the one the builds after it are given.
    expect(
      (
        await req(`/v1/app-identity/credentials/android_upload_key?event=${eventId}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    const lacks = await ok<{ missing: { android: string[] } }>(
      await req(`/v1/app-identity?event=${eventId}`),
    );
    expect(lacks.missing.android).toEqual(["credentials.play_service_account"]);
    await ok(await storeKey());
    const kept = await ok<{ androidUploadKey: { source: string; keyAlias: string } }>(
      await req(`/v1/app-identity/credentials?event=${eventId}`),
    );
    expect(kept.androidUploadKey).toMatchObject({ source: "agent", keyAlias: "upload" });
    const given = await ok<{ credentials: { kind: string; values: Record<string, string> }[] }>(
      await job(agentToken, c2, "/credentials"),
    );
    expect(given.credentials[0]).toMatchObject({
      kind: "android_upload_key",
      values: { keystore: made.keystore, storePassword: made.storePassword },
    });
    await ok(await job(agentToken, c2, "/status", { method: "POST", json: { state: "built" } }));
    expect((await req(`/v1/builds/${d.id}/artifacts/app.aab/file`)).status).toBe(404);
    expect((await req(`/v1/builds/${d2.id}/artifacts/app.aab/file`)).status).toBe(200);
  });

  it("send a build the store has for review as a promotion, which compiles nothing", async () => {
    const promote = (id: string, as = cookie) =>
      s.request(`/v1/builds/${id}/promote`, { method: "POST", cookie: as, headers: ADMIN });
    const refused = async (id: string, code: string) => {
      const res = await promote(id);
      expect(res.status, id).toBe(409);
      expect((await json<{ error: { code: string } }>(res)).error.code).toBe(code);
    };
    const one = async (where: string) =>
      (await owner.query(`SELECT id FROM builds WHERE ${where} LIMIT 1`)).rows[0].id as string;
    // Only a build the store has: not a draft, a dry run or one that failed.
    await refused((await draft({ platform: "ios" })).id, "build_not_promotable");
    await refused(await one("dry_run AND state = 'built'"), "build_not_promotable");
    await refused(await one("state = 'failed'"), "build_not_promotable");

    // An iOS build in TestFlight.
    const d = await draft({ platform: "ios", releaseNotes: { en: "Second" } });
    const source = await ok<Build>(await start(d.id));
    const built = (await claim(agentToken))!;
    expect(built.buildId).toBe(d.id);
    const state = (c: Claim, to: string) =>
      job(agentToken, c, "/status", { method: "POST", json: { state: to } });
    await ok(await state(built, "building"));
    // Built, not uploaded: the store does not have it yet.
    await refused(d.id, "build_not_promotable");
    await ok(await state(built, "uploaded"));
    expect((await promote(d.id, editor)).status).toBe(403);
    woken.length = 0;
    const p = await ok<Build>(await promote(d.id));
    expect(p).toMatchObject({
      state: "requested",
      promotes: d.id,
      platform: "ios",
      target: "store",
      dryRun: false,
      version: source.version,
      buildNumber: source.buildNumber,
      releaseNotes: { en: "Second" },
    });
    expect(p.id).not.toBe(d.id);
    expect(woken).toEqual(["ios"]);
    expect((await ok<Build>(await req(`/v1/builds/${d.id}`))).promotes).toBeNull();
    await refused(d.id, "build_already_promoted");
    // A promotion is not promoted in turn.
    await refused(p.id, "build_not_promotable");

    // The agent is given what talks to the store and no signing key, though the event has one.
    const c = (await claim(agentToken))!;
    expect(c.buildId).toBe(p.id);
    const manifest = buildManifestSchema.parse(c.manifest);
    expect(contentName(c.manifest)).toBe(c.manifestSha256);
    expect(manifest).toMatchObject({
      buildId: p.id,
      promotes: d.id,
      target: "store",
      buildNumber: source.buildNumber,
    });
    expect(manifest.credentials.map((x) => x.kind)).toEqual(["asc_api_key"]);
    const creds = await ok<{ credentials: { kind: string }[] }>(
      await job(agentToken, c, "/credentials"),
    );
    expect(creds.credentials.map((x) => x.kind)).toEqual(["asc_api_key"]);
    expect(
      (
        await job(agentToken, c, "/credentials/apple_dist_cert", {
          method: "PUT",
          json: distCert(),
        })
      ).status,
    ).toBe(409);
    await ok(await state(c, "building"));
    await ok(await state(c, "uploaded"));
    expect(await ok<Build>(await req(`/v1/builds/${p.id}`))).toMatchObject({
      state: "uploaded",
      reviewStatus: "processing",
    });
    await refused(d.id, "build_already_promoted");
    // The number it carries is its source's: the next build takes the one after.
    const next = await ok<Build>(await start((await draft({ platform: "ios" })).id));
    expect(next.buildNumber).toBe(source.buildNumber! + 1);
    // The version it carries was sent for review: the next build takes the next one, which the
    // identity names from then on.
    const [major, minor, patch] = source.version!.split(".").map(Number);
    expect(next.version).toBe(`${major}.${minor}.${patch! + 1}`);
    expect(
      (await ok<{ version: string }>(await req(`/v1/app-identity?event=${eventId}`))).version,
    ).toBe(next.version);
    await ok(await req(`/v1/builds/${next.id}/cancel`, { method: "POST" }));

    // A promotion that was cancelled may be made again.
    await owner.query("UPDATE builds SET state = 'cancelled' WHERE id = $1", [p.id]);
    const again = await ok<Build>(await promote(d.id));
    await ok(await req(`/v1/builds/${again.id}/cancel`, { method: "POST" }));

    // An Android file build that ended built is on the testing track by a person's hand. Sending
    // it for review needs the Play account, which this event no longer has.
    const file = await promote(
      await one("platform = 'android' AND target = 'file' AND state = 'built' AND NOT dry_run"),
    );
    expect(file.status).toBe(409);
    expect(await json(file)).toEqual({
      error: { code: "build_incomplete", missing: ["credentials.play_service_account"] },
    });
    const actions = (
      await owner.query("SELECT summary FROM audit_log WHERE action = 'build.promote'")
    ).rows.map((r: { summary: Record<string, unknown> }) => r.summary.promotes);
    expect(actions).toEqual([d.id, d.id]);
  });

  it("are refused at the start when the store does not take the credential or lacks the app", async () => {
    const refusal = async (res: Response) => {
      expect(res.status, await res.clone().text()).toBe(409);
      return (await json<{ error: Record<string, unknown> }>(res)).error;
    };
    const ios = await draft({ platform: "ios" });
    // Apple does not take the key.
    apple.answer = () => Response.json({ errors: [] }, { status: 401 });
    expect(await refusal(await start(ios.id))).toEqual({
      code: "store_refused",
      store: "apple",
      reason: "key",
    });
    apple.answer = () => Response.json({ errors: [] }, { status: 403 });
    expect(await refusal(await start(ios.id))).toMatchObject({ store: "apple", reason: "access" });
    // Apple has an identifier that only starts the same, then no app with the bundle id.
    apple.answer = (_m, url) =>
      Response.json({
        data: [
          {
            attributes: {
              identifier: `${new URL(url).searchParams.get("filter[identifier]")}.widget`,
            },
          },
        ],
      });
    expect(await refusal(await start(ios.id))).toMatchObject({ reason: "bundle_id" });
    apple.answer = (m, url) =>
      url.includes("/apps?") ? Response.json({ data: [] }) : appleKnows(m, url);
    expect(await refusal(await start(ios.id))).toMatchObject({ store: "apple", reason: "app" });
    // Refused, it is still a draft, and no machine was asked for.
    expect((await ok<Build>(await req(`/v1/builds/${ios.id}`))).state).toBe("draft");
    // An Apple that is down says nothing about the organizer: the build starts.
    apple.answer = () => new Response("down", { status: 503 });
    await ok(
      await req(`/v1/builds/${(await ok<Build>(await start(ios.id))).id}/cancel`, {
        method: "POST",
      }),
    );
    apple.answer = appleKnows;

    // Play: the service account's key, its invitation to the app, and the app itself.
    await ok(
      await req(`/v1/app-identity/credentials/play_service_account?event=${eventId}`, {
        method: "PUT",
        json: {
          serviceAccount: {
            type: "service_account",
            project_id: "fest-play-123",
            client_email: "builds@fest-play-123.iam.gserviceaccount.com",
            private_key: RSA,
          },
        },
      }),
    );
    const android = await draft({ platform: "android" });
    play.token = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    expect(await refusal(await start(android.id))).toEqual({
      code: "store_refused",
      store: "play",
      reason: "key",
    });
    play.token = () => Response.json({ access_token: "play-token" });
    play.edit = () => Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 });
    expect(await refusal(await start(android.id))).toMatchObject({
      store: "play",
      reason: "access",
    });
    // Play has no such app yet: it waits for its first file from a person, so the build is one.
    play.edit = () => Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 });
    const fell = await ok<Build>(await start(android.id));
    expect(fell.target).toBe("file");
    await ok(await req(`/v1/builds/${fell.id}/cancel`, { method: "POST" }));
    // Sending a build the store has for review asks the same.
    const promoted = await s.request(
      `/v1/builds/${(await owner.query("SELECT id FROM builds WHERE platform = 'android' AND target = 'file' AND state = 'built' AND NOT dry_run LIMIT 1")).rows[0].id}/promote`,
      { method: "POST", cookie, headers: ADMIN },
    );
    expect(await refusal(promoted)).toMatchObject({ store: "play", reason: "app" });
    // The edit that was opened to ask is dropped.
    // Play has the app: the build goes to its internal testing track.
    play.edit = () => Response.json({ id: "E1" });
    play.calls.length = 0;
    const uploads = await ok<Build>(await start((await draft({ platform: "android" })).id));
    expect(uploads.target).toBe("internal");
    await ok(await req(`/v1/builds/${uploads.id}/cancel`, { method: "POST" }));
    expect(play.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /token",
      "POST /androidpublisher/v3/applications/org.example.fest/edits",
      "DELETE /androidpublisher/v3/applications/org.example.fest/edits/E1",
    ]);
  });
});
