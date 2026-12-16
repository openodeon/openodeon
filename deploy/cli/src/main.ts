#!/usr/bin/env node
// odeon: the openodeon operator CLI. See deploy/cli/README.md.
import { join, resolve } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { backup } from "./commands/backup.ts";
import { backupDirOf, doctor, type Check } from "./commands/doctor.ts";
import { init } from "./commands/init.ts";
import { limitsList, limitsSet, parseLimit } from "./commands/limits.ts";
import {
  mcpDisable,
  mcpEnable,
  mcpOrgSet,
  mcpOrgStatus,
  mcpStatus,
  parseOnOff,
  parseScopes,
  type McpOrganization,
} from "./commands/mcp.ts";
import { whiteLabelSet, whiteLabelStatus } from "./commands/white-label.ts";
import { migrate, migrateStatus } from "./commands/migrate.ts";
import {
  parseContactUrl,
  parseProductList,
  parseProductSetting,
  productsContactUrl,
  productsDefault,
  productsList,
  productsSet,
  type Products,
} from "./commands/products.ts";
import { restore } from "./commands/restore.ts";
import { verifyDomain } from "./commands/site.ts";
import { verifyReleaseSource } from "./commands/release.ts";
import { upgrade } from "./commands/upgrade.ts";
import { CliError, UsageError } from "./errors.ts";
import { KEYRING_FILE } from "./release-keys.ts";
import { defaultReleasesDir, Install, resolveInstallDir } from "./install.ts";
import {
  isOperatorCommand,
  OPERATOR_COMMANDS,
  OPERATOR_USAGE,
  runOperatorCommand,
} from "./operator-main.ts";
import { CHANNELS, type Channel } from "./upgrade-path.ts";

const USAGE = `Usage: odeon <command> [options]

Commands:
  init      Write .env, start the install, create the first organization and its owner
  migrate   Apply pending database migrations (--status: show applied and pending)
  backup    Back up the database and the file store
  restore   Restore a backup into an install with an empty database
  doctor    Check the install's health
  upgrade   Upgrade to a newer release along the supported path
  release   Verify a release source as \`odeon upgrade\` does, without an install:
            release verify <release dir> --keyring <file> [--offline]
  mcp       Turn MCP and API clients on or off, for the install or one organization:
            mcp enable|disable|reset|status
  white-label  Take the "Built with openodeon" attribution off an organization, under a
            commercial license: white-label enable|disable --org <slug> | status
  site      Website domains: site domains verify <hostname> --skip-dns
  limits    Per-organization limits: limits set|list
  products  Whether events have their website, their app and ticket sales:
            products default|contact-url|set|list
${OPERATOR_USAGE.commands}
Options for every command:
  --dir <dir>   Install directory (docker-compose.yml and .env). Default: the current directory
                if it has docker-compose.yml, else deploy/compose of the checkout
  --json        Print the result as JSON on stdout
  -h, --help    Show help

init:     --org-name <name> --org-slug <slug> --owner-email <email> [--operator-email <email>]
          [--env KEY=VALUE ...] [--release-keys <file>]   default <dir>/../releases/release-keys.json
migrate:  [--status]
backup:   [--out <parent dir>]                      default <dir>/backups
restore:  <backup dir> [--force] [--other-secrets-key] [--missing-objects]
doctor:   [--out <backup dir>] [release options]
upgrade:  [--to <version>] [--channel stable|beta|edge] [--out <backup dir>] [release options]
mcp:      enable [--scopes <scope,...>] [--org-default on|off] | disable | status
          | enable --org <slug> [--scopes <scope,...>] | disable --org <slug>
          | reset --org <slug> | status --org <slug>
white-label: enable --org <slug> | disable --org <slug> | status
site:     domains verify <hostname> --skip-dns [--org <slug>]
limits:   set [--org <slug>] <custom_domains|storage_bytes|events|members|live_streams> <n|none>
          | list
products: default <site,app,tickets|...|none> | contact-url <url|none>
          | set --org <slug> <event slug> <site|app|tickets> <on|off|default> | list
${OPERATOR_USAGE.options}
Release options:
  --releases <dir>     Release source with <version>/manifest.json (default <dir>/../releases)
  --manifest <file>    Use this manifest instead (repeatable; air-gapped installs)
  --keyring <file>     The pinned release keyring (default <dir>/release-keys.json)
  --offline            Verify signatures against the keys only, without the Rekor transparency
                       log entries that keys with "transparencyLog": true otherwise need
                       (air-gapped installs)
`;

