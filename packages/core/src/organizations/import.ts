/**
 * Imports an organization export into this install as a new organization, with the
 * database owner's rights (`odeon org import` runs it in the install's server image).
 *
 * In order, refusing before anything is written whenever it can:
 *
 * 1. The archive: every part listed in the manifest is there with its sha256, and nothing else.
 * 2. The schema: the install's applied migrations are the archive's, version and checksum, and
 *    every exported table has the archive's columns. A newer install does not migrate an older
 *    archive (not built): the operator imports it into an install at the archive's release.
 * 3. Conflicts: the organization's id or slug, a verified hostname, an app identity (an iOS
 *    bundle id or Android application id) or a live event slug already in use here.
 * 4. Files are stored first, so a failure later removes them again and leaves nothing.
 * 5. One transaction: the organization, users matched by email (created when absent), members,
 *    open invitations, then every table parents first. User triggers are off for the tables
 *    while their rows go in, so nothing is recomputed: the rows are the source's. Feed positions
 *    are new: every feed row gets this transaction's id and a fresh value of this install's
 *    sequence, so the copied rows sort as one write, after nothing and before everything later.
 *    The organization's feed epoch is raised above both installs' epochs, so a cursor an app or
 *    site kept from the source reads from the start once instead of skipping rows.
 */
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { normalizeApiAddress } from "@openodeon/schema";
import type pg from "pg";
import { pgConstraint, pgErrorCode, ServiceError } from "../errors.ts";
import {
  exportManifestSchema,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  MANIFEST_NAME,
  ORGANIZATION_PART,
  organizationFilePrefixes,
  organizationPartSchema,
  type ExportManifest,
  type OrganizationPart,
  type TransferFiles,
} from "./export.ts";
import { newAuthId, type OperatorActor } from "./service.ts";
import { hashTarEntry, readTarEntry, readTarIndex, tarEntryStream, type TarEntry } from "./tar.ts";
import { readCatalog, transferPlan, type CatalogTable } from "./transfer-catalog.ts";

export interface ImportOptions {
  /** A pool connected as the database owner. */
  pool: pg.Pool;
  files: TransferFiles;
  archivePath: string;
  actor: OperatorActor;
  /** This install's API address (`ODEON_BASE_URL`), answered as `movedTo`. */
  apiUrl?: string;
}

export interface ImportResult {
  organization: { id: string; slug: string; name: string };
  exportId: string;
  users: { matched: number; created: number };
  members: number;
  invitations: number;
  rows: number;
  files: number;
  feedEpoch: string;
  secretsToReenter: ExportManifest["secretsToReenter"];
  /**
   * The address the source install sends the organization's apps to once it deletes it:
   * this install's. Null when the import was not told it.
   */
  movedTo: string | null;
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const invalid = (reason: string, details: Record<string, unknown> = {}) =>
  new ServiceError("archive_invalid", 400, { reason, ...details });

/** Rows per INSERT; also bounded by bytes so one statement stays small. */
const BATCH_ROWS = 500;
const BATCH_BYTES = 4 * 1024 * 1024;

async function* jsonlBatches(path: string, e: TarEntry): AsyncGenerator<string[]> {
  const rl = createInterface({ input: tarEntryStream(path, e), crlfDelay: Infinity });
  let batch: string[] = [];
  let bytes = 0;
  for await (const line of rl) {
    if (line === "") continue;
    batch.push(line);
    bytes += line.length;
    if (batch.length >= BATCH_ROWS || bytes >= BATCH_BYTES) {
      yield batch;
      batch = [];
      bytes = 0;
    }
  }
  if (batch.length > 0) yield batch;
}

async function jsonlRows(path: string, e: TarEntry): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const b of jsonlBatches(path, e)) for (const l of b) out.push(JSON.parse(l));
  return out;
}

