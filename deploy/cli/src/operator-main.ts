/**
 * The operator's commands of `odeon`: `admin`, `operator token`, `build-agents` and `org`. Kept out of
 * main.ts, which only lists them and hands them their parsed arguments.
 */
import type { ParseArgsConfig } from "node:util";
import { adminAdd, adminEmail, adminList, adminRemove } from "./commands/admin.ts";
import {
  buildAgentAdd,
  buildAgentList,
  buildAgentName,
  buildAgentPlatforms,
  buildAgentRevoke,
} from "./commands/build-agents.ts";
import { tokenCreate, tokenList, tokenName, tokenRevoke } from "./commands/operator.ts";
import { createInterface } from "node:readline/promises";
import {
  orgCreate,
  orgDelete,
  orgDeletion,
  orgMoved,
  orgExport,
  orgImport,
  orgLine,
  orgList,
  orgResume,
  orgSupport,
  orgSuspend,
} from "./commands/org.ts";
import { UsageError } from "./errors.ts";
import type { Install } from "./install.ts";

export const OPERATOR_USAGE = {
  commands: `  admin     Instance admins: admin add|remove <email> | list
  operator  Operator API tokens: operator token create --name <name> | list | revoke <id|name>
  build-agents
            Tokens of the machines that build the apps: build-agents add --name <name> | list
            | revoke <id|name>
  org       Organizations: org create | list | suspend | resume | export | import | delete
            | deletion | moved | support
`,
  options: `admin:    add <email> | remove <email> | list
operator: token create --name <name> | token list | token revoke <id|name>
build-agents:
          add --name <name> [--platform ios,android] | list | revoke <id|name>
org:      create --name <name> --owner-email <email> [--slug <slug>] | list [--q <text>]
          | suspend <slug> [--reason <text>] | resume <slug>
          | export <slug> --out <dir> | import <archive.tar>
          | delete <slug> --export <export id> [--confirm <slug>] [--moved-to <url>]
          | deletion <slug> | moved <slug> --to <url|none>
          | support <slug> --email <email> [--minutes <1-480>]
`,
};

export const OPERATOR_COMMANDS = {
  admin: {},
  operator: { name: { type: "string" } },
  "build-agents": { name: { type: "string" }, platform: { type: "string" } },
  org: {
    name: { type: "string" },
    slug: { type: "string" },
    "owner-email": { type: "string" },
    q: { type: "string" },
    reason: { type: "string" },
    out: { type: "string" },
    export: { type: "string" },
    confirm: { type: "string" },
    "moved-to": { type: "string" },
    to: { type: "string" },
    email: { type: "string" },
    minutes: { type: "string" },
  },
} satisfies Record<string, ParseArgsConfig["options"]>;

export type OperatorCommand = keyof typeof OPERATOR_COMMANDS;

export function isOperatorCommand(name: string): name is OperatorCommand {
  return name in OPERATOR_COMMANDS;
}

type Values = Record<string, string | boolean | string[] | undefined>;
type Out = (result: unknown, text: () => void) => void;
const print = (line: string) => process.stdout.write(`${line}\n`);

function only(rest: string[]) {
  if (rest.length > 0) throw new UsageError(`unexpected argument: ${rest[0]}`);
}

