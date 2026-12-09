// The Compose file's `caddy` profile: Caddy in front of the server and the site, with
// certificates from Caddy's own CA (ODEON_TLS_ISSUER=internal), on its own project name and ports,
// with server and site images built from this checkout. Installed with `odeon init` from
// .env.example, which turns the profile on. Needs Docker.
// Run with: pnpm --filter @openodeon/cli test:compose -- caddy
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { request as plainRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const dir = mkdtempSync(join(tmpdir(), "caddy-compose-"));
const project = `caddy-compose-${randomBytes(3).toString("hex")}`;
const images = { server: `${project}/server:test`, site: `${project}/site:test` };
const port = 30000 + Math.floor(Math.random() * 5000) * 5;
const ports = { http: port, https: port + 1, server: port + 2, site: port + 3, pg: port + 4 };
const API = "api.odeon.test";
const BASE_DOMAIN = "sites.odeon.test";
const FEST = `fest.${BASE_DOMAIN}`;
const OTHER = `other.${BASE_DOMAIN}`;
const CUSTOM = "www.fest.example";
/** Where the server is reached for set-up: its loopback port, as the API host would be. */
const direct = `http://127.0.0.1:${ports.server}`;
const base = `https://${API}:${ports.https}`;
/** A network outside Compose's, in a range none of the trusted proxies covers. */
const outside = {
  name: `${project}-outside`,
  subnet: `198.19.${Math.floor(Math.random() * 250) + 1}`,
};

const sh = (cmd: string, args: string[], cwd = dir) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
const compose = (...args: string[]) =>
  sh("docker", ["compose", "--project-directory", dir, ...args]);

function odeon(...args: string[]) {
  const r = spawnSync("node", [cli, ...args, "--dir", dir, "--json"], { encoding: "utf8" });
  return {
    code: r.status,
    json: JSON.parse(r.stdout || "{}") as Record<string, any>,
    err: r.stderr,
  };
}

let ca = "";
interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** A request to Caddy's HTTPS port as a visitor of `host` makes it: SNI and Host are `host`. */
function visit(
  host: string,
  path: string,
  o: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: ports.https,
        servername: host,
        path,
        method: o.method ?? "GET",
        headers: { host, ...o.headers },
        ca,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.on("error", reject);
    req.end(o.body);
  });
}