/** Reads and checks the archive: the manifest, the identity part and every part's checksum. */
export async function readArchive(path: string): Promise<{
  manifest: ExportManifest;
  org: OrganizationPart;
  entries: Map<string, TarEntry>;
}> {
  let index: TarEntry[];
  try {
    index = await readTarIndex(path);
  } catch (err) {
    throw invalid("not_a_tar", { message: (err as Error).message });
  }
  const entries = new Map(index.map((e) => [e.name, e]));
  const m = entries.get(MANIFEST_NAME);
  if (!m) throw invalid("no_manifest");
  let raw: unknown;
  try {
    raw = JSON.parse((await readTarEntry(path, m)).toString("utf8"));
  } catch {
    throw invalid("manifest_not_json");
  }
  const r0 = raw as { format?: unknown; exportVersion?: unknown };
  if (r0?.format !== EXPORT_FORMAT) throw invalid("not_an_export");
  if (r0.exportVersion !== EXPORT_VERSION) {
    throw invalid("export_version", { exportVersion: r0.exportVersion, supported: EXPORT_VERSION });
  }
  const parsed = exportManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalid("manifest", { issues: parsed.error.issues.slice(0, 5).map((i) => i.message) });
  }
  const manifest = parsed.data;
  const expected = new Map<string, { sha256: string; size: number }>([
    [ORGANIZATION_PART, manifest.parts[ORGANIZATION_PART]],
    ...Object.entries(manifest.tables).map(
      ([t, p]) => [`tables/${t}.jsonl`, p] as [string, { sha256: string; size: number }],
    ),
    ...manifest.files.objects.map(
      (f) => [`files/${f.key}`, f] as [string, { sha256: string; size: number }],
    ),
  ]);
  for (const name of entries.keys()) {
    if (name !== MANIFEST_NAME && !expected.has(name))
      throw invalid("unlisted_part", { part: name });
  }
  for (const [name, p] of expected) {
    const e = entries.get(name);
    if (!e) throw invalid("missing_part", { part: name });
    if (e.size !== p.size || (await hashTarEntry(path, e)) !== p.sha256) {
      throw invalid("checksum", { part: name });
    }
  }
  const prefixes = organizationFilePrefixes(manifest.organization.id);
  for (const f of manifest.files.objects) {
    if (!prefixes.some((p) => f.key.startsWith(p)) || f.key.split("/").includes("..")) {
      throw invalid("foreign_file", { key: f.key });
    }
  }
  const orgRaw = JSON.parse((await readTarEntry(path, entries.get(ORGANIZATION_PART)!)).toString());
  const org = organizationPartSchema.safeParse(orgRaw);
  if (!org.success) throw invalid("organization_part");
  if (org.data.organization.id !== manifest.organization.id) throw invalid("organization_part");
  return { manifest, org: org.data, entries };
}

/** Rows of a query in every organization, as an owner that may not bypass row-level security. */
async function acrossOrgs<R>(
  c: pg.PoolClient,
  bypass: boolean,
  text: string,
  values: unknown[],
): Promise<R[]> {
  if (bypass) return (await c.query(text, values)).rows as R[];
  const out: R[] = [];
  const orgs = (await c.query<{ id: string }>("SELECT id FROM organizations ORDER BY id")).rows;
  for (const { id } of orgs) {
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [id]);
    out.push(...((await c.query(text, values)).rows as R[]));
  }
  await c.query("SELECT set_config('odeon.org_id', '', true)");
  return out;
}

function columnExpr(
  t: CatalogTable,
  column: string,
  deferred: Set<string>,
  users: Map<string, boolean>,
): string {
  const r = `r.${ident(column)}`;
  if (deferred.has(column)) return "NULL";
  const fk = users.get(column);
  if (fk === undefined) return r;
  const mapped = `(SELECT m.target FROM pg_temp.odeon_user_map m WHERE m.source = ${r})`;
  void t;
  return fk ? mapped : `coalesce(${mapped}, ${r})`;
}