export async function runOperatorCommand(
  cmd: OperatorCommand,
  inst: Install,
  positionals: string[],
  v: Values,
  out: Out,
): Promise<number> {
  const [sub, ...rest] = positionals;
  switch (cmd) {
    case "admin": {
      let r;
      if (sub === "list") {
        only(rest);
        r = await adminList(inst);
      } else if (sub === "add" || sub === "remove") {
        const [email, ...more] = rest;
        only(more);
        r =
          sub === "add"
            ? await adminAdd(inst, adminEmail(email))
            : await adminRemove(inst, adminEmail(email));
      } else throw new UsageError("admin takes: add <email>, remove <email> or list");
      const admins = r;
      out(admins, () => {
        for (const a of admins.admins) print(a.email);
        if (admins.admins.length === 0) print("no instance admin");
      });
      return 0;
    }
    case "operator": {
      const [action, ...more] = rest;
      if (sub !== "token") throw new UsageError("operator takes: token create|list|revoke");
      if (action === "create") {
        only(more);
        const r = await tokenCreate(inst, tokenName(v.name as string | undefined));
        out(r, () => {
          print(`operator token ${r.name} (${r.id}); shown once, keep it now:`);
          print(r.token);
        });
        return 0;
      }
      if (v.name !== undefined) throw new UsageError("--name goes with operator token create");
      let r;
      if (action === "list") {
        only(more);
        r = await tokenList(inst);
      } else if (action === "revoke") {
        const [which, ...extra] = more;
        only(extra);
        r = await tokenRevoke(inst, which);
      } else
        throw new UsageError("operator token takes: create --name <name>, list, revoke <id|name>");
      const tokens = r;
      out(tokens, () => {
        for (const t of tokens.tokens) {
          const state = t.revokedAt
            ? `revoked ${t.revokedAt}`
            : `last used ${t.lastUsedAt ?? "never"}`;
          print(`${t.id}  ${t.name.padEnd(24)} ${state}`);
        }
      });
      return 0;
    }
    case "build-agents": {
      if (sub === "add") {
        only(rest);
        const r = await buildAgentAdd(
          inst,
          buildAgentName(v.name as string | undefined),
          buildAgentPlatforms(v.platform as string | undefined),
        );
        out(r, () => {
          print(
            `build agent ${r.name} (${r.id}), ${r.platforms.join(" and ")}; shown once, keep it now:`,
          );
          print(r.token);
        });
        return 0;
      }
      if (v.name !== undefined || v.platform !== undefined) {
        throw new UsageError("--name and --platform go with build-agents add");
      }
      let r;
      if (sub === "list") {
        only(rest);
        r = await buildAgentList(inst);
      } else if (sub === "revoke") {
        const [which, ...extra] = rest;
        only(extra);
        r = await buildAgentRevoke(inst, which);
      } else {
        throw new UsageError(
          "build-agents takes: add --name <name> [--platform ios,android], list, revoke <id|name>",
        );
      }
      const agents = r;
      out(agents, () => {
        for (const a of agents.agents) {
          const state = a.revokedAt
            ? `revoked ${a.revokedAt}`
            : `last seen ${a.lastSeenAt ?? "never"}`;
          print(`${a.id}  ${a.name.padEnd(24)} ${a.platforms.join(",").padEnd(12)} ${state}`);
        }
        if (agents.agents.length === 0) print("no build agent");
      });
      return 0;
    }
    case "org": {
      if (sub === "create") {
        only(rest);
        const o = await orgCreate(inst, {
          name: v.name as string | undefined,
          slug: v.slug as string | undefined,
          ownerEmail: v["owner-email"] as string | undefined,
        });
        out({ organization: o }, () => print(orgLine(o)));
        return 0;
      }
      if (sub === "list") {
        only(rest);
        const r = await orgList(inst, v.q as string | undefined);
        out(r, () => {
          for (const o of r.items) print(orgLine(o));
          if (r.items.length === 0) print("no organization");
        });
        return 0;
      }
      if (sub === "suspend" || sub === "resume") {
        const [slug, ...more] = rest;
        only(more);
        if (!slug) throw new UsageError(`org ${sub} takes an organization's slug`);
        if (sub === "resume" && v.reason !== undefined) {
          throw new UsageError("--reason goes with org suspend");
        }
        const o =
          sub === "suspend"
            ? await orgSuspend(inst, slug, v.reason as string | undefined)
            : await orgResume(inst, slug);
        out({ organization: o }, () => print(orgLine(o)));
        return 0;
      }
      if (sub === "export") {
        const [slug, ...more] = rest;
        only(more);
        if (!slug || !v.out) throw new UsageError("org export takes <slug> --out <dir>");
        const r = await orgExport(inst, slug, v.out as string, {
          progress: (e) => {
            if (process.stderr.isTTY && e.progress.total) {
              process.stderr.write(`\r${e.status} ${e.progress.done}/${e.progress.total}`);
            }
          },
        });
        if (process.stderr.isTTY) process.stderr.write("\n");
        out(r, () => {
          print(`export ${r.export.id}: ${r.path}`);
          print(`${r.bytes} bytes, sha256 ${r.sha256}; on the install until ${r.export.expiresAt}`);
        });
        return 0;
      }
      if (sub === "import") {
        const [archive, ...more] = rest;
        only(more);
        if (!archive) throw new UsageError("org import takes an archive (.tar)");
        const r = (await orgImport(inst, archive)) as {
          organization: { slug: string; name: string };
          users: { matched: number; created: number };
          rows: number;
          files: number;
          secretsToReenter: {
            table: string;
            eventSlug: string | null;
            kind: string;
            public: Record<string, unknown>;
          }[];
          exportId: string;
          movedTo: string | null;
        };
        out(r, () => {
          print(
            `imported ${r.organization.name} (${r.organization.slug}): ${r.rows} rows, ${r.files} files`,
          );
          print(`accounts: ${r.users.matched} matched by email, ${r.users.created} created`);
          for (const x of r.secretsToReenter) {
            // A payment account's belong to the organization, not to an event.
            const of =
              x.table === "payment_account_credentials"
                ? `of payment account ${String(x.public.name ?? "?")}`
                : `of event ${x.eventSlug ?? "?"}`;
            print(`to enter again: ${x.table} ${x.kind} ${of}`);
          }
          if (r.movedTo) {
            // The old install sends the apps it still serves here.
            print(
              `the old install's operator deletes it with: odeon org delete ${r.organization.slug} --export ${r.exportId} --moved-to ${r.movedTo}`,
            );
          }
        });
        return 0;
      }
      if (sub === "delete") {
        const [slug, ...more] = rest;
        only(more);
        if (!slug || !v.export)
          throw new UsageError("org delete takes <slug> --export <export id>");
        let confirm = v.confirm as string | undefined;
        if (confirm === undefined) {
          if (!process.stdin.isTTY) {
            throw new UsageError("org delete needs --confirm <slug> when not run in a terminal");
          }
          const rl = createInterface({ input: process.stdin, output: process.stderr });
          confirm = (
            await rl.question(
              `This deletes ${slug}, its data, files and members' accounts left without an organization. Type the slug to confirm: `,
            )
          ).trim();
          rl.close();
        }
        if (confirm !== slug) throw new UsageError("the confirmation does not match the slug");
        const o = await orgDelete(
          inst,
          slug,
          v.export as string,
          confirm,
          v["moved-to"] as string | undefined,
        );
        out({ organization: o }, () => print(orgLine(o)));
        return 0;
      }
      if (sub === "moved") {
        const [slug, ...more] = rest;
        only(more);
        if (!slug || v.to === undefined) {
          throw new UsageError("org moved takes <slug> --to <API address of the new install|none>");
        }
        const d = await orgMoved(inst, slug, v.to === "none" ? null : (v.to as string));
        out(d, () =>
          print(
            d.movedTo
              ? `the apps of ${d.slug}'s ${d.events} events go to ${d.movedTo} until ${d.movedUntil}`
              : `the apps of ${d.slug} are not sent anywhere`,
          ),
        );
        return 0;
      }
      if (sub === "deletion") {
        const [slug, ...more] = rest;
        only(more);
        if (!slug) throw new UsageError("org deletion takes an organization's slug");
        const d = await orgDeletion(inst, slug);
        out(d, () =>
          print(
            `${d.slug} ${d.status} (${d.step}): ${d.rowsDeleted} rows, ${d.filesDeleted} files, ${d.usersDeleted} accounts; requested ${d.requestedAt} by ${d.requestedBy} with export ${d.exportId}; apps ${d.movedTo ? `sent to ${d.movedTo} until ${d.movedUntil}` : "not sent anywhere"}`,
          ),
        );
        return 0;
      }
      if (sub === "support") {
        const [slug, ...more] = rest;
        only(more);
        if (!slug) throw new UsageError("org support takes an organization's slug");
        const r = await orgSupport(
          inst,
          slug,
          v.email as string | undefined,
          v.minutes as string | undefined,
        );
        out(r, () => print(`support access until ${r.expiresAt}: ${r.adminUrl}`));
        return 0;
      }
      throw new UsageError(
        "org takes: create, list, suspend, resume, export, import, delete, deletion, moved or support",
      );
    }
  }
}
