/**
 * `odeon build-agents add --name <name> [--platform ios,android] | list | revoke <id|name>`: the
 * credential of the machines that build the install's native apps (apps/build-agent). A token is
 * `odeon_ba_` and 43 url-safe characters, printed once; `build_agents` keeps its sha256.
 *
 * The operator's, and nobody else's: the agent that holds a token is handed the store
 * credentials and signing keys of every organization's real builds. So issuing or revoking one
 * appends an entry to every organization's log, in the same transaction. Agents are revoked,
 * never deleted: builds keep naming the one that built them.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import { auditLines, postgresReady } from "./admin.ts";

export const BUILD_AGENT_TOKEN_PREFIX = "odeon_ba_";
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
const PLATFORMS = ["ios", "android"] as const;

export interface BuildAgentRow {
  id: string;
  name: string;
  platforms: string[];
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export function buildAgentName(name: string | undefined): string {
  if (!name || !NAME.test(name)) {
    throw new UsageError(
      "build-agents add takes --name <name>: up to 64 letters, digits, spaces, dots, dashes and underscores",
    );
  }
  return name;
}

/** The platforms of `--platform`, both when absent; each once, in the order ios, android. */
export function buildAgentPlatforms(value: string | undefined): string[] {
  if (value === undefined) return [...PLATFORMS];
  const given = value.split(",").map((p) => p.trim());
  if (!given.length || !given.every((p) => (PLATFORMS as readonly string[]).includes(p))) {
    throw new UsageError("--platform takes ios, android or ios,android");
  }
  return PLATFORMS.filter((p) => given.includes(p));
}

export function buildAgentAddSql(inst: Install, name: string, platforms: string[]) {
  const token = BUILD_AGENT_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  const id = randomUUID();
  const audit = auditLines(inst, "operator.build_agent_add", {
    command: "build-agents add",
    agentId: id,
    name,
    platforms,
  });
  const sql = `BEGIN;
INSERT INTO build_agents (id, name, token_hash, platforms)
  VALUES (:'id', :'name', :'hash', string_to_array(:'platforms', ','));
${audit.sql}
COMMIT;`;
  return {
    token,
    id,
    sql,
    vars: { id, name, hash, platforms: platforms.join(","), ...audit.vars },
  };
}

const LIST_SQL = `SELECT coalesce(json_agg(json_build_object('id', id, 'name', name,
  'platforms', platforms, 'createdAt', created_at, 'lastSeenAt', last_seen_at,
  'revokedAt', revoked_at) ORDER BY created_at, id), '[]') FROM build_agents`;

export async function buildAgentList(inst: Install): Promise<{ agents: BuildAgentRow[] }> {
  await postgresReady(inst);
  return { agents: JSON.parse(await inst.psql(LIST_SQL)) as BuildAgentRow[] };
}

export async function buildAgentAdd(inst: Install, name: string, platforms: string[]) {
  await postgresReady(inst);
  const { token, id, sql, vars } = buildAgentAddSql(inst, name, platforms);
  await inst.psql(sql, vars);
  return { id, name, platforms, token };
}

/** The live agent an id or a name names; a name two live agents share is ambiguous. */
export function pickBuildAgent(agents: BuildAgentRow[], which: string): BuildAgentRow {
  const live = agents.filter((a) => a.revokedAt === null && (a.id === which || a.name === which));
  if (live.length === 0) throw new CliError("agent_not_found", `no live build agent ${which}`);
  if (live.length > 1) {
    throw new CliError("agent_ambiguous", `several live agents are named ${which}: give its id`);
  }
  return live[0]!;
}

export async function buildAgentRevoke(inst: Install, which: string | undefined) {
  if (!which) throw new UsageError("build-agents revoke takes an agent's id or name");
  const a = pickBuildAgent((await buildAgentList(inst)).agents, which);
  const audit = auditLines(inst, "operator.build_agent_revoke", {
    command: "build-agents revoke",
    agentId: a.id,
    name: a.name,
  });
  await inst.psql(
    `BEGIN;
UPDATE build_agents SET revoked_at = now() WHERE id = :'id' AND revoked_at IS NULL;
${audit.sql}
COMMIT;`,
    { id: a.id, ...audit.vars },
  );
  return buildAgentList(inst);
}
