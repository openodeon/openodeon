import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { generateEnv } from "../env.ts";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import { progress } from "../log.ts";
import { KEYRING_FILE, pinKeyring } from "../release-keys.ts";
import { organizationCommand, type Organization } from "../organizations.ts";
import { adminAddSql } from "./admin.ts";

export interface InitOptions {
  orgName?: string;
  orgSlug?: string;
  ownerEmail?: string;
  /**
   * The instance admin, when it is not the owner: a hosted install's operator. Absent,
   * the owner is the instance admin, as a self-hoster is both.
   */
  operatorEmail?: string;
  /** `--env KEY=VALUE` values written into the new .env. */
  env: Record<string, string>;
  /**
   * The release keyring to pin into the install directory (`--release-keys`, default the release
   * source's `release-keys.json`): the keys `odeon upgrade` trusts from then on.
   */
  releaseKeys: string;
}

export interface InitResult {
  envFile: string;
  /** The pinned release keyring, and the ids of its keys. */
  keyringFile: string;
  releaseKeys: string[];
  organization: { id: string; name: string; slug: string };
  owner: { id: string; email: string; instanceAdmin: boolean };
  /** The instance admin of `--operator-email`. */
  operator?: { email: string };
  baseUrl: string;
  signIn: string[];
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

async function ask(
  o: InitOptions,
): Promise<Required<Omit<InitOptions, "env" | "operatorEmail" | "releaseKeys">>> {
  const missing = !o.orgName || !o.ownerEmail;
  if (missing && !process.stdin.isTTY) {
    throw new UsageError(
      "--org-name and --owner-email are required when not running in a terminal",
    );
  }
  const rl = missing ? createInterface({ input: process.stdin, output: process.stderr }) : null;
  try {
    const orgName = o.orgName || (await rl!.question("Organization name: ")).trim();
    const orgSlug =
      o.orgSlug ||
      (rl ? (await rl.question(`Organization slug [${slugify(orgName)}]: `)).trim() : "") ||
      slugify(orgName);
    const ownerEmail = o.ownerEmail || (await rl!.question("Owner email: ")).trim();
    return { orgName, orgSlug, ownerEmail };
  } finally {
    rl?.close();
  }
}

/**
 * Sets up a new install: pins the release keyring, writes .env with generated secrets
 * (never over an existing one), starts
 * Compose, waits for migrations and /readyz, then creates the first organization and its owner,
 * who becomes an instance admin. The rows are written with owner rights, the same way Better Auth
 * would write them, because no one can sign in yet to create them through the API.
 */
export async function init(inst: Install, opts: InitOptions): Promise<InitResult> {
  if (inst.hasEnv()) {
    throw new CliError(
      "env_exists",
      `${inst.envFile} already exists: this install is set up (remove it to start over)`,
    );
  }
  const example = join(inst.dir, ".env.example");
  if (!existsSync(example)) throw new CliError("no_env_example", `${example} not found`);

  const a = await ask(opts);
  if (!a.orgName) throw new UsageError("organization name is empty");
  if (!SLUG.test(a.orgSlug))
    throw new UsageError(
      `organization slug "${a.orgSlug}" must be lowercase letters, digits and dashes`,
    );
  const email = a.ownerEmail.toLowerCase();
  if (!z.email().safeParse(email).success)
    throw new UsageError(`not an email address: ${a.ownerEmail}`);
  const operator = opts.operatorEmail?.toLowerCase();
  if (operator !== undefined && !z.email().safeParse(operator).success)
    throw new UsageError(`not an email address: ${opts.operatorEmail}`);
  const admin = operator ?? email;

  // The release keys are pinned first: from here on, upgrades trust these keys and the rotations
  // they sign, never the keys a later release source carries.
  const keyringFile = join(inst.dir, KEYRING_FILE);
  if (existsSync(keyringFile))
    throw new CliError("keyring_exists", `${keyringFile} already exists: remove it to start over`);
  const keyring = pinKeyring(opts.releaseKeys, keyringFile);
  progress(`pinned the release keys ${keyring.keys.map((k) => k.id).join(", ")} in ${keyringFile}`);

  // Caddy's ACME account needs a contact (Caddyfile): the owner, unless one is given.
  const env = { ODEON_ACME_EMAIL: email, ...opts.env };
  writeFileSync(inst.envFile, generateEnv(readFileSync(example, "utf8"), env), {
    mode: 0o600,
    flag: "wx",
  });
  progress(`wrote ${inst.envFile}`);

  try {
    progress("starting Compose (builds the server image on first run when ODEON_IMAGE is unset)");
    await inst.composeOk(["up", "-d"]);
    progress("waiting for /readyz");
    await inst.waitReady();

    // The organization service of the server image, with the owner a member at once:
    // no one could have sent them an invitation yet.
    progress(`creating organization ${a.orgSlug} and owner ${email}`);
    const org = await organizationCommand<Organization>(
      inst,
      {
        op: "create",
        input: { name: a.orgName, slug: a.orgSlug, ownerEmail: email },
        owner: "member",
      },
      "init",
    );
    // The instance admin, with owner rights: the operator of --operator-email, else the owner.
    progress(`making ${admin} an instance admin`);
    const addAdmin = adminAddSql(inst, admin, "init");
    await inst.psql(addAdmin.sql, addAdmin.vars);
    const ownerId = await inst.psql("SELECT id FROM users WHERE email = :'email'", { email });

    const baseUrl = inst.env().get("ODEON_BASE_URL") || "http://localhost:3000";
    const json = (o: object) => `'${JSON.stringify(o)}'`;
    const post = (path: string, body: object) =>
      `curl -X POST ${baseUrl}${path} -H 'content-type: application/json' -H 'origin: ${baseUrl}' -d ${json(body)}`;
    return {
      envFile: inst.envFile,
      keyringFile,
      releaseKeys: keyring.keys.map((k) => k.id),
      organization: { id: org.id, name: org.name, slug: org.slug },
      owner: { id: ownerId, email, instanceAdmin: admin === email },
      ...(admin !== email ? { operator: { email: admin } } : {}),
      baseUrl,
      signIn: [
        `Sign in as ${email} with an email code. There is no admin app yet, so with the API:`,
        `  ${post("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" })}`,
        inst.env().get("ODEON_SMTP_URL")
          ? "  The code arrives by mail."
          : `  No SMTP is set, so the code is in the server log: docker compose --project-directory ${inst.dir} logs server | grep auth.otp`,
        `  ${post("/api/auth/sign-in/email-otp", { email, otp: "<code>" })} -c cookies.txt`,
      ],
    };
  } catch (err) {
    if (err instanceof CliError) {
      err.message += `\n.env was written. To start over: docker compose --project-directory ${inst.dir} down -v && rm ${inst.envFile} ${keyringFile}`;
    }
    throw err;
  }
}
