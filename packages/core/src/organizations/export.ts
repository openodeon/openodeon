/**
 * One organization's data as an archive another install can import.
 *
 * `writeOrganizationExport` reads, in one REPEATABLE READ transaction of the server's role inside
 * the organization's withOrg (so row-level security confines every read to it, whatever the
 * database owner may do), the organization row, its members and their accounts, its open
 * invitations and every exported tenant table (`transfer-catalog.ts`); then it copies the
 * organization's files from the file driver and writes one tar:
 *
 *   odeon-export.json         the manifest (exportManifestSchema): versions, counts, sha256 per part
 *   organization.json         the identity rows (organizationPartSchema)
 *   tables/<table>.jsonl      one row per line, as Postgres's to_jsonb, feed positions and generated
 *                              columns left out
 *   files/<key>               each stored object under the organization's prefixes
 */
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type pg from "pg";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import { TarWriter } from "./tar.ts";
import {
  checkCoverage,
  EXCLUDED_TABLES,
  INSTANCE_TABLES,
  readCatalog,
  transferPlan,
  type Queryable,
} from "./transfer-catalog.ts";

export const EXPORT_FORMAT = "odeon-organization-export";
export const EXPORT_VERSION = 1;
export const MANIFEST_NAME = "odeon-export.json";
export const ORGANIZATION_PART = "organization.json";

/** Days an export's archive is kept, by default. */
export const EXPORT_DAYS = 7;

/** The file driver, as much of it as exports, imports and deletions use. */
export interface TransferFiles {
  /** Every object whose key starts with `prefix`. */
  list(prefix: string): Promise<{ key: string; size: number }[]>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  putFile(key: string, path: string, contentType: string, sha256: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Organization ids are Better Auth's random ids: letters, digits, `_` and `-`. */
const ORG_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Where an organization's files live in the file driver: uploads and media, and map tile files. */
export function organizationFilePrefixes(orgId: string): string[] {
  if (!ORG_ID.test(orgId)) throw new Error("unexpected organization id");
  return [`${orgId}/`, `map-tiles/${orgId}/`];
}

/** Where an export's archive is stored: outside the organization's own prefixes and limits. */
export function exportStorageKey(orgId: string, exportId: string): string {
  if (!ORG_ID.test(orgId)) throw new Error("unexpected organization id");
  return `exports/${orgId}/${exportId}.tar`;
}

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const part = z.object({ sha256, size: z.number().int().nonnegative() }).strict();

export const exportManifestSchema = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    exportVersion: z.literal(EXPORT_VERSION),
    exportId: z.string().min(1),
    createdAt: z.string(),
    /** The source install's release; null for a development build. */
    release: z.string().nullable(),
    /** Highest migration applied on the source, and every applied migration's checksum. */
    migrationHead: z.number().int().nonnegative(),
    migrations: z.array(z.object({ version: z.number().int(), sha256: z.string() }).strict()),
    organization: z.object({ id: z.string(), slug: z.string(), name: z.string() }).strict(),
    /** The feed epoch the organization's cursors carried on the source (a decimal string). */
    feedEpoch: z.string().regex(/^[0-9]+$/),
    counts: z
      .object({
        members: z.number().int(),
        users: z.number().int(),
        invitations: z.number().int(),
      })
      .strict(),
    parts: z.object({ [ORGANIZATION_PART]: part }).strict(),
    tables: z.record(
      z.string(),
      part.extend({ rows: z.number().int().nonnegative(), columns: z.array(z.string()) }).strict(),
    ),
    files: z
      .object({
        objects: z.array(part.extend({ key: z.string().min(1) }).strict()),
        /** Keys that file records name but the file driver does not hold. */
        missing: z.array(z.string()),
      })
      .strict(),
    omitted: z
      .object({
        tables: z.record(z.string(), z.string()),
        instanceTables: z.record(z.string(), z.string()),
        columns: z.record(z.string(), z.string()),
      })
      .strict(),
    /** Sealed secrets left out, to be entered again on the other install. */
    secretsToReenter: z.array(
      z
        .object({
          table: z.enum([
            "push_credentials",
            "app_store_credentials",
            "payment_account_credentials",
          ]),
          eventId: z.string().nullable().describe("Null for an organization's payment account."),
          eventSlug: z.string().nullable(),
          kind: z.string(),
          keyId: z.string(),
          public: z.record(z.string(), z.unknown()),
        })
        .strict(),
    ),
  })
  .strict();
export type ExportManifest = z.infer<typeof exportManifestSchema>;

