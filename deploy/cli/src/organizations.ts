/**
 * The organization lifecycle from the CLI. The service lives in `@openodeon/core`; the
 * CLI runs it inside a fresh container of the install's own server image
 * (`apps/server/src/operator-cli.ts`), with the server's database role and job queue, so `odeon
 * init`, `odeon org` and the operator API create, list and suspend organizations the same way,
 * mail invitations the same way, and write the same `operator` audit log entries (client name
 * `odeon`).
 */
import { statSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { CliError } from "./errors.ts";
import type { Install } from "./install.ts";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended" | "deleting";
  suspendedAt: string | null;
  suspendedReason: string | null;
  deletingAt: string | null;
  createdAt: string;
  owners: { email: string; state: "invited" | "active" }[];
}

export type OrganizationCommand =
  | {
      op: "create";
      input: { name: string; slug?: string; ownerEmail: string };
      owner?: "invite" | "member";
    }
  | { op: "list"; query?: { q?: string; cursor?: string; limit?: number } }
  | { op: "get"; org: string }
  | { op: "suspend"; org: string; input?: { reason?: string } }
  | { op: "resume"; org: string }
  | { op: "export"; org: string }
  | { op: "exportStatus"; org: string; exportId: string }
  | {
      op: "delete";
      org: string;
      input: { confirmSlug: string; exportId: string; movedTo?: string };
    }
  | { op: "deletion"; org: string }
  | { op: "movedTo"; org: string; input: { movedTo: string | null } }
  | { op: "support"; org: string; input: { email: string; minutes?: number } };

/** An export, as `GET /v1/instance/organizations/{id}/exports/{exportId}` has it. */
export interface OrganizationExport {
  id: string;
  organizationId: string;
  status: "queued" | "running" | "done" | "failed" | "expired";
  progress: { done: number; total: number | null };
  bytes: number | null;
  sha256: string | null;
  error: string | null;
  createdAt: string;
  expiresAt: string;
}

/** The record of a deletion. */
export interface OrganizationDeletion {
  organizationId: string;
  slug: string;
  exportId: string;
  requestedBy: string;
  requestedAt: string;
  status: "running" | "done";
  step: string;
  rowsDeleted: number;
  filesDeleted: number;
  usersDeleted: number;
  finishedAt: string | null;
  /** Where the apps of its events are sent, until `movedUntil`. */
  movedTo: string | null;
  movedUntil: string;
  events: number;
}