/** Set-up calls straight to the server, as the owner. */
let cookie = "";
async function api<T = Record<string, any>>(method: string, path: string, json?: unknown) {
  const res = await fetch(direct + path, {
    method,
    headers: {
      origin: base,
      cookie,
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const text = await res.text();
  if (res.status >= 400) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return (text ? JSON.parse(text) : {}) as T;
}

/** An event with a published site whose home page holds `blocks`. */
async function event(slug: string, title: string, blocks: unknown[] = []) {
  const ev = await api("POST", "/v1/events", {
    name: { en: title },
    slug,
    perpetual: false,
    locales: { defaultLocale: "en", enabledLocales: ["en"] },
  });
  await api("POST", `/v1/editions?event=${ev.id}`, {
    timeZone: "Europe/Paris",
    name: { en: "2027" },
    startsOn: "2027-07-09",
    endsOn: "2027-07-11",
  });
  const page = await api("POST", `/v1/pages?event=${ev.id}`, {
    slug: { en: "home" },
    title: { en: "Home" },
    status: "published",
    blocks,
  });
  await api("PATCH", `/v1/site?event=${ev.id}`, { title: { en: title }, homePageId: page.id });
  await api("POST", `/v1/site/publish?event=${ev.id}`, {});
  return ev.id as string;
}

/** A minimal valid PNG, 1 x 1. */
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082",
  "hex",
);

let formId = "";
let mediaPath = "";
let festId = "";

beforeAll(async () => {
  for (const f of ["docker-compose.yml", ".env.example", "Caddyfile"])
    copyFileSync(join(repo, "deploy", "compose", f), join(dir, f));
  sh("docker", ["build", "-q", "-f", "apps/server/Dockerfile", "-t", images.server, "."], repo);
  sh("docker", ["build", "-q", "-f", "apps/site/Dockerfile", "-t", images.site, "."], repo);

  const env = {
    COMPOSE_PROJECT_NAME: project,
    ODEON_IMAGE: images.server,
    ODEON_SITE_IMAGE: images.site,
    ODEON_HTTP_PORT: ports.server,
    ODEON_SITE_HTTP_PORT: ports.site,
    ODEON_PG_HOST_PORT: ports.pg,
    ODEON_CADDY_HTTP_PORT: ports.http,
    ODEON_CADDY_HTTPS_PORT: ports.https,
    ODEON_BASE_URL: base,
    ODEON_API_HOST: API,
    ODEON_TLS_ISSUER: "internal",
    ODEON_SITE_BASE_DOMAIN: BASE_DOMAIN,
    // Said explicitly: the default, loopback and the private ranges, which covers the Compose
    // network and not the visitors' network below.
    ODEON_TRUSTED_PROXIES: "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7",
  };
  const r = odeon(
    "init",
    "--org-name",
    "Caddy Fest",
    "--org-slug",
    "caddy-fest",
    "--owner-email",
    "owner@example.test",
    "--release-keys",
    join(repo, "deploy", "releases", "release-keys.json"),
    ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
  );
  if (r.code !== 0) throw new Error(`odeon init: ${JSON.stringify(r.json)}\n${r.err}`);
  const until = Date.now() + 120_000;
  while ((compose("ps", "--format", "{{.Health}}", "caddy").trim() || "none") !== "healthy") {
    if (Date.now() > until) throw new Error(`caddy not healthy\n${compose("logs", "caddy")}`);
    await new Promise((res) => setTimeout(res, 500));
  }
  ca = compose("exec", "-T", "caddy", "cat", "/data/caddy/pki/authorities/local/root.crt");

  // The owner signs in with the code the server logs.
  await api("POST", "/api/auth/email-otp/send-verification-otp", {
    email: "owner@example.test",
    type: "sign-in",
  });
  const otp = /"otp":"(\d{6})"/.exec(
    compose("logs", "server")
      .split("\n")
      .findLast((l) => l.includes("auth.otp"))!,
  )![1];
  const signed = await fetch(`${direct}/api/auth/sign-in/email-otp`, {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ email: "owner@example.test", otp }),
  });
  cookie = signed.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  await api("POST", "/api/auth/organization/set-active", { organizationSlug: "caddy-fest" });

  const ev = await event("fest", "Fest by the lake");
  festId = ev;
  formId = (
    await api("POST", `/v1/forms?event=${ev}`, {
      key: "contact",
      name: "Contact",
      fields: [{ key: "name", type: "text", label: { en: "Name" }, required: true }],
      status: "published",
    })
  ).id;
  const home = (await api("GET", `/v1/site?event=${ev}`)).homePageId as string;
  await api("PATCH", `/v1/pages/${home}`, {
    blocks: [{ id: "contact", type: "form@1", props: { formId } }],
  });
  await api("POST", `/v1/site/publish?event=${ev}`, {});
  await event("other", "The other event");
  // An app, for its links on the event's names.
  await api("PATCH", `/v1/app-identity?event=${ev}`, {
    iosBundleId: "org.example.fest",
    appleTeamId: "ABCDE12345",
    urlScheme: "fest",
    displayName: { en: "Fest" },
  });

  // A custom name, verified by the operator, made primary: every other name of the event redirects.
  const added = await api<{ items: { id: string; hostname: string }[] }>(
    "POST",
    `/v1/site-domains?event=${ev}`,
    { hostname: CUSTOM },
  );
  const verified = odeon("site", "domains", "verify", CUSTOM, "--skip-dns");
  if (verified.code !== 0) throw new Error(JSON.stringify(verified.json));
  await api(
    "POST",
    `/v1/site-domains/${added.items.find((d) => d.hostname === CUSTOM)!.id}/primary`,
  );

  const form = new FormData();
  form.set("file", new Blob([PNG], { type: "image/png" }), "dot.png");
  const up = await fetch(`${direct}/v1/media/upload`, {
    method: "POST",
    headers: { origin: base, cookie },
    body: form,
  });
  const media = (await up.json()) as { url: string };
  mediaPath = new URL(media.url).pathname.slice("/v1/media-files".length);

  // The visitors' network: Caddy joins it at a fixed address.
  sh("docker", ["network", "create", "--subnet", `${outside.subnet}.0/24`, outside.name]);
  sh("docker", [
    "network",
    "connect",
    "--ip",
    `${outside.subnet}.2`,
    outside.name,
    compose("ps", "-q", "caddy").trim(),
  ]);
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  spawnSync("docker", ["network", "rm", outside.name], { stdio: "ignore" });
  spawnSync("docker", ["image", "rm", images.server, images.site], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
});

const text = (r: Reply) => r.body.toString("utf8");

describe("Caddy in front", () => {
  it("odeon init wrote the owner as the ACME contact, and doctor's proxy check passes", () => {
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain(
      "ODEON_ACME_EMAIL=owner@example.test",
    );
    const checks = odeon("doctor").json.checks as { name: string; status: string }[];
    expect(checks.find((c) => c.name === "proxy")).toMatchObject({ status: "ok" });
    expect(checks.find((c) => c.name === "api-host")).toMatchObject({ status: "ok" });
  });

  it("sends the API host to the server, with a certificate for it", async () => {
    const res = await visit(API, "/readyz");
    expect(res.status).toBe(200);
    // Caddy compresses.
    const v1 = await visit(API, `/v1/site/host?name=${FEST}`, {
      headers: { "accept-encoding": "gzip" },
    });
    expect(v1.status).toBe(200);
  });

  it("does not compress the live channel, on the API host or an event's domain", async () => {
    const editions = await api<{ items: { id: string }[] }>("GET", `/v1/editions?event=${festId}`);
    const edition = editions.items[0]!.id;
    for (const [host, prefix] of [
      [API, ""],
      [CUSTOM, "/_/api"],
    ] as const) {
      const headers = await new Promise<Reply["headers"]>((resolve, reject) => {
        const req = request(
          {
            host: "127.0.0.1",
            port: ports.https,
            servername: host,
            path: `${prefix}/v1/live?edition=${edition}`,
            headers: { host, "accept-encoding": "gzip, deflate, br, zstd" },
            ca,
            agent: false,
          },
          (res) => {
            resolve(res.headers);
            req.destroy();
          },
        );
        req.on("error", reject);
        req.end();
      });
      expect(headers["content-type"], host).toContain("text/event-stream");
      expect(headers["content-encoding"], host).toBeUndefined();
    }
    // Everything else is still compressed.
    const page = await visit(CUSTOM, "/", { headers: { "accept-encoding": "gzip" } });
    expect(page.status).toBe(200);
    expect(page.headers["content-encoding"]).toBe("gzip");
  });

  it("never forwards /internal/* from outside, on any host", async () => {
    const ask = `/internal/tls/ask?domain=${API}`;
    expect((await visit(API, ask)).status).toBe(404);
    for (const path of [ask, `/_/media/../../internal/tls/ask?domain=${API}`]) {
      const res = await visit(CUSTOM, path);
      expect(res.status, path).not.toBe(200);
      expect(text(res), path).not.toContain('"status":"ok"');
    }
  });

  it("a platform hostname and a verified custom name reach their own event", async () => {
    const other = await visit(OTHER, "/");
    expect(other.status).toBe(200);
    expect(text(other)).toContain("The other event");
    expect(text(other)).toContain(`<link rel="canonical" href="https://${OTHER}/"/>`);
    const custom = await visit(CUSTOM, "/");
    expect(custom.status).toBe(200);
    expect(custom.headers["strict-transport-security"]).toBe("max-age=31536000");
    expect(text(custom)).toContain("Fest by the lake");
    // The site saw the visitor's scheme through Caddy's X-Forwarded-Proto.
    expect(text(custom)).toContain(`<link rel="canonical" href="https://${CUSTOM}/"/>`);
  });

  it("redirects the event's other names to its primary one", async () => {
    const res = await visit(FEST, "/home?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`https://${CUSTOM}/home?x=1`);
  });

  it("refuses the handshake for a name the server does not know", async () => {
    await expect(visit("nobody.example", "/")).rejects.toThrow();
    // Added, pending: no certificate either.
    await expect(visit("fest.example", "/")).rejects.toThrow();
  });

  it("redirects plain HTTP to HTTPS", async () => {
    const res = await new Promise<{ status: number; location?: string }>((resolve, reject) => {
      plainRequest(
        { host: "127.0.0.1", port: ports.http, path: "/a?b=1", headers: { host: CUSTOM } },
        (r) => {
          r.resume();
          resolve({ status: r.statusCode!, location: r.headers.location });
        },
      )
        .on("error", reject)
        .end();
    });
    expect(res).toEqual({ status: 301, location: `https://${CUSTOM}/a?b=1` });
  });

  it("sends app links and their association files to the server on site hosts, with their Host and no redirect", async () => {
    // FEST redirects its pages to the primary name; its app links answer where they are.
    const page = await visit(FEST, "/app/session/abc", {
      headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)" },
    });
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(text(page)).toContain('href="fest://session/abc"');
    for (const host of [FEST, CUSTOM]) {
      const aasa = await visit(host, "/.well-known/apple-app-site-association");
      expect(aasa.status, host).toBe(200);
      expect(JSON.parse(text(aasa)).applinks.details[0].appIDs).toEqual([
        "ABCDE12345.org.example.fest",
      ]);
    }
    // The server, not the site, answers for an event without an app.
    const none = await visit(OTHER, "/app");
    expect(none.status).toBe(404);
    expect(JSON.parse(text(none))).toEqual({ error: { code: "not_found" } });
    expect((await visit(OTHER, "/.well-known/assetlinks.json")).status).toBe(404);
  });

  it("serves the apps' API at /_/api on the event's domain, and nothing else of the API", async () => {
    const pointer = await visit(CUSTOM, `/_/api/v1/snapshots/current?event=${festId}&surface=app`, {
      headers: { "x-odeon-event": festId },
    });
    expect(pointer.status, text(pointer)).toBe(200);
    expect(JSON.parse(text(pointer)).apiUrl).toBe(`https://${CUSTOM}/_/api`);
    // A device call reaches the server's route, not the site.
    const device = await visit(CUSTOM, `/_/api/v1/devices/${festId}`, {
      headers: { authorization: "Bearer nothing" },
    });
    expect(device.status).toBe(401);
    // Ticketing's public paths reach the server; the event's management route does not.
    const availability = await visit(CUSTOM, `/_/api/v1/events/${festId}/availability`);
    expect(availability.status, text(availability)).toBe(200);
    const checkout = await visit(CUSTOM, `/_/api/v1/events/${festId}/checkout`);
    expect(checkout.status, text(checkout)).toBe(200);
    for (const path of [
      "/_/api/v1/me",
      "/_/api/api/auth/get-session",
      "/_/api/internal/tls/ask",
      `/_/api/v1/events/${festId}`,
    ]) {
      const res = await visit(CUSTOM, path);
      expect(res.status, path).toBe(404);
      expect(text(res), path).not.toContain('"user"');
    }
  });

  it("serves media at /_/media/ from the server", async () => {
    const res = await visit(CUSTOM, `/_/media${mediaPath}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(createHash("sha256").update(res.body).digest("hex")).toBe(
      createHash("sha256").update(PNG).digest("hex"),
    );
  });

  it("a form post goes through, and the rate limit counts the visitor's own address", async () => {
    // Six posts from a visitor on the outside network, each claiming another address in
    // X-Forwarded-For. Caddy does not believe it; the server reads the address Caddy saw through
    // the chain of trusted proxies (Caddy, the site).
    const script = `
      import { createHash } from "node:crypto";
      const host = process.argv[1], formId = process.argv[2];
      const zeros = (h, bits) => { let i = 0; for (; bits >= 8; bits -= 8, i++) if (h[i] !== 0) return false;
        return bits === 0 || h[i] >> (8 - bits) === 0; };
      const out = [];
      for (let i = 0; i < 6; i++) {
        const c = await (await fetch("https://" + host + "/_/forms/" + formId + "/challenge")).json();
        let n = 0;
        while (!zeros(createHash("sha256").update(c.challenge + ":" + n).digest(), c.bits)) n++;
        const res = await fetch("https://" + host + "/_/forms/" + formId, {
          method: "POST", redirect: "manual",
          headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.9" },
          body: new URLSearchParams({ _next: "/", _hp: "", _pow: c.challenge + ":" + n, name: "Ada" }),
        });
        out.push(res.headers.get("location"));
      }
      console.log(JSON.stringify(out));`;
    const out = sh("docker", [
      "run",
      "--rm",
      "--network",
      outside.name,
      "--add-host",
      `${CUSTOM}:${outside.subnet}.2`,
      // Caddy's internal CA: this throwaway client does not check it.
      "-e",
      "NODE_TLS_REJECT_UNAUTHORIZED=0",
      images.server,
      "node",
      "--input-type=module",
      "-e",
      script,
      CUSTOM,
      formId,
    ]);
    const locations = JSON.parse(out.trim().split("\n").at(-1)!) as string[];
    expect(locations.slice(0, 5)).toEqual(Array(5).fill("/?sent=contact#form-contact"));
    expect(locations[5]).toBe("/?error=contact&reason=rate#form-contact-error");

    const rows = (
      await api<{ items: { ipPrefix: string }[] }>("GET", `/v1/form-submissions?form=${formId}`)
    ).items;
    expect(rows.map((r) => r.ipPrefix)).toEqual(Array(5).fill(`${outside.subnet}.0`));
  });
});