/** organization.json. Rows are Postgres's to_jsonb of each row, with the columns named. */
export const organizationPartSchema = z
  .object({
    organization: z
      .object({
        id: z.string(),
        name: z.string(),
        slug: z.string(),
        logo: z.string().nullable(),
        created_at: z.string(),
        metadata: z.string().nullable(),
        suspended_at: z.string().nullable(),
        suspended_reason: z.string().nullable(),
      })
      .strict(),
    users: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          email: z.string(),
          email_verified: z.boolean(),
          image: z.string().nullable(),
          created_at: z.string(),
          updated_at: z.string(),
          admin_locale: z.string().nullable(),
        })
        .strict(),
    ),
    members: z.array(
      z
        .object({ id: z.string(), user_id: z.string(), role: z.string(), created_at: z.string() })
        .strict(),
    ),
    invitations: z.array(
      z
        .object({
          id: z.string(),
          email: z.string(),
          role: z.string().nullable(),
          status: z.string(),
          expires_at: z.string(),
          created_at: z.string(),
          inviter_id: z.string().nullable(),
        })
        .strict(),
    ),
    clientCapabilities: z.array(
      z
        .object({ caps_hash: z.string(), block_types: z.array(z.string()), created_at: z.string() })
        .strict(),
    ),
  })
  .strict();
export type OrganizationPart = z.infer<typeof organizationPartSchema>;

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function one<R>(db: Queryable, text: string, values: unknown[] = []): Promise<R | undefined> {
  return (await db.query<R>(text, values)).rows[0];
}

export interface ExportProgress {
  done: number;
  total: number;
}

export interface WriteExportOptions {
  /** A pool connected as the server's role. One connection is held for the database reads. */
  pool: pg.Pool;
  files: TransferFiles;
  orgId: string;
  exportId: string;
  release: string | null;
  /** A directory of its own for the parts and the archive; the caller removes it. */
  workDir: string;
  progress?: (p: ExportProgress) => Promise<void> | void;
  signal?: AbortSignal;
}

export interface WrittenExport {
  path: string;
  size: number;
  sha256: string;
  manifest: ExportManifest;
}

/** Writes a file and returns its size and sha256. */
async function hashedWrite(path: string, lines: AsyncIterable<string> | Iterable<string>) {
  const h = createHash("sha256");
  let size = 0;
  const out = createWriteStream(path, { mode: 0o600 });
  await pipeline(
    Readable.from(
      (async function* () {
        for await (const l of lines) {
          const b = Buffer.from(l, "utf8");
          h.update(b);
          size += b.length;
          yield b;
        }
      })(),
    ),
    out,
  );
  return { size, sha256: h.digest("hex") };
}

/**
 * Writes the archive of one organization into `workDir/export.tar`. Refuses with
 * `organization_not_found`, `organization_deleting`, `export_catalog_uncovered` (the schema has a
 * reference out of the tenant tables the export has no rule for) or `export_foreign_file` (a file
 * record names a key outside the organization's prefixes): never a partial archive.
 */