function osUser(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

/**
 * The program the server container runs: one command, its answer as one JSON line. The input is
 * written into the source as JSON, which is a JavaScript expression.
 */
export function organizationJs(command: OrganizationCommand, summary: Record<string, unknown>) {
  return `
let mod;
try {
  mod = await import("/app/apps/server/src/operator-cli.ts");
} catch (err) {
  if (err.code !== "ERR_MODULE_NOT_FOUND") throw err;
  process.stdout.write(JSON.stringify({ error: { code: "image_too_old" } }) + "\\n");
  process.exit(0);
}
const out = await mod.runOrganizationCommand(${JSON.stringify({ command, summary })});
process.stdout.write(JSON.stringify(out) + "\\n");
`;
}

/** Imports the server image's module, or answers image_too_old for an image without `fn`. */
function programJs(fn: string, arg: unknown) {
  return `
let mod;
try {
  mod = await import("/app/apps/server/src/operator-cli.ts");
} catch (err) {
  if (err.code !== "ERR_MODULE_NOT_FOUND") throw err;
}
if (!mod || typeof mod.${fn} !== "function") {
  process.stdout.write(JSON.stringify({ error: { code: "image_too_old" } }) + "\\n");
  process.exit(0);
}
const out = await mod.${fn}(${JSON.stringify(arg)});
process.stdout.write(JSON.stringify(out) + "\\n");
`;
}

/**
 * A refusal the program answered: `{ error: { code } }`. An answer may carry an `error` of its
 * own (an export's, null while it has none), which is not one.
 */
function isRefusal(out: unknown): out is { error: Record<string, unknown> & { code: string } } {
  if (!out || typeof out !== "object" || !("error" in out)) return false;
  const e = (out as { error: unknown }).error;
  return !!e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string";
}

/** The `node` user of the server image (apps/server/Dockerfile). */
const SERVER_UID = 1000;

const MESSAGES: Record<string, (d: Record<string, unknown>) => string> = {
  slug_taken: (d) => `the organization slug ${d.slug ? `"${String(d.slug)}" ` : ""}is in use`,
  organization_deleting: () => "the organization is being deleted",
  organization_exists: () => "an organization with the archive's id exists on this install",
  domain_taken: (d) =>
    `a verified hostname of the archive is in use here: ${((d.hostnames as string[]) ?? []).join(", ")}`,
  event_slug_taken: (d) =>
    `an event slug of the archive is in use here: ${((d.slugs as string[]) ?? []).join(", ")}`,
  app_identity_taken: (d) =>
    `an app identity of the archive is in use here: ${((d.ids as string[]) ?? []).join(", ")}`,
  migration_mismatch: (d) =>
    `the archive was exported at migration ${String(d.archiveHead)}${d.archiveRelease ? ` (release ${String(d.archiveRelease)})` : ""}, this install is at ${String(d.installHead)} with other migrations: import it into an install of the archive's release; a newer install does not migrate an older archive`,
  schema_mismatch: (d) => `the archive's table ${String(d.table)} does not match this install's`,
  archive_invalid: (d) =>
    `not a valid organization export: ${String(d.reason)}${d.part ? ` (${String(d.part)})` : ""}`,
  import_conflict: (d) => `the archive conflicts with this install (${String(d.constraint ?? "")})`,
  import_lock_timeout: () => "a table stayed locked by the server for 10 seconds: try again",
  export_not_found: () => "no such export of this organization",
  export_not_done: (d) => `the export is ${String(d.status ?? "not done")}, not done`,
  export_expired: () => "the export has expired: make a new one",
  export_checksum: () => "the archive read back does not match its checksum",
  confirm_slug_mismatch: () => "the confirmation does not match the organization's slug",
  already_member: () => "that address is a member of the organization already",
  deletion_not_found: () => "the organization was never deleted",
  organization_not_found: () => "no organization with that slug or id",
  invalid_body: (d) => `invalid ${String(d.field ?? "input")}`,
  invalid_cursor: () => "invalid cursor",
  image_too_old: () =>
    "the install's server image has no organization commands: upgrade it first (`odeon upgrade`)",
};

/** Runs a command in the server image. Its refusals become a CliError with the API's code. */
export async function organizationCommand<T>(
  inst: Install,
  command: OrganizationCommand,
  cliCommand: string,
): Promise<T> {
  const summary = { command: cliCommand, operator: osUser(), release: inst.release };
  const out = await inst.runJs<T | { error: Record<string, unknown> & { code: string } }>(
    "server",
    organizationJs(command, summary),
  );
  if (isRefusal(out)) {
    const { code, ...details } = out.error;
    throw new CliError(code, (MESSAGES[code] ?? (() => code))(details), details);
  }
  return out as T;
}

/** Copies a finished export's archive to `outDir` (bind-mounted at /out in the server image). */
export async function fetchExportArchive(
  inst: Install,
  org: string,
  exportId: string,
  outDir: string,
  fileName: string,
): Promise<{ path: string; bytes: number; sha256: string }> {
  const out = await inst.runJs<
    { bytes: number; sha256: string } | { error: Record<string, unknown> & { code: string } }
  >(
    "server",
    programJs("fetchExport", { org, exportId, outPath: `/out/${fileName}` }),
    {},
    // As the user running odeon, so the archive in `outDir` is theirs and nobody else's.
    {
      volumes: [`${outDir}:/out`],
      ...(process.getuid && process.getgid
        ? { user: `${process.getuid()}:${process.getgid()}` }
        : {}),
    },
  );
  if (isRefusal(out)) {
    const { code, ...details } = out.error;
    throw new CliError(code, (MESSAGES[code] ?? (() => code))(details), details);
  }
  return { path: join(outDir, fileName), bytes: out.bytes, sha256: out.sha256 };
}

/** Imports an archive as the database owner, in the server image. */
export async function importArchive<T>(
  inst: Install,
  archive: string,
  cliCommand: string,
): Promise<T> {
  // The server image runs as `node` (uid 1000), which must be able to read the mounted archive.
  if (process.platform === "linux") {
    const st = statSync(archive);
    if (st.uid !== SERVER_UID && (st.mode & 0o004) === 0) {
      throw new CliError(
        "archive_unreadable",
        `the server image (uid ${SERVER_UID}) cannot read ${archive}: make it readable for the import (chmod o+r), or owned by uid ${SERVER_UID}`,
      );
    }
  }
  const summary = { command: cliCommand, operator: osUser(), release: inst.release };
  const out = await inst.runJs<T | { error: Record<string, unknown> & { code: string } }>(
    "server",
    programJs("runImport", { archivePath: `/import/${basename(archive)}`, summary }),
    {},
    {
      pass: {
        ODEON_OWNER_DATABASE_URL: inst.ownerDatabaseUrl(),
        // The import answers it as `movedTo`, the address the old install sends the apps to.
        ODEON_BASE_URL: inst.env().get("ODEON_BASE_URL") ?? "",
      },
      volumes: [`${dirname(archive)}:/import:ro`],
    },
  );
  if (isRefusal(out)) {
    const { code, ...details } = out.error;
    throw new CliError(code, (MESSAGES[code] ?? (() => code))(details), details);
  }
  return out as T;
}
