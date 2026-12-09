// Makes a release's database dump: a Compose install of the release images, `odeon init`, the schema
// fixtures (packages/core seed), a little use through the API, then `odeon backup` into <out>.
// The upgrade-dumps job restores it with every later release (scripts/release/upgrade-dumps.sh).
//
//   node scripts/release/dump.ts --version 0.1.0 --server sha256:… [--site sha256:…] --out <dir>
//
// <out> is an `odeon backup` directory (backup.json, database.dump, objects.json, files.tar) plus
// contents.json, which records what the dump holds so the upgrade job can check nothing was lost.
// Everything in it is made up: no customer data ever goes into a dump.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { appClient, repo, TempInstall } from "./install.ts";

const { values: a } = parseArgs({
  options: {
    version: { type: "string" },
    server: { type: "string" },
    site: { type: "string" },
    out: { type: "string" },
  },
});
if (!a.version || !a.server || !a.out) {
  process.stderr.write("dump.ts: --version, --server and --out are required\n");
  process.exit(2);
}
if (existsSync(a.out) && readdirSync(a.out).length > 0) {
  process.stderr.write(`dump.ts: ${a.out} is not empty\n`);
  process.exit(1);
}

const log = (s: string) => process.stderr.write(`dump: ${s}\n`);
const ORG = { name: "Release Fixture", slug: "release-fixture" };
const OWNER = "owner@example.test";

const inst = new TempInstall(
  { server: a.server, site: a.site },
  { ODEON_RELEASE: a.version, ODEON_SITE_EVENT: "" },
);
try {
  log(`odeon init (${inst.project})`);
  const initArgs = Object.entries(inst.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  const init = inst.odeonOk<{ organization: { id: string } }>(
    "init",
    "--org-name",
    ORG.name,
    "--org-slug",
    ORG.slug,
    "--owner-email",
    OWNER,
    // The keyring of this checkout: the install is not beside a release source.
    "--release-keys",
    join(repo, "deploy", "releases", "release-keys.json"),
    ...initArgs,
  );
  const orgId = init.organization.id;

  log("seeding the schema fixtures");
  // The seed script of the release image, as the server's role: row-level security applies.
  const seedOut = inst.compose(
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "server",
    "node",
    "packages/core/scripts/seed.ts",
    "--org",
    orgId,
  );
  const seed = JSON.parse(seedOut.trim().split("\n").at(-1)!) as {
    eventId: string;
    eventSlug: string;
    editionId: string;
    sessions: number;
  };

  log("using the API: sign in, delete a session, upload a file, build snapshots");
  const cookie = await inst.signIn(OWNER, ORG.slug);
  const list = (await (
    await inst.api(`/v1/sessions?edition=${seed.editionId}`, { cookie })
  ).json()) as { items: { id: string }[] };
  const deleted = list.items.at(-1)!.id;
  const del = await inst.api(`/v1/sessions/${deleted}`, { method: "DELETE", cookie });
  if (del.status !== 204 && del.status !== 200) throw new Error(`delete session: ${del.status}`);

  const fileBody = `release ${a.version} fixture file\n`;
  const up = await inst.api("/v1/files", {
    method: "POST",
    cookie,
    body: fileBody,
    headers: { "content-type": "text/plain" },
  });
  if (up.status !== 201) throw new Error(`upload: ${up.status} ${await up.text()}`);
  const file = {
    id: ((await up.json()) as { id: string }).id,
    sha256: createHash("sha256").update(fileBody).digest("hex"),
  };

  // The server stores a snapshot the first time a client asks for it. Ask in every protocol the
  // release serves, so the dump holds snapshots an app of each protocol may have cached.
  const snapshots: { name: string; proto: number }[] = [];
  // What the sessions feed serves may differ by protocol, so the dump records the count each
  // protocol was served.
  const served: Record<string, number> = {};
  for (let proto = 1; proto < 100; proto++) {
    const res = await inst.api(`/v1/snapshots/current?event=${seed.eventId}&caps=schedule@1`, {
      headers: appClient(proto),
    });
    if (res.status !== 200)
      throw new Error(`snapshot pointer proto ${proto}: ${res.status} ${await res.text()}`);
    const p = (await res.json()) as { name: string; proto: number };
    if (p.proto !== proto) break; // answered in its current protocol: this one is newer than it
    snapshots.push({ name: p.name, proto: p.proto });

    // A feed serves a row once every older transaction has ended: read until two reads agree.
    let last = -1;
    for (let i = 0; i < 50; i++) {
      const feed = await inst.api(
        `/v1/feeds/sessions?edition=${seed.editionId}&since=0&limit=1000`,
        { headers: appClient(proto) },
      );
      if (feed.status !== 200) throw new Error(`feed proto ${proto}: ${feed.status}`);
      const n = ((await feed.json()) as { upserts: unknown[] }).upserts.length;
      if (n === last) break;
      last = n;
      await new Promise((r) => setTimeout(r, 200));
    }
    served[String(proto)] = last;
  }
  if (snapshots.length === 0) throw new Error("no snapshot could be built");

  // Sign out, so the dump holds no live session token.
  const out = await inst.api("/api/auth/sign-out", { method: "POST", cookie, json: {} });
  if (out.status !== 200) throw new Error(`sign out: ${out.status}`);

  const tables = inst
    .psql(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'odeon_migrations' ORDER BY 1",
    )
    .split("\n")
    .filter(Boolean);
  const counts = Object.fromEntries(
    tables.map((t) => [t, Number(inst.psql(`SELECT count(*) FROM "${t}"`))]),
  );

  log("odeon backup");
  const parent = join(inst.tmp, "backups");
  const b = inst.odeonOk<{ dir: string }>("backup", "--out", parent);
  mkdirSync(a.out, { recursive: true });
  cpSync(b.dir, a.out, { recursive: true });

  const contents = {
    contentsVersion: 1,
    release: a.version,
    note: "Made-up fixture data written by scripts/release/dump.ts. No customer data.",
    organization: { id: orgId, slug: ORG.slug },
    owner: OWNER,
    event: { id: seed.eventId, slug: seed.eventSlug },
    edition: { id: seed.editionId },
    sessions: { live: list.items.length - 1, served, deleted: [deleted] },
    snapshots,
    files: [file],
    counts,
  };
  writeFileSync(join(a.out, "contents.json"), JSON.stringify(contents, null, 2) + "\n");
  log(`wrote ${a.out}`);
} finally {
  inst.remove();
}
