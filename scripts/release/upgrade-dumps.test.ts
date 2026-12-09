// Upgrades one release dump to the current code and checks the result (node:test, no other deps).
// Run through scripts/release/upgrade-dumps.sh, which picks the dumps and builds the image:
//
//   ODEON_UPGRADE_DUMP=deploy/releases/0.1.0/dump ODEON_UPGRADE_IMAGE=sha256:… \
//     [ODEON_UPGRADE_SITE_IMAGE=sha256:…] node --test scripts/release/upgrade-dumps.test.ts
//
// What "the test suite on the result" means here:
// 1. `odeon restore` into a fresh install of the current image: the dump is restored into Postgres 17
//    and the current migrations run on it, exactly as an operator restoring an old backup would.
// 2. Database: no applied migration changed, nothing pending, the job schema installed, `odeon
//    doctor` passes, no row of content was lost, and row-level security still hides every tenant
//    row from the server's role unless its organization is set.
// 3. Data: every stored entity row (deleted ones too) decodes with the current schema, and every
//    stored layout snapshot parses with its protocol's schema and still hashes to its name.
// 4. API: the current server, on the upgraded database, serves the feeds in every protocol it
//    supports, every snapshot the old release stored, new snapshots, the REST reads, the file,
//    and accepts a write.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { appClient, TempInstall } from "./install.ts";

const dump = resolve(process.env.ODEON_UPGRADE_DUMP ?? "");
const image = process.env.ODEON_UPGRADE_IMAGE ?? "";
if (!process.env.ODEON_UPGRADE_DUMP || !image) {
  throw new Error("set ODEON_UPGRADE_DUMP (a release dump directory) and ODEON_UPGRADE_IMAGE");
}

interface Contents {
  contentsVersion: 1;
  release: string;
  organization: { id: string; slug: string };
  owner: string;
  event: { id: string; slug: string };
  edition: { id: string };
  /** `served`: upserts of the sessions feed per protocol at release time. */
  sessions: { live: number; served?: Record<string, number>; deleted: string[] };
  snapshots: { name: string; proto: number }[];
  files: { id: string; sha256: string }[];
  counts: Record<string, number>;
}
const contents = JSON.parse(readFileSync(join(dump, "contents.json"), "utf8")) as Contents;
const backup = JSON.parse(readFileSync(join(dump, "backup.json"), "utf8")) as {
  migrationHead: number;
};

/** Tables whose rows are content: an upgrade may reshape them but never lose a row. */
const CONTENT_TABLES = [
  "organizations",
  "users",
  "members",
  "instance_admins",
  "events",
  "editions",
  "sessions",
  "layout_snapshots",
  "files",
];

// Runs in the migrate service of the current image, as the owner role (which bypasses RLS here,
// being the Postgres superuser of the Compose install), with the current code.
const DECODE_JS = `
import { createRequire } from "node:module";
const pg = createRequire("/app/packages/db/package.json")("pg");
const db = await import("/app/packages/db/src/index.ts");
const core = await import("/app/packages/core/src/index.ts");
const s = await import("/app/packages/schema/src/index.ts");
const pool = new pg.Pool({ connectionString: process.env.ODEON_MIGRATE_DATABASE_URL });
const d = db.createDb(pool);
const errors = [];
const checked = { events: 0, editions: 0, sessions: 0, snapshots: 0 };
const orgs = (await pool.query("SELECT DISTINCT org_id FROM events")).rows.map((r) => r.org_id);
// Every stored document of every organization, deleted ones too: tombstones are still served.
for (const org of orgs) {
  try {
    const r = await core.checkStoredDocuments(d, org);
    errors.push(...r.errors);
    for (const [k, n] of Object.entries(r.checked)) checked[k] = (checked[k] ?? 0) + n;
  } catch (e) { errors.push("documents of " + org + ": " + e.message); }
}
// One schema per protocol the server serves.
const snapshotSchemas = { [s.PROTOCOL.current]: s.layoutSnapshotSchema };
for (const row of (await pool.query("SELECT name, proto, body FROM layout_snapshots")).rows) {
  const schema = snapshotSchemas[row.proto];
  if (!schema) { errors.push("snapshot " + row.name + ": no schema for stored proto " + row.proto); continue; }
  const r = schema.safeParse(row.body);
  if (!r.success) { errors.push("snapshot " + row.name + ": " + r.error.message.slice(0, 300)); continue; }
  if (s.contentName(row.body) !== row.name) { errors.push("snapshot " + row.name + ": content no longer hashes to its name"); continue; }
  checked.snapshots++;
}
await pool.end();
process.stdout.write(JSON.stringify({ checked, errors, protocols: [s.PROTOCOL.current] }) + "\\n");
`;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