export async function writeOrganizationExport(o: WriteExportOptions): Promise<WrittenExport> {
  const { orgId } = o;
  const prefixes = organizationFilePrefixes(orgId);
  const tablesDir = join(o.workDir, "tables");
  const filesDir = join(o.workDir, "files");
  await mkdir(tablesDir, { recursive: true });
  await mkdir(filesDir, { recursive: true });

  const client = await o.pool.connect();
  let manifest: Omit<ExportManifest, "files" | "parts"> & { parts: ExportManifest["parts"] };
  let orgPart: OrganizationPart;
  const tableParts: { name: string; path: string }[] = [];
  let referencedKeys: string[] = [];
  let total = 0;
  let done = 0;
  const tick = async () => {
    done++;
    await o.progress?.({ done, total });
  };
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SELECT set_config('odeon.org_id', $1, true)", [orgId]);
    const org = await one<{ row: OrganizationPart["organization"]; deleting: boolean }>(
      client,
      `SELECT jsonb_build_object('id', id, 'name', name, 'slug', slug, 'logo', logo,
          'created_at', created_at, 'metadata', metadata, 'suspended_at', suspended_at,
          'suspended_reason', suspended_reason) AS row, deleting_at IS NOT NULL AS deleting
        FROM organizations WHERE id = $1`,
      [orgId],
    );
    if (!org) throw new ServiceError("organization_not_found", 404);
    if (org.deleting) throw new ServiceError("organization_deleting", 409);

    const tenant = await readCatalog(client);
    const problems = checkCoverage(tenant);
    if (problems.length > 0) {
      throw new ServiceError("export_catalog_uncovered", 409, { problems });
    }
    const plan = transferPlan(tenant);
    total = plan.order.length;

    const members = (
      await client.query<{ row: OrganizationPart["members"][number] }>(
        `SELECT jsonb_build_object('id', id, 'user_id', user_id, 'role', role,
            'created_at', created_at) AS row
          FROM members WHERE organization_id = $1 AND support_expires_at IS NULL ORDER BY id`,
        [orgId],
      )
    ).rows.map((r) => r.row);
    const invitations = (
      await client.query<{ row: OrganizationPart["invitations"][number] }>(
        `SELECT jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role,
            'status', i.status, 'expires_at', i.expires_at, 'created_at', i.created_at,
            'inviter_id', CASE WHEN EXISTS (SELECT 1 FROM members m WHERE m.organization_id = $1
              AND m.user_id = i.inviter_id AND m.support_expires_at IS NULL)
              THEN i.inviter_id END) AS row
          FROM invitations i
          WHERE i.organization_id = $1 AND i.status = 'pending' AND i.expires_at > now()
          ORDER BY i.id`,
        [orgId],
      )
    ).rows.map((r) => r.row);
    const userIds = [...new Set(members.map((m) => m.user_id))];
    const users = (
      await client.query<{ row: OrganizationPart["users"][number] }>(
        `SELECT jsonb_build_object('id', id, 'name', name, 'email', email,
            'email_verified', email_verified, 'image', image, 'created_at', created_at,
            'updated_at', updated_at, 'admin_locale', admin_locale) AS row
          FROM users WHERE id = ANY($1::text[]) ORDER BY id`,
        [userIds],
      )
    ).rows.map((r) => r.row);
    const clientCapabilities = (
      await client.query<{ row: OrganizationPart["clientCapabilities"][number] }>(
        `SELECT to_jsonb(c) AS row FROM client_capabilities c
          WHERE c.caps_hash IN (SELECT DISTINCT caps_hash FROM layout_snapshots)
          ORDER BY c.caps_hash`,
      )
    ).rows.map((r) => r.row);
    orgPart = { organization: org.row, users, members, invitations, clientCapabilities };

    const migrations = (
      await client.query<{ version: number; sha256: string }>(
        "SELECT version, sha256 FROM odeon_migrations ORDER BY version",
      )
    ).rows;
    const epoch = await one<{ epoch: string }>(
      client,
      `SELECT greatest(
          coalesce((SELECT (value #>> '{}')::bigint FROM instance_settings
                    WHERE key = 'feed.epoch'), 0),
          (SELECT feed_epoch FROM organizations WHERE id = $1))::text AS epoch`,
      [orgId],
    );
    // Sealed credentials are listed by their public part and never re-sealed for the other
    // install: an archive that carried them, or a leaked download link, would be as good as the
    // store, push and payment keys, and a key delivered beside the archive is one more secret to
    // lose.
    const secrets = (
      await client.query<ExportManifest["secretsToReenter"][number]>(
        `SELECT 'push_credentials' AS table, c.event_id::text AS "eventId", e.slug AS "eventSlug",
            c.platform AS kind, c.key_id AS "keyId", c.public
          FROM push_credentials c LEFT JOIN events e ON e.id = c.event_id
          UNION ALL
          SELECT 'app_store_credentials', c.event_id::text, e.slug, c.kind, c.key_id, c.public
          FROM app_store_credentials c LEFT JOIN events e ON e.id = c.event_id
          UNION ALL
          SELECT 'payment_account_credentials', NULL, NULL, a.provider, c.key_id,
            c.public || jsonb_build_object('paymentAccountId', a.id::text, 'name', a.name,
              'mode', a.mode)
          FROM payment_account_credentials c
          JOIN payment_accounts a ON a.id = c.payment_account_id
          ORDER BY 1, 2, 4`,
      )
    ).rows;

    const userArray = `ARRAY[${userIds.map(lit).join(", ")}]::text[]`;
    const tables: ExportManifest["tables"] = {};
    for (const name of plan.order) {
      o.signal?.throwIfAborted();
      const t = plan.tenant.get(name)!;
      const kept = new Set(plan.columns.get(name)!);
      const dropped = t.columns
        .filter((c) => !kept.has(c.name))
        .map((c) => ` - ${lit(c.name)}`)
        .join("");
      const sets: string[] = [];
      for (const c of plan.cleared.get(name) ?? []) sets.push(`${lit(c)}, NULL`);
      for (const u of plan.userColumns.get(name) ?? []) {
        if (!u.fk) continue;
        sets.push(
          `${lit(u.column)}, CASE WHEN t.${ident(u.column)} = ANY(${userArray}) THEN t.${ident(u.column)} END`,
        );
      }
      const patch = sets.length > 0 ? ` || jsonb_build_object(${sets.join(", ")})` : "";
      // A utility statement takes no parameters: the user ids are written in as literals.
      // Each row is read as Postgres's own text (`::text`) and the import parses it with
      // jsonb_populate_recordset, so no value passes through a JavaScript number or date.
      await client.query(
        `DECLARE odeon_export NO SCROLL CURSOR FOR
          SELECT ((to_jsonb(t)${dropped})${patch})::text AS line FROM public.${ident(name)} t`,
      );
      let rows = 0;
      const path = join(tablesDir, `${name}.jsonl`);
      const written = await hashedWrite(
        path,
        (async function* () {
          for (;;) {
            const batch = await client.query<{ line: string }>("FETCH 1000 FROM odeon_export");
            if (batch.rows.length === 0) break;
            for (const r of batch.rows) {
              rows++;
              yield r.line + "\n";
            }
          }
        })(),
      );
      await client.query("CLOSE odeon_export");
      tables[name] = { ...written, rows, columns: plan.columns.get(name)! };
      tableParts.push({ name, path });
      await tick();
    }

    referencedKeys = (
      await client.query<{ key: string }>(
        `SELECT key FROM files UNION SELECT storage_key FROM build_files WHERE storage_key IS NOT NULL
          ORDER BY 1`,
      )
    ).rows.map((r) => r.key);
    const foreign = referencedKeys.filter((k) => !prefixes.some((p) => k.startsWith(p)));
    if (foreign.length > 0) {
      throw new ServiceError("export_foreign_file", 409, { keys: foreign.slice(0, 20) });
    }
    await client.query("COMMIT");

    manifest = {
      format: EXPORT_FORMAT,
      exportVersion: EXPORT_VERSION,
      exportId: o.exportId,
      createdAt: new Date().toISOString(),
      release: o.release,
      migrationHead: Math.max(0, ...migrations.map((m) => m.version)),
      migrations,
      organization: { id: org.row.id, slug: org.row.slug, name: org.row.name },
      feedEpoch: epoch?.epoch ?? "0",
      counts: { members: members.length, users: users.length, invitations: invitations.length },
      parts: { [ORGANIZATION_PART]: { sha256: "", size: 0 } },
      tables,
      omitted: {
        tables: { ...EXCLUDED_TABLES },
        instanceTables: { ...INSTANCE_TABLES },
        columns: Object.fromEntries([
          ...[...plan.tenant.values()]
            .filter((t) => t.feed && !Object.hasOwn(EXCLUDED_TABLES, t.name))
            .flatMap((t) => [
              [`${t.name}.xid`, "the feed position: the import gives every row a new one"],
              [`${t.name}.seq`, "the feed position: the import gives every row a new one"],
            ]),
          ...[...plan.cleared].flatMap(([t, cols]) =>
            cols.map((c) => [`${t}.${c}`, "a reference to this install's own record: emptied"]),
          ),
        ]),
      },
      secretsToReenter: secrets,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Files: every object under the organization's prefixes, whether or not a record names it.
  const listed = (await Promise.all(prefixes.map((p) => o.files.list(p)))).flat();
  listed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const held = new Set(listed.map((f) => f.key));
  const missing = referencedKeys.filter((k) => !held.has(k));
  total += listed.length;
  const objects: ExportManifest["files"]["objects"] = [];
  for (const [i, f] of listed.entries()) {
    o.signal?.throwIfAborted();
    const obj = await o.files.get(f.key);
    if (!obj) throw new ServiceError("export_file_vanished", 409, { key: f.key });
    const path = join(filesDir, String(i));
    const h = createHash("sha256");
    let size = 0;
    await pipeline(
      Readable.fromWeb(obj.body as import("node:stream/web").ReadableStream),
      async function* (src) {
        for await (const chunk of src) {
          const b = chunk as Buffer;
          h.update(b);
          size += b.length;
          yield b;
        }
      },
      createWriteStream(path, { mode: 0o600 }),
    );
    objects.push({ key: f.key, size, sha256: h.digest("hex") });
    await tick();
  }

  const orgBytes = Buffer.from(JSON.stringify(orgPart), "utf8");
  const full: ExportManifest = {
    ...manifest,
    parts: {
      [ORGANIZATION_PART]: {
        sha256: createHash("sha256").update(orgBytes).digest("hex"),
        size: orgBytes.length,
      },
    },
    files: { objects, missing },
  };
  exportManifestSchema.parse(full);

  const path = join(o.workDir, "export.tar");
  const tar = await TarWriter.create(path);
  try {
    await tar.addBuffer(MANIFEST_NAME, Buffer.from(JSON.stringify(full, null, 2) + "\n", "utf8"));
    await tar.addBuffer(ORGANIZATION_PART, orgBytes);
    for (const t of tableParts) {
      await tar.addFile(`tables/${t.name}.jsonl`, t.path, (await stat(t.path)).size);
    }
    for (const [i, f] of objects.entries()) {
      await tar.addFile(`files/${f.key}`, join(filesDir, String(i)), f.size);
    }
  } catch (err) {
    await tar.abort();
    throw err;
  }
  const { size, sha256: digest } = await tar.finish();
  await rm(tablesDir, { recursive: true, force: true });
  await rm(filesDir, { recursive: true, force: true });
  return { path, size, sha256: digest, manifest: full };
}
