/**
 * `odeon operator token create --name <name> | list | revoke <id|name>`: the machine
 * credential of the operator API (`/v1/instance`). A token is `odeon_op_` and 43 url-safe
 * characters, printed once; `operator_tokens` keeps its sha256. Written with owner rights through
 * the postgres container: the server's role only reads tokens and records when each was last used.
 *
 * A token acts in every organization, so issuing or revoking one appends an entry to every
 * organization's log, in the same transaction.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import { auditLines, postgresReady } from "./admin.ts";

export const OPERATOR_TOKEN_PREFIX = "odeon_op_";
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;

export interface OperatorToken {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** A new token: the prefix and 32 random bytes in base64url (43 characters), and its sha256. */
export function newOperatorToken(): { token: string; hash: string } {
  const token = OPERATOR_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

export function tokenName(name: string | undefined): string {
  if (!name || !NAME.test(name)) {
    throw new UsageError(
      "operator token create takes --name <name>: up to 64 letters, digits, spaces, dots, dashes and underscores",
    );
  }
  return name;
}

export function tokenCreateSql(inst: Install, name: string) {
  const { token, hash } = newOperatorToken();
  const id = randomUUID();
  const audit = auditLines(inst, "operator.token_create", {
    command: "operator token create",
    tokenId: id,
    name,
  });
  const sql = `BEGIN;
INSERT INTO operator_tokens (id, name, token_hash) VALUES (:'id', :'name', :'hash');
${audit.sql}
COMMIT;`;
  return { token, id, sql, vars: { id, name, hash, ...audit.vars } };
}

const LIST_SQL = `SELECT coalesce(json_agg(json_build_object('id', id, 'name', name,
  'createdAt', created_at, 'lastUsedAt', last_used_at, 'revokedAt', revoked_at)
  ORDER BY created_at, id), '[]') FROM operator_tokens`;

export async function tokenList(inst: Install): Promise<{ tokens: OperatorToken[] }> {
  await postgresReady(inst);
  return { tokens: JSON.parse(await inst.psql(LIST_SQL)) as OperatorToken[] };
}

export async function tokenCreate(inst: Install, name: string) {
  await postgresReady(inst);
  const { token, id, sql, vars } = tokenCreateSql(inst, name);
  await inst.psql(sql, vars);
  return { id, name, token };
}

/** The live token an id or a name names; a name two live tokens share is ambiguous. */
export function pickToken(tokens: OperatorToken[], which: string): OperatorToken {
  const live = tokens.filter((t) => t.revokedAt === null && (t.id === which || t.name === which));
  if (live.length === 0) throw new CliError("token_not_found", `no live operator token ${which}`);
  if (live.length > 1) {
    throw new CliError("token_ambiguous", `several live tokens are named ${which}: give its id`);
  }
  return live[0]!;
}

export async function tokenRevoke(inst: Install, which: string | undefined) {
  if (!which) throw new UsageError("operator token revoke takes a token's id or name");
  const t = pickToken((await tokenList(inst)).tokens, which);
  const audit = auditLines(inst, "operator.token_revoke", {
    command: "operator token revoke",
    tokenId: t.id,
    name: t.name,
  });
  await inst.psql(
    `BEGIN;
UPDATE operator_tokens SET revoked_at = now() WHERE id = :'id' AND revoked_at IS NULL;
${audit.sql}
COMMIT;`,
    { id: t.id, ...audit.vars },
  );
  return tokenList(inst);
}