describe(`upgrade the ${contents.release} dump to the current code`, () => {
  const inst = new TempInstall({ server: image, site: process.env.ODEON_UPGRADE_SITE_IMAGE });
  let protocols: number[] = [];
  let cookie = "";

  before(() => inst.writeEnv());
  after(() => inst.remove());

  it("odeon restore loads the dump and runs the current migrations on it", () => {
    const r = inst.odeonOk<{ migrationHeadBefore: number; migrationHeadAfter: number }>(
      "restore",
      dump,
    );
    const s = inst.odeonOk<{ codeHead: number }>("migrate", "--status");
    assert.equal(r.migrationHeadBefore, backup.migrationHead);
    assert.equal(r.migrationHeadAfter, s.codeHead);
  });

  it("no applied migration changed, none is pending, and doctor passes", () => {
    const s = inst.odeonOk<{
      upToDate: boolean;
      changed: string[];
      pending: string[];
      workerSchema?: { upToDate: boolean } | null;
    }>("migrate", "--status");
    assert.deepEqual([s.upToDate, s.changed, s.pending], [true, [], []]);
    // The migrate step installed the job queue's schema.
    assert.equal(s.workerSchema?.upToDate, true, "graphile-worker schema is current");
    const d = inst.odeon("doctor");
    const failed = (d.json.checks as { name: string; status: string }[]).filter(
      (c) => c.status === "fail",
    );
    assert.deepEqual(failed, []);
  });

  it("no row of content was lost", () => {
    for (const t of CONTENT_TABLES) {
      if (!(t in contents.counts)) continue;
      if (inst.psql(`SELECT to_regclass('public.${t}') IS NULL`) === "t") continue; // contracted
      assert.equal(Number(inst.psql(`SELECT count(*) FROM "${t}"`)), contents.counts[t], t);
    }
  });

  it("row-level security hides tenant rows unless the organization is set", () => {
    const tables = inst
      .psql(
        "SELECT relname FROM pg_class WHERE relrowsecurity AND relnamespace = 'public'::regnamespace ORDER BY 1",
      )
      .split("\n")
      .filter(Boolean);
    assert.ok(tables.includes("sessions"), "sessions has row-level security");
    for (const t of tables) {
      const out = inst.psql(
        `SET ROLE odeon_server;
SELECT count(*) FROM "${t}";
SELECT set_config('odeon.org_id', '${contents.organization.id}', false);
SELECT count(*) FROM "${t}" WHERE org_id <> '${contents.organization.id}';`,
      );
      const [none, , foreign] = out.split("\n");
      assert.equal(none, "0", `${t} without an organization`);
      assert.equal(foreign, "0", `${t} rows of another organization`);
    }
  });

  it("every stored document decodes with the current schema", () => {
    const r = inst.runJs<{
      checked: Record<string, number>;
      errors: string[];
      protocols: number[];
    }>("migrate", DECODE_JS);
    assert.deepEqual(r.errors, []);
    assert.equal(r.checked.sessions, contents.counts.sessions);
    assert.equal(r.checked.snapshots, contents.counts.layout_snapshots);
    assert.ok((r.checked.events ?? 0) >= 1 && (r.checked.editions ?? 0) >= 1);
    protocols = r.protocols;
  });

  it("the current server serves the old snapshots by name", async () => {
    for (const s of contents.snapshots) {
      if (!protocols.includes(s.proto)) continue; // that protocol is no longer served
      const res = await inst.api(`/v1/snapshots/${s.name}`);
      assert.equal(res.status, 200, s.name);
      assert.equal(sha256(await res.text()), s.name);
    }
  });

  it("the current server serves feeds and new snapshots in every protocol it supports", async () => {
    for (const proto of protocols) {
      // since=0: a resumed sync from the start, which serves tombstones (a first sync leaves them
      // out). Restored, it is a cursor from an older feed epoch, answered the same way.
      const feed = await inst.api(
        `/v1/feeds/sessions?edition=${contents.edition.id}&since=0&limit=1000`,
        { headers: appClient(proto) },
      );
      assert.equal(feed.status, 200, `feed proto ${proto}`);
      const f = (await feed.json()) as {
        proto: number;
        upserts: unknown[];
        tombstones: { id: string }[];
      };
      assert.equal(f.proto, proto);
      // Rows are served once their transaction id (xid8, stored per row) is older than every
      // running transaction. Those ids come from the cluster that wrote them, so a restore into a
      // younger cluster must not leave them ahead of it.
      assert.equal(
        f.upserts.length,
        contents.sessions.served?.[String(proto)] ?? contents.sessions.live,
        `feed proto ${proto}: sessions served`,
      );
      for (const id of contents.sessions.deleted)
        assert.ok(
          f.tombstones.some((t) => t.id === id),
          `tombstone ${id}`,
        );

      const ptr = await inst.api(
        `/v1/snapshots/current?event=${contents.event.id}&caps=schedule@1`,
        { headers: appClient(proto) },
      );
      assert.equal(ptr.status, 200, `snapshot pointer proto ${proto}`);
      const { name } = (await ptr.json()) as { name: string };
      const snap = await inst.api(`/v1/snapshots/${name}`);
      assert.equal(snap.status, 200);
      assert.equal(((await snap.json()) as { proto: number }).proto, proto);
    }
  });

  it("the owner signs in and the REST reads return the old data", async () => {
    cookie = await inst.signIn(contents.owner, contents.organization.slug);
    const get = async <T>(path: string) => {
      const res = await inst.api(path, { cookie });
      assert.equal(res.status, 200, path);
      return (await res.json()) as T;
    };
    const events = await get<{ items: { slug: string }[] }>("/v1/events");
    assert.ok(events.items.some((e) => e.slug === contents.event.slug));
    const editions = await get<{ items: { id: string }[] }>("/v1/editions");
    assert.ok(editions.items.some((e) => e.id === contents.edition.id));
    const sessions = await get<{ items: unknown[] }>(`/v1/sessions?edition=${contents.edition.id}`);
    assert.equal(sessions.items.length, contents.sessions.live);
    for (const f of contents.files) {
      const res = await inst.api(`/v1/files/${f.id}`, { cookie });
      assert.equal(res.status, 200, `file ${f.id}`);
      assert.equal(sha256(await res.text()), f.sha256);
    }
  });

  it("the upgraded database accepts writes, and the feed shows them", async () => {
    const list = (await (
      await inst.api(`/v1/sessions?edition=${contents.edition.id}`, { cookie })
    ).json()) as { items: Record<string, unknown>[] };
    const { id: _id, schemaVersion: _v, updatedAt: _u, ...copy } = list.items[0]!;
    const res = await inst.api("/v1/sessions", {
      method: "POST",
      cookie,
      json: { ...copy, title: { en: "Added after the upgrade" } },
    });
    assert.equal(res.status, 201, await res.clone().text());
    // A write shows in the feed once every transaction that started before it has ended.
    let seen = 0;
    for (let i = 0; i < 100 && seen <= contents.sessions.live; i++) {
      const f = await inst.api(`/v1/feeds/sessions?edition=${contents.edition.id}&limit=1000`);
      seen = ((await f.json()) as { upserts: unknown[] }).upserts.length;
      if (seen <= contents.sessions.live) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(seen, contents.sessions.live + 1);
  });
});
