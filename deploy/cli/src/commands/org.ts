/**
 * `odeon org create|list|suspend|resume|export|import|delete|deletion|support`:
 * the install's organizations, through the same service as the operator API
 * (`../organizations.ts`). `create` invites the owner, who signs in by email code and accepts;
 * `suspend` makes the organization dark on every public surface until `resume`; `export` writes
 * one organization's archive, `import` takes one into this install, `delete` removes one that was
 * exported, and `support` gives a staff address time-boxed access.
 */
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import {
  fetchExportArchive,
  importArchive,
  organizationCommand,
  type Organization,
  type OrganizationDeletion,
  type OrganizationExport,
} from "../organizations.ts";

export const ORG_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export interface OrgCreateOptions {
  name?: string;
  slug?: string;
  ownerEmail?: string;
}

export function orgCreateInput(o: OrgCreateOptions) {
  if (!o.name?.trim() || !o.ownerEmail) {
    throw new UsageError("org create takes --name <name> --owner-email <email> [--slug <slug>]");
  }
  if (o.slug !== undefined && !ORG_SLUG.test(o.slug)) {
    throw new UsageError(
      `organization slug "${o.slug}" must be lowercase letters, digits and dashes`,
    );
  }
  const email = o.ownerEmail.toLowerCase();
  if (!z.email().safeParse(email).success) {
    throw new UsageError(`not an email address: ${o.ownerEmail}`);
  }
  return { name: o.name.trim(), ownerEmail: email, ...(o.slug ? { slug: o.slug } : {}) };
}

export function orgCreate(inst: Install, o: OrgCreateOptions): Promise<Organization> {
  return organizationCommand(inst, { op: "create", input: orgCreateInput(o) }, "org create");
}

/** Every organization, page after page, optionally matching `q`. */
export async function orgList(inst: Install, q?: string): Promise<{ items: Organization[] }> {
  const items: Organization[] = [];
  let cursor: string | undefined;
  do {
    const page = await organizationCommand<{ items: Organization[]; nextCursor: string | null }>(
      inst,
      { op: "list", query: { limit: 500, ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } },
      "org list",
    );
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return { items };
}

export function orgSuspend(inst: Install, org: string, reason?: string): Promise<Organization> {
  return organizationCommand(
    inst,
    { op: "suspend", org, ...(reason ? { input: { reason } } : {}) },
    "org suspend",
  );
}

export function orgResume(inst: Install, org: string): Promise<Organization> {
  return organizationCommand(inst, { op: "resume", org }, "org resume");
}

/** One line per organization: slug, status, owners. */
export function orgLine(o: Organization): string {
  const owners = o.owners.map((w) => `${w.email}${w.state === "invited" ? " (invited)" : ""}`);
  return `${o.slug.padEnd(24)} ${o.status.padEnd(9)} ${o.name}  ${owners.join(", ")}`;
}

/**
 * `odeon org export <slug> --out <dir>`: starts an export, waits for the server's job to
 * write it, and copies the archive into `dir` as `<slug>-<export id>.tar`, checked against its
 * sha256. The archive also stays on the install until it expires (7 days).
 */
export async function orgExport(
  inst: Install,
  org: string,
  outDir: string,
  o: { timeoutMs?: number; progress?: (e: OrganizationExport) => void } = {},
): Promise<{ export: OrganizationExport; path: string; bytes: number; sha256: string }> {
  if (!existsSync(outDir) || !statSync(outDir).isDirectory()) {
    throw new UsageError(`--out ${outDir} is not a directory`);
  }
  const started = await organizationCommand<OrganizationExport>(
    inst,
    { op: "export", org },
    "org export",
  );
  const until = Date.now() + (o.timeoutMs ?? 60 * 60_000);
  let e = started;
  while (e.status === "queued" || e.status === "running") {
    if (Date.now() > until) {
      throw new CliError(
        "export_timeout",
        `export ${e.id} is still ${e.status}: the server's job queue may be stopped (ODEON_WORKER_ENABLED); fetch it later with the export id`,
      );
    }
    await new Promise((r) => setTimeout(r, 2000));
    e = await organizationCommand<OrganizationExport>(
      inst,
      { op: "exportStatus", org, exportId: e.id },
      "org export",
    );
    o.progress?.(e);
  }
  if (e.status !== "done") {
    throw new CliError("export_failed", `export ${e.id} ${e.status}: ${e.error ?? "no reason"}`);
  }
  const file = `${org}-${e.id}.tar`;
  const got = await fetchExportArchive(inst, org, e.id, resolve(outDir), file);
  return { export: e, ...got };
}

/** `odeon org import <archive>`. */
export function orgImport(inst: Install, archive: string): Promise<Record<string, unknown>> {
  const path = resolve(archive);
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new UsageError(`${archive} is not a file`);
  }
  return importArchive(inst, path, "org import");
}

/**
 * `odeon org delete <slug> --export <id> [--moved-to <url>]`, once the slug was typed
 * as confirmation. `movedTo` is the API address of the install that imported it.
 */
export function orgDelete(
  inst: Install,
  org: string,
  exportId: string,
  confirmSlug: string,
  movedTo?: string,
): Promise<Organization> {
  return organizationCommand(
    inst,
    { op: "delete", org, input: { confirmSlug, exportId, ...(movedTo ? { movedTo } : {}) } },
    "org delete",
  );
}

/** `odeon org moved <slug> --to <url|none>`: where a deleted organization's apps go. */
export function orgMoved(
  inst: Install,
  org: string,
  movedTo: string | null,
): Promise<OrganizationDeletion> {
  return organizationCommand(inst, { op: "movedTo", org, input: { movedTo } }, "org moved");
}

/** How far the deletion of an organization is (by slug or id), also once it is gone. */
export function orgDeletion(inst: Install, org: string): Promise<OrganizationDeletion> {
  return organizationCommand(inst, { op: "deletion", org }, "org deletion");
}

/** `odeon org support <slug> --email <email> [--minutes <n>]`: support access. */
export async function orgSupport(
  inst: Install,
  org: string,
  email: string | undefined,
  minutes: string | undefined,
): Promise<{ expiresAt: string; adminUrl: string }> {
  if (!email || !z.email().safeParse(email.toLowerCase()).success) {
    throw new UsageError("org support takes --email <email> [--minutes <1-480>]");
  }
  let m: number | undefined;
  if (minutes !== undefined) {
    m = Number(minutes);
    if (!Number.isInteger(m) || m < 1 || m > 480) {
      throw new UsageError("--minutes is a whole number from 1 to 480");
    }
  }
  const r = await organizationCommand<{ expiresAt: string; slug: string }>(
    inst,
    { op: "support", org, input: { email: email.toLowerCase(), ...(m ? { minutes: m } : {}) } },
    "org support",
  );
  const base = (inst.env().get("ODEON_BASE_URL") || "http://localhost:3000").replace(/\/+$/, "");
  return { expiresAt: r.expiresAt, adminUrl: `${base}/admin/o/${encodeURIComponent(r.slug)}` };
}