/** Imports the archive at `archivePath`. Refusals are ServiceErrors with the codes above. */
export async function importOrganization(o: ImportOptions): Promise<ImportResult> {
  const { manifest, org, entries } = await readArchive(o.archivePath);
  const orgId = manifest.organization.id;
  const c = await o.pool.connect();
  const put: string[] = [];
  let lockHeld = false;
  try {
    // One import of an organization at a time, so two runs of the same archive cannot both
    // store its files and one remove them again after the other committed.
    await c.query("SELECT pg_advisory_lock(hashtext('odeon.org_import:' || $1))", [orgId]);
    lockHeld = true;

    // 2. The schema.
    const applied = (
      await c.query<{ version: number; sha256: string }>(
        "SELECT version, sha256 FROM odeon_migrations ORDER BY version",
      )
    ).rows;
    const head = Math.max(0, ...applied.map((m) => m.version));
    const same =
      applied.length === manifest.migrations.length &&
      applied.every(
        (m, i) =>
          m.version === manifest.migrations[i]!.version &&
          m.sha256 === manifest.migrations[i]!.sha256,
      );
    if (!same) {
      throw new ServiceError("migration_mismatch", 409, {
        archiveHead: manifest.migrationHead,
        installHead: head,
        ...(manifest.release ? { archiveRelease: manifest.release } : {}),
      });
    }
    const tenant = await readCatalog(c);
    const plan = transferPlan(tenant);
    const archived = new Set(Object.keys(manifest.tables));
    for (const t of plan.order) {
      const want = [...plan.columns.get(t)!].sort();
      const got = [...(manifest.tables[t]?.columns ?? [])].sort();
      if (!archived.has(t) || want.join(",") !== got.join(",")) {
        throw new ServiceError("schema_mismatch", 409, { table: t });
      }
      archived.delete(t);
    }
    if (archived.size > 0) {
      throw new ServiceError("schema_mismatch", 409, { table: [...archived][0]! });
    }

    // 3. Conflicts.
    const bypass = (
      await c.query<{ b: boolean }>(
        "SELECT rolsuper OR rolbypassrls AS b FROM pg_catalog.pg_roles WHERE rolname = current_user",
      )
    ).rows[0]!.b;
    const exists = await c.query("SELECT 1 FROM organizations WHERE id = $1", [orgId]);
    if (exists.rows.length > 0) throw new ServiceError("organization_exists", 409);
    const slugTaken = await c.query("SELECT 1 FROM organizations WHERE slug = $1", [
      org.organization.slug,
    ]);
    if (slugTaken.rows.length > 0) {
      throw new ServiceError("slug_taken", 409, { slug: org.organization.slug });
    }
    const rowsOf = (t: string) => {
      const e = entries.get(`tables/${t}.jsonl`);
      return e ? jsonlRows(o.archivePath, e) : Promise.resolve([]);
    };
    const hostnames = (await rowsOf("site_domains"))
      .filter((d) => d.verified_at !== null)
      .map((d) => String(d.hostname));
    const identities = await rowsOf("app_identities");
    const bundles = identities.map((a) => a.ios_bundle_id).filter((v) => v !== null);
    const appIds = identities.map((a) => a.android_application_id).filter((v) => v !== null);
    const slugs = (await rowsOf("events"))
      .filter((e) => e.deleted_at === null)
      .map((e) => String(e.slug));

    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout = '10s'");
    const takenHosts = await acrossOrgs<{ hostname: string }>(
      c,
      bypass,
      "SELECT hostname FROM site_domains WHERE verified_at IS NOT NULL AND hostname = ANY($1::text[])",
      [hostnames],
    );
    if (takenHosts.length > 0) {
      throw new ServiceError("domain_taken", 409, {
        hostnames: [...new Set(takenHosts.map((h) => h.hostname))].sort(),
      });
    }
    const takenApps = await acrossOrgs<{ ios: string | null; android: string | null }>(
      c,
      bypass,
      `SELECT ios_bundle_id AS ios, android_application_id AS android FROM app_identities
        WHERE ios_bundle_id = ANY($1::text[]) OR android_application_id = ANY($2::text[])`,
      [bundles, appIds],
    );
    if (takenApps.length > 0) {
      const ids = takenApps
        .flatMap((a) => [a.ios, a.android])
        .filter((v): v is string => v !== null && (bundles.includes(v) || appIds.includes(v)));
      throw new ServiceError("app_identity_taken", 409, { ids: [...new Set(ids)].sort() });
    }
    const takenSlugs = await acrossOrgs<{ slug: string }>(
      c,
      bypass,
      "SELECT slug FROM events WHERE deleted_at IS NULL AND slug = ANY($1::text[])",
      [slugs],
    );
    if (takenSlugs.length > 0) {
      throw new ServiceError("event_slug_taken", 409, {
        slugs: [...new Set(takenSlugs.map((s) => s.slug))].sort(),
      });
    }
    await c.query("COMMIT");

    // 4. Files first.
    const work = await mkdtemp(join(tmpdir(), "odeon-import-"));
    try {
      for (const f of manifest.files.objects) {
        const tmp = join(work, "object");
        await pipeline(
          tarEntryStream(o.archivePath, entries.get(`files/${f.key}`)!),
          createWriteStream(tmp, { mode: 0o600 }),
        );
        put.push(f.key);
        await o.files.putFile(f.key, tmp, "application/octet-stream", f.sha256);
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }

    // 5. The rows.
    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout = '10s'");
    const epochRow = (
      await c.query<{ epoch: string }>(
        `SELECT greatest($1::bigint + 1,
            coalesce((SELECT (value #>> '{}')::bigint FROM instance_settings
                      WHERE key = 'feed.epoch'), 0) + 1,
            floor(extract(epoch FROM clock_timestamp()))::bigint)::text AS epoch`,
        [manifest.feedEpoch],
      )
    ).rows[0]!;
    const o0 = org.organization;
    // The organization keeps its id: file keys, media URLs and every reference inside content
    // name it.
    await c.query(
      `INSERT INTO organizations (id, name, slug, logo, created_at, metadata, suspended_at,
          suspended_reason, feed_epoch)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        o0.id,
        o0.name,
        o0.slug,
        o0.logo,
        o0.created_at,
        o0.metadata,
        o0.suspended_at,
        o0.suspended_reason,
        epochRow.epoch,
      ],
    );
    await c.query(
      "CREATE TEMP TABLE odeon_user_map (source text PRIMARY KEY, target text NOT NULL) ON COMMIT DROP",
    );
    let matched = 0;
    let created = 0;
    for (const u of org.users) {
      const found = (
        await c.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = lower($1)", [
          u.email,
        ])
      ).rows[0];
      let target = found?.id;
      if (target) matched++;
      else {
        const free = (await c.query("SELECT 1 FROM users WHERE id = $1", [u.id])).rows.length === 0;
        target = free ? u.id : newAuthId();
        await c.query(
          `INSERT INTO users (id, name, email, email_verified, image, created_at, updated_at,
              admin_locale) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            target,
            u.name,
            u.email,
            u.email_verified,
            u.image,
            u.created_at,
            u.updated_at,
            u.admin_locale,
          ],
        );
        created++;
      }
      await c.query("INSERT INTO pg_temp.odeon_user_map (source, target) VALUES ($1, $2)", [
        u.id,
        target,
      ]);
    }
    const mapUser = async (id: string | null) =>
      id === null
        ? null
        : ((
            await c.query<{ target: string }>(
              "SELECT target FROM pg_temp.odeon_user_map WHERE source = $1",
              [id],
            )
          ).rows[0]?.target ?? null);
    const freeId = async (table: "members" | "invitations", id: string) =>
      (await c.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rows.length === 0
        ? id
        : newAuthId();
    for (const m of org.members) {
      const user = await mapUser(m.user_id);
      if (!user) throw invalid("member_without_user", { member: m.id });
      await c.query(
        `INSERT INTO members (id, organization_id, user_id, role, created_at)
          VALUES ($1, $2, $3, $4, $5)`,
        [await freeId("members", m.id), orgId, user, m.role, m.created_at],
      );
    }
    for (const i of org.invitations) {
      await c.query(
        `INSERT INTO invitations (id, organization_id, email, role, status, expires_at, created_at,
            inviter_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          await freeId("invitations", i.id),
          orgId,
          i.email,
          i.role,
          i.status,
          i.expires_at,
          i.created_at,
          await mapUser(i.inviter_id),
        ],
      );
    }
    for (const cap of org.clientCapabilities) {
      await c.query(
        `INSERT INTO client_capabilities (caps_hash, block_types, created_at) VALUES ($1, $2, $3)
          ON CONFLICT (caps_hash) DO NOTHING`,
        [cap.caps_hash, cap.block_types, cap.created_at],
      );
    }

    // Triggers off while the copied rows go in: no feed position, slug, search term, platform
    // hostname or notification of the source is recomputed. Locks in name order.
    const tables = [...plan.order].sort();
    for (const t of tables) await c.query(`ALTER TABLE public.${ident(t)} DISABLE TRIGGER USER`);
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [orgId]);

    // A bound reference of a table to itself goes in with its row, whichever of the two rows
    // comes first: its foreign key is checked once the table's rows are all in.
    await c.query("SET CONSTRAINTS ALL DEFERRED");
    let rows = 0;
    for (const name of plan.order) {
      const t = plan.tenant.get(name)!;
      const cols = plan.columns.get(name)!;
      const deferred = new Set(plan.laterRefs.get(name) ?? []);
      const users = new Map((plan.userColumns.get(name) ?? []).map((u) => [u.column, u.fk]));
      const target = cols.map(ident);
      const exprs = cols.map((col) => columnExpr(t, col, deferred, users));
      if (t.feed) {
        target.push("seq");
        exprs.push("nextval('public.odeon_feed_seq')");
      }
      const insert = `INSERT INTO public.${ident(name)} (${target.join(", ")})
        SELECT ${exprs.join(", ")}
        FROM jsonb_populate_recordset(NULL::public.${ident(name)}, $1::jsonb) r
        WHERE r.org_id = $2`;
      const e = entries.get(`tables/${name}.jsonl`)!;
      let n = 0;
      for await (const batch of jsonlBatches(o.archivePath, e)) {
        const r = await c.query(insert, [`[${batch.join(",")}]`, orgId]);
        if (r.rowCount !== batch.length) throw invalid("foreign_row", { table: name });
        n += batch.length;
      }
      if (n !== manifest.tables[name]!.rows) throw invalid("row_count", { table: name });
      rows += n;
    }
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    // References of a table to itself, and later ones, now that every row is in.
    for (const [name, cols] of plan.laterRefs) {
      if (!plan.columns.has(name)) continue;
      const t = plan.tenant.get(name)!;
      const pk = t.primaryKey.map((k) => `x.${ident(k)} = r.${ident(k)}`).join(" AND ");
      const update = `UPDATE public.${ident(name)} x
        SET ${cols.map((col) => `${ident(col)} = r.${ident(col)}`).join(", ")}
        FROM jsonb_populate_recordset(NULL::public.${ident(name)}, $1::jsonb) r
        WHERE ${pk} AND x.org_id = $2
          AND (${cols.map((col) => `r.${ident(col)} IS NOT NULL`).join(" OR ")})`;
      for await (const batch of jsonlBatches(o.archivePath, entries.get(`tables/${name}.jsonl`)!)) {
        await c.query(update, [`[${batch.join(",")}]`, orgId]);
      }
    }

    // What waited on this install's job queue or build agents does not move with the rows.
    await c.query(`UPDATE job_runs SET status = 'failed', error = 'moved', finished_at = now(),
        updated_at = now() WHERE status IN ('queued', 'running')`);
    await c.query(`UPDATE builds SET state = 'cancelled', error = 'moved', lease_until = NULL,
        job_token_hash = NULL, finished_at = coalesce(finished_at, now()), updated_at = now()
        WHERE state IN ('requested', 'claimed', 'building')`);
    await c.query(`UPDATE push_notifications SET state = 'draft', updated_at = now()
        WHERE state = 'scheduled'`);
    await c.query(`UPDATE push_notifications SET state = 'failed', error = 'moved',
        finished_at = now(), updated_at = now() WHERE state = 'sending'`);
    await c.query(`UPDATE push_deliveries SET status = 'cancelled', updated_at = now()
        WHERE status IN ('pending', 'in_flight')`);

    for (const t of tables) await c.query(`ALTER TABLE public.${ident(t)} ENABLE TRIGGER USER`);

    // An organization that comes back to an install that deleted it: its apps are not sent away
    // any more.
    await c.query(`DELETE FROM moved_events WHERE organization_id = $1`, [orgId]);

    await c.query(
      `INSERT INTO audit_log (id, org_id, actor_user_id, source, client_name, action, entity_type,
          entity_id, summary, request_id)
        VALUES ($1, $2, $3, 'operator', $4, 'organization.import', 'organization', $2, $5, $6)`,
      [
        randomUUID(),
        orgId,
        o.actor.userId,
        o.actor.clientName,
        JSON.stringify({
          exportId: manifest.exportId,
          sourceRelease: manifest.release,
          exportedAt: manifest.createdAt,
          rows,
          files: manifest.files.objects.length,
          users: { matched, created },
          ...o.actor.summary,
        }),
        o.actor.requestId ?? null,
      ],
    );
    await c.query("COMMIT");
    put.length = 0;
    return {
      organization: manifest.organization,
      exportId: manifest.exportId,
      users: { matched, created },
      members: org.members.length,
      invitations: org.invitations.length,
      rows,
      files: manifest.files.objects.length,
      feedEpoch: epochRow.epoch,
      secretsToReenter: manifest.secretsToReenter,
      movedTo: o.apiUrl ? normalizeApiAddress(o.apiUrl) : null,
    };
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    for (const key of put) await o.files.delete(key).catch(() => {});
    if (pgErrorCode(err) === "23505") {
      const constraint = pgConstraint(err);
      if (constraint === "site_domains_hostname_key") throw new ServiceError("domain_taken", 409);
      if (constraint === "organizations_slug_key") throw new ServiceError("slug_taken", 409);
      throw new ServiceError("import_conflict", 409, constraint ? { constraint } : {});
    }
    if (pgErrorCode(err) === "55P03") throw new ServiceError("import_lock_timeout", 503);
    throw err;
  } finally {
    if (lockHeld) {
      await c
        .query("SELECT pg_advisory_unlock(hashtext('odeon.org_import:' || $1))", [orgId])
        .catch(() => {});
    }
    c.release();
  }
}