const common = {
  dir: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;
const release = {
  releases: { type: "string" },
  manifest: { type: "string", multiple: true },
  keyring: { type: "string" },
  offline: { type: "boolean" },
  out: { type: "string" },
} as const;

const commands = {
  init: {
    "org-name": { type: "string" },
    "org-slug": { type: "string" },
    "owner-email": { type: "string" },
    "operator-email": { type: "string" },
    env: { type: "string", multiple: true },
    "release-keys": { type: "string" },
  },
  migrate: { status: { type: "boolean" } },
  backup: { out: { type: "string" } },
  restore: {
    force: { type: "boolean" },
    "other-secrets-key": { type: "boolean" },
    "missing-objects": { type: "boolean" },
  },
  doctor: release,
  upgrade: { ...release, to: { type: "string" }, channel: { type: "string" } },
  release: { keyring: { type: "string" }, offline: { type: "boolean" } },
  mcp: { scopes: { type: "string" }, org: { type: "string" }, "org-default": { type: "string" } },
  "white-label": { org: { type: "string" } },
  site: { "skip-dns": { type: "boolean" }, org: { type: "string" } },
  limits: { org: { type: "string" } },
  products: { org: { type: "string" } },
  ...OPERATOR_COMMANDS,
} satisfies Record<string, ParseArgsConfig["options"]>;

type Values = Record<string, string | boolean | string[] | undefined>;

/** One organization's MCP state, as `odeon mcp ... --org` prints it. */
function orgLine(o: McpOrganization): string {
  const own = o.enabled === null ? "follows the install" : o.enabled ? "on" : "off";
  return `${o.organization}: ${o.effective.enabled ? "on" : "off"} (${own}${
    o.scopes ? `, own scopes ${o.scopes.join(", ")}` : ""
  })${o.effective.scopes ? `; tokens are capped to ${o.effective.scopes.join(", ")}` : ""}`;
}

function releaseOptions(inst: Install, v: Values) {
  const releasesDir = resolve((v.releases as string | undefined) ?? defaultReleasesDir(inst.dir));
  return {
    releasesDir,
    manifests: ((v.manifest as string[] | undefined) ?? []).map((f) => resolve(f)),
    keyringFile: resolve((v.keyring as string | undefined) ?? join(inst.dir, KEYRING_FILE)),
    offline: v.offline === true,
    backupDir: resolve(backupDirOf(inst, v.out as string | undefined)),
  };
}

function printChecks(checks: Check[]): void {
  for (const c of checks)
    process.stdout.write(`${c.status.padEnd(5)} ${c.name.padEnd(16)} ${c.detail}\n`);
}

async function main(argv: string[]): Promise<number> {
  const name = argv[0];
  if (!name || name === "-h" || name === "--help") {
    process.stdout.write(USAGE);
    return name ? 0 : 2;
  }
  if (!(name in commands)) throw new UsageError(`unknown command: ${name}`);
  const cmd = name as keyof typeof commands;
  let parsed;
  try {
    parsed = parseArgs({
      args: argv.slice(1),
      options: { ...common, ...commands[cmd] },
      allowPositionals: true,
      strict: true,
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const v = parsed.values as Values;
  if (v.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const json = v.json === true;
  const out = (result: unknown, text: () => void) => {
    if (json)
      process.stdout.write(
        JSON.stringify({ ok: true, command: cmd, ...(result as object) }, null, 2) + "\n",
      );
    else text();
  };
  // Needs no install: the hosted cloud's deploy runs it on a release source alone.
  if (cmd === "release") {
    const [sub, dir, ...rest] = parsed.positionals;
    if (sub !== "verify" || !dir || rest.length > 0)
      throw new UsageError("release takes: verify <release dir> --keyring <file> [--offline]");
    if (typeof v.keyring !== "string")
      throw new UsageError("release verify needs --keyring <file>");
    const r = await verifyReleaseSource({
      keyringFile: resolve(v.keyring),
      releasesDir: resolve(dir),
      manifests: [],
      offline: v.offline === true,
    });
    const result = {
      releasesDir: resolve(dir),
      offline: v.offline === true,
      keysAdded: r.added,
      keys: r.keyring.keys.map((k) => ({
        id: k.id,
        validFrom: k.validFrom,
        validUntil: k.validUntil,
        transparencyLog: k.transparencyLog,
        development: k.development,
      })),
      releases: r.releases.map((x) => ({
        version: x.manifest.version,
        channel: x.manifest.channel,
        signedBy: x.signedBy,
        signedAt: x.signedAt,
        logged: x.logged,
      })),
    };
    out(result, () => {
      if (r.added.length)
        process.stdout.write(`rotation statements add release keys: ${r.added.join(", ")}\n`);
      for (const x of result.releases)
        process.stdout.write(
          `ok ${x.version} (${x.channel}): signed by ${x.signedBy} at ${x.signedAt}${
            x.logged ? " (transparency log)" : ""
          }\n`,
        );
    });
    return 0;
  }
  const positional =
    cmd === "restore" ||
    cmd === "mcp" ||
    cmd === "white-label" ||
    cmd === "site" ||
    cmd === "limits" ||
    cmd === "products" ||
    isOperatorCommand(cmd);
  if (!positional && parsed.positionals.length > 0)
    throw new UsageError(`unexpected argument: ${parsed.positionals[0]}`);
  const inst = new Install(resolveInstallDir(v.dir as string | undefined));

  switch (cmd) {
    case "init": {
      const env: Record<string, string> = {};
      for (const kv of (v.env as string[] | undefined) ?? []) {
        const i = kv.indexOf("=");
        if (i <= 0) throw new UsageError(`--env expects KEY=VALUE, got ${kv}`);
        env[kv.slice(0, i)] = kv.slice(i + 1);
      }
      const r = await init(inst, {
        orgName: v["org-name"] as string | undefined,
        orgSlug: v["org-slug"] as string | undefined,
        ownerEmail: v["owner-email"] as string | undefined,
        operatorEmail: v["operator-email"] as string | undefined,
        env,
        releaseKeys: resolve(
          (v["release-keys"] as string | undefined) ??
            join(defaultReleasesDir(inst.dir), KEYRING_FILE),
        ),
      });
      out(r, () => {
        process.stdout.write(`Install ready at ${r.baseUrl}\n`);
        process.stdout.write(
          `Release keys pinned in ${r.keyringFile}: ${r.releaseKeys.join(", ")}\n`,
        );
        process.stdout.write(
          `Organization ${r.organization.name} (${r.organization.slug}), owner ${r.owner.email}${r.owner.instanceAdmin ? " (instance admin)" : ""}\n`,
        );
        if (r.operator) process.stdout.write(`Instance admin ${r.operator.email}\n`);
        process.stdout.write("\n");
        process.stdout.write(r.signIn.join("\n") + "\n");
      });
      return 0;
    }
    case "migrate": {
      if (v.status) {
        const s = await migrateStatus(inst);
        out(s, () => {
          for (const a of s.applied)
            process.stdout.write(
              `applied  ${String(a.version).padStart(4, "0")}_${a.name}${a.release ? ` (${a.release})` : ""}\n`,
            );
          for (const p of s.pending) process.stdout.write(`pending  ${p}\n`);
          for (const c of s.changed) process.stdout.write(`changed  ${c}\n`);
          for (const u of s.unknown) process.stdout.write(`newer    ${u}\n`);
          process.stdout.write(
            s.upToDate ? `up to date (code head ${s.codeHead})\n` : "not up to date\n",
          );
        });
        return s.upToDate ? 0 : 1;
      }
      const r = await migrate(inst);
      out(r, () =>
        process.stdout.write(
          r.applied.length
            ? `applied ${r.applied.join(", ")}; now at ${r.current}\n`
            : `nothing to apply; at ${r.current}\n`,
        ),
      );
      return 0;
    }
    case "backup": {
      const r = await backup(inst, resolve(backupDirOf(inst, v.out as string | undefined)));
      out(r, () =>
        process.stdout.write(
          `backup written to ${r.dir}\n  migration ${r.backup.migrationHead}, ${r.backup.files.count} files (${r.backup.files.bytes} bytes)\n`,
        ),
      );
      return 0;
    }
    case "restore": {
      const dir = parsed.positionals[0];
      if (!dir || parsed.positionals.length > 1)
        throw new UsageError("restore takes one backup directory");
      const r = await restore(inst, dir, {
        force: v.force === true,
        otherSecretsKey: v["other-secrets-key"] === true,
        missingObjects: v["missing-objects"] === true,
      });
      out(r, () =>
        process.stdout.write(
          `restored ${r.from}\n  migration ${r.migrationHeadBefore} -> ${r.migrationHeadAfter}, ${r.objects} files\n`,
        ),
      );
      return 0;
    }
    case "doctor": {
      const r = await doctor(inst, releaseOptions(inst, v));
      out(r, () => printChecks(r.checks));
      return r.ok ? 0 : 1;
    }
    case "white-label": {
      const [sub, ...rest] = parsed.positionals;
      if (rest.length > 0) throw new UsageError(`unexpected argument: ${rest[0]}`);
      const slug = v.org as string | undefined;
      if (sub !== "enable" && sub !== "disable" && sub !== "status")
        throw new UsageError("white-label takes enable, disable or status");
      if (sub === "status" && slug !== undefined)
        throw new UsageError("white-label status takes no --org");
      if (sub !== "status" && slug === undefined)
        throw new UsageError(`white-label ${sub} needs --org <slug>`);
      const r =
        sub === "status"
          ? await whiteLabelStatus(inst)
          : await whiteLabelSet(inst, slug!, sub === "enable");
      out(r, () => {
        const l = r.license;
        process.stdout.write(
          `${
            !l
              ? "no license (ODEON_LICENSE is not set)"
              : l.valid
                ? `license of ${l.licensee}${l.expiresAt ? `, until ${l.expiresAt}` : ""}${
                    r.licensed ? "" : ", which does not give white-labeling"
                  }`
                : `license not valid (${l.reason})`
          }\n${
            r.organizations.length === 0
              ? "no organization is switched on"
              : `switched on: ${r.organizations.join(", ")}${
                  r.licensed ? "" : " (they carry the attribution until a license applies)"
                }`
          }\n`,
        );
      });
      return 0;
    }
    case "mcp": {
      const [sub, ...rest] = parsed.positionals;
      if (rest.length > 0) throw new UsageError(`unexpected argument: ${rest[0]}`);
      if (v.scopes !== undefined && sub !== "enable")
        throw new UsageError("--scopes goes with mcp enable");
      if (v["org-default"] !== undefined && (sub !== "enable" || v.org !== undefined))
        throw new UsageError("--org-default goes with mcp enable, without --org");
      const slug = v.org as string | undefined;
      const scopes = parseScopes(v.scopes as string | undefined);
      if (slug !== undefined) {
        const command = `mcp ${sub} --org`;
        const o =
          sub === "enable"
            ? await mcpOrgSet(inst, slug, true, scopes, command)
            : sub === "disable"
              ? await mcpOrgSet(inst, slug, false, null, command)
              : sub === "reset"
                ? await mcpOrgSet(inst, slug, null, null, command)
                : sub === "status"
                  ? await mcpOrgStatus(inst, slug)
                  : null;
        if (!o) throw new UsageError("mcp --org takes enable, disable, reset or status");
        out(o, () => process.stdout.write(`${orgLine(o)}\n`));
        return 0;
      }
      if (sub === "reset") throw new UsageError("mcp reset needs --org <slug>");
      const r =
        sub === "enable"
          ? await mcpEnable(inst, scopes, parseOnOff(v["org-default"] as string | undefined))
          : sub === "disable"
            ? await mcpDisable(inst)
            : sub === "status"
              ? await mcpStatus(inst)
              : null;
      if (!r) throw new UsageError("mcp takes enable, disable, reset or status");
      out(r, () => {
        process.stdout.write(
          `MCP and API clients are ${r.enabled ? "on" : "off"}${
            r.scopes ? `; tokens are capped to ${r.scopes.join(", ")}` : ""
          }; organizations without a setting of their own are ${r.orgDefault ? "on" : "off"}\n`,
        );
        for (const o of r.organizations) process.stdout.write(`  ${orgLine(o)}\n`);
      });
      return 0;
    }
    case "site": {
      const [group, sub, hostname, ...rest] = parsed.positionals;
      if (group !== "domains" || sub !== "verify" || !hostname || rest.length > 0)
        throw new UsageError("site takes: domains verify <hostname> --skip-dns");
      // The server verifies from DNS. This command only ever skips that, and says so.
      if (v["skip-dns"] !== true)
        throw new UsageError(
          "site domains verify marks a name verified without checking DNS: pass --skip-dns",
        );
      const r = await verifyDomain(inst, hostname, v.org as string | undefined);
      out(r, () =>
        process.stdout.write(
          `${r.hostname} is verified for an event of ${r.organization}, without a DNS check\n`,
        ),
      );
      return 0;
    }
    case "limits": {
      const [sub, key, value, ...rest] = parsed.positionals;
      if (rest.length > 0) throw new UsageError(`unexpected argument: ${rest[0]}`);
      let r;
      if (sub === "list" && key === undefined && v.org === undefined) r = await limitsList(inst);
      else if (sub === "set") {
        const limit = parseLimit(key, value);
        r = await limitsSet(inst, limit.key, limit.value, v.org as string | undefined);
      } else throw new UsageError("limits takes: set [--org <slug>] <limit> <n|none>, or list");
      const limits = r;
      out(limits, () => {
        for (const [k, n] of Object.entries(limits.defaults))
          process.stdout.write(`default  ${k.padEnd(16)} ${n ?? "no limit"}\n`);
        for (const o of limits.overrides)
          process.stdout.write(`${o.organization.padEnd(8)} ${o.key.padEnd(16)} ${o.value}\n`);
      });
      return 0;
    }
    case "products": {
      const [sub, ...args] = parsed.positionals;
      const org = v.org as string | undefined;
      if (org !== undefined && sub !== "set") throw new UsageError("--org goes with products set");
      const arity = sub === "list" ? 0 : sub === "set" ? 3 : 1;
      if (args.length > arity) throw new UsageError(`unexpected argument: ${args[arity]}`);
      let r: Products;
      if (sub === "list") r = await productsList(inst);
      else if (sub === "default") r = await productsDefault(inst, parseProductList(args[0]));
      else if (sub === "contact-url") r = await productsContactUrl(inst, parseContactUrl(args[0]));
      else if (sub === "set") {
        const [event, product, value] = args;
        if (org === undefined || event === undefined) {
          throw new UsageError("products set needs --org <slug> and an event slug");
        }
        const p = parseProductSetting(product, value);
        r = await productsSet(inst, org, event, p.product, p.enabled);
      } else throw new UsageError("products takes: default, contact-url, set or list");
      const products = r;
      out(products, () => {
        process.stdout.write(
          `default      ${products.default.length ? products.default.join(", ") : "none"}\n`,
        );
        process.stdout.write(`contact-url  ${products.contactUrl ?? "none"}\n`);
        for (const o of products.overrides)
          process.stdout.write(
            `${o.organization.padEnd(8)} ${o.event.padEnd(16)} ${o.product.padEnd(4)} ${o.enabled ? "on" : "off"}\n`,
          );
      });
      return 0;
    }
    case "admin":
    case "operator":
    case "build-agents":
    case "org":
      return runOperatorCommand(cmd, inst, parsed.positionals, v, out);
    case "upgrade": {
      const channel = (v.channel as string | undefined) ?? "stable";
      if (!(CHANNELS as readonly string[]).includes(channel))
        throw new UsageError(`--channel must be one of ${CHANNELS.join(", ")}`);
      const r = await upgrade(inst, {
        ...releaseOptions(inst, v),
        to: v.to as string | undefined,
        channel: channel as Channel,
      });
      out(r, () => {
        if (r.keysAdded.length)
          process.stdout.write(
            `release keys added to the pinned keyring: ${r.keysAdded.join(", ")}\n`,
          );
        if (r.steps.length === 0) process.stdout.write(`already at ${r.from}\n`);
        for (const s of r.steps)
          process.stdout.write(
            `upgraded to ${s.version} (${s.migrationsApplied} migrations, ${(s.downtimeMs / 1000).toFixed(1)} s without a server, backup ${s.backup})\n`,
          );
      });
      return 0;
    }
  }
}

const json = process.argv.includes("--json");
main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    const e =
      err instanceof CliError
        ? err
        : new CliError("internal", err instanceof Error ? (err.stack ?? err.message) : String(err));
    if (json) {
      const details = e.details === undefined ? {} : { details: e.details };
      process.stdout.write(
        JSON.stringify(
          { ok: false, error: { code: e.code, message: e.message, ...details } },
          null,
          2,
        ) + "\n",
      );
    } else {
      process.stderr.write(`error: ${e.message}\n`);
      const checks = (e.details as { checks?: Check[] } | undefined)?.checks;
      if (checks) printChecks(checks);
    }
    process.exit(e instanceof UsageError ? 2 : 1);
  },
);
