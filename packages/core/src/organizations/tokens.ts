/**
 * Operator tokens: the machine credential of the operator API. `odeon operator token
 * create` issues one with owner rights (`odeon_op_` and 43 url-safe characters, shown once) and
 * stores its sha256 in `operator_tokens`; the server only reads them and records when each was
 * last used. Modelled on build agent tokens.
 */
import { createHash } from "node:crypto";
import type { Db } from "@openodeon/db";
import { sql } from "drizzle-orm";

export const OPERATOR_TOKEN_PREFIX = "odeon_op_";
export const OPERATOR_TOKEN = /^odeon_op_[A-Za-z0-9_-]{43}$/;

/** How stale `last_used_at` may get before a call writes it again. */
const LAST_USED_RESOLUTION_S = 60;

export const operatorTokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export interface OperatorToken {
  id: string;
  name: string;
}

/**
 * The live token a bearer value is, or null. Records the use, at most once a minute per token, so
 * a busy console does not write on every call.
 */
export async function verifyOperatorToken(db: Db, token: string): Promise<OperatorToken | null> {
  if (!OPERATOR_TOKEN.test(token)) return null;
  const hash = operatorTokenHash(token);
  const [row] = (
    await db.execute(sql`SELECT id, name,
        last_used_at IS NULL OR last_used_at < now() - make_interval(secs => ${LAST_USED_RESOLUTION_S}) AS stale
      FROM operator_tokens WHERE token_hash = ${hash} AND revoked_at IS NULL`)
  ).rows as { id: string; name: string; stale: boolean }[];
  if (!row) return null;
  if (row.stale) {
    await db.execute(sql`UPDATE operator_tokens SET last_used_at = now() WHERE id = ${row.id}`);
  }
  return { id: row.id, name: row.name };
}
