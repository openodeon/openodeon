/**
 * The organization lifecycle for the `odeon` CLI. `odeon init` and `odeon org` run this
 * inside a fresh container of the install's own server image (`deploy/cli/src/organizations.ts`),
 * so they use the same service, the same database role and the same job queue as the operator API:
 * an invitation is mailed by the `organizations.invite_mail` job, and every change writes an
 * `operator` entry with the client name `odeon`.
 *
 * `runOrganizationCommand` takes one command and resolves its JSON answer; a refusal resolves
 * `{ error: { code, ...details } }` like the API's. `fetchExport` copies a finished export's archive
 * out of the file driver, and `runImport` imports an archive as the database owner.
 */
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  createOrganizationService,
  importOrganization,
  ServiceError,
  type OperatorActor,
  type OrganizationService,
} from "@openodeon/core";
import { createDb, type Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import pg from "pg";
import { loadConfig } from "./config.ts";
import { createJobs, organizationJobs, tasks } from "./jobs/index.ts";
import { createLogger } from "./log.ts";
import { createStorage, type Storage } from "./storage/index.ts";

export type OrganizationCommand =
  | { op: "create"; input: unknown; owner?: "invite" | "member" }
  | { op: "list"; query?: unknown }
  | { op: "get"; org: string }
  | { op: "suspend"; org: string; input?: unknown }
  | { op: "resume"; org: string }
  | { op: "export"; org: string }
  | { op: "exportStatus"; org: string; exportId: string }
  | { op: "delete"; org: string; input: unknown }
  | { op: "deletion"; org: string }
  | { op: "movedTo"; org: string; input: unknown }
  | { op: "support"; org: string; input: unknown };

export interface OrganizationCommandInput {
  command: OrganizationCommand;
  /** Added to every audit log entry: the CLI's command, operating-system user and release. */
  summary: Record<string, unknown>;
}

/** Runs one command against `organizations`. Exported for the tests, which bring their own. */
export async function organizationCommand(
  organizations: OrganizationService,
  { command, summary }: OrganizationCommandInput,
  organizationsDb?: Db,
): Promise<unknown> {
  const actor: OperatorActor = { userId: null, clientName: "odeon", summary };
  try {
    switch (command.op) {
      case "create":
        return await organizations.create(actor, command.input, { owner: command.owner });
      case "list":
        return await organizations.list(command.query);
      case "get":
        return await organizations.find(command.org);
      case "suspend": {
        const { id } = await organizations.find(command.org);
        return await organizations.suspend(actor, id, command.input);
      }
      case "resume": {
        const { id } = await organizations.find(command.org);
        return await organizations.resume(actor, id);
      }
      case "export": {
        const { id } = await organizations.find(command.org);
        return await organizations.createExport(actor, id);
      }
      case "exportStatus": {
        const { id } = await organizations.find(command.org);
        return await organizations.getExport(id, command.exportId);
      }
      case "delete": {
        const { id } = await organizations.find(command.org);
        return await organizations.requestDeletion(actor, id, command.input);
      }
      case "deletion":
      case "movedTo": {
        // By slug or id, also once the organization is gone.
        const [row] = (
          await organizationsDb!.execute(sql`SELECT organization_id FROM organization_deletions
            WHERE organization_id = ${command.org} OR slug = ${command.org}
            ORDER BY requested_at DESC LIMIT 1`)
        ).rows as { organization_id: string }[];
        if (!row) return { error: { code: "deletion_not_found" } };
        return command.op === "movedTo"
          ? await organizations.setMovedTo(row.organization_id, command.input)
          : await organizations.deletion(row.organization_id);
      }
      case "support": {
        const { id } = await organizations.find(command.org);
        return await organizations.grantSupport(actor, id, command.input);
      }
    }
  } catch (err) {
    if (err instanceof ServiceError) return { error: { ...err.details, code: err.code } };
    throw err;
  }
}

/** Opens the server's database (`ODEON_DATABASE_URL`), runs one command, and closes it. */
export async function runOrganizationCommand(input: OrganizationCommandInput): Promise<unknown> {
  const url = process.env.ODEON_DATABASE_URL;
  if (!url) throw new Error("ODEON_DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const db = createDb(pool);
    // Log lines go to stderr: stdout carries the answer.
    const log = createLogger((line) => process.stderr.write(line + "\n"));
    const jobs = createJobs({ db, log, tasks });
    const months = Number(process.env.ODEON_MOVED_MONTHS);
    const organizations = createOrganizationService({
      db,
      ...organizationJobs(jobs),
      ...(Number.isInteger(months) && months >= 24 ? { movedMonths: months } : {}),
    });
    return await organizationCommand(organizations, input, db);
  } finally {
    await pool.end();
  }
}

function storageFromEnv(): Storage {
  return createStorage(loadConfig().files);
}

/**
 * Copies a finished export's archive out of the file driver to `outPath` (a directory the CLI
 * mounted), checking its sha256. Resolves `{ path, bytes, sha256 }`.
 */
export async function fetchExport(input: {
  org: string;
  exportId: string;
  outPath: string;
}): Promise<unknown> {
  const url = process.env.ODEON_DATABASE_URL;
  if (!url) throw new Error("ODEON_DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const organizations = createOrganizationService({ db: createDb(pool) });
    const { id } = await organizations.find(input.org);
    const e = await organizations.getExport(id, input.exportId);
    if (e.status !== "done" || !e.storageKey || !e.sha256) {
      return { error: { code: "export_not_done", status: e.status } };
    }
    if (Date.parse(e.expiresAt) <= Date.now()) return { error: { code: "export_expired" } };
    const obj = await storageFromEnv().get(e.storageKey);
    if (!obj) return { error: { code: "export_expired" } };
    const h = createHash("sha256");
    await pipeline(
      Readable.fromWeb(obj.body as import("node:stream/web").ReadableStream),
      async function* (src) {
        for await (const chunk of src) {
          h.update(chunk as Buffer);
          yield chunk;
        }
      },
      createWriteStream(input.outPath, { mode: 0o600 }),
    );
    const sha256 = h.digest("hex");
    if (sha256 !== e.sha256) return { error: { code: "export_checksum", sha256 } };
    return { path: input.outPath, bytes: e.bytes, sha256 };
  } catch (err) {
    if (err instanceof ServiceError) return { error: { ...err.details, code: err.code } };
    throw err;
  } finally {
    await pool.end();
  }
}

/**
 * `odeon org import`: imports the archive at `archivePath` as the database owner
 * (`ODEON_OWNER_DATABASE_URL`), with the files stored through this install's file driver.
 */
export async function runImport(input: {
  archivePath: string;
  summary: Record<string, unknown>;
}): Promise<unknown> {
  const url = process.env.ODEON_OWNER_DATABASE_URL;
  if (!url) throw new Error("ODEON_OWNER_DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const storage = storageFromEnv();
    return await importOrganization({
      pool,
      archivePath: input.archivePath,
      actor: { userId: null, clientName: "odeon", summary: input.summary },
      ...(process.env.ODEON_BASE_URL ? { apiUrl: process.env.ODEON_BASE_URL } : {}),
      files: {
        list: (prefix) => storage.list(prefix),
        get: (key) => storage.get(key),
        putFile: (key, path, type, sha256) => storage.putFile(key, path, type, sha256),
        delete: (key) => storage.delete(key),
      },
    });
  } catch (err) {
    if (err instanceof ServiceError) return { error: { ...err.details, code: err.code } };
    throw err;
  } finally {
    await pool.end();
  }
}
