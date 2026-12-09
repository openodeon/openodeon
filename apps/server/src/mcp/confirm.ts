/**
 * Confirmation tokens. A tool whose operation has `confirm: true` (publish, unpublish,
 * schedule, the publication of many items, delete, applying an import, deleting unused media,
 * glossary and override deletes, publishing, unpublishing and rolling back a site) takes two calls:
 *
 * 1. Without `confirmationToken`: nothing changes. The affected items are read by the operation's
 *    own `preview` and returned with a token valid for `CONFIRM_TTL_MS`. A row of
 *    `mcp_confirmations` binds the token (stored as its sha256) to the user, the OAuth client, the
 *    organization, the tool, the exact arguments (sha256 of their canonical JSON) and the state
 *    the preview showed.
 * 2. With the token and the same arguments: the row is checked and used up, the affected items are
 *    read again, and the change applies only if they are unchanged (`confirmation_stale`
 *    otherwise). A resource write also gets the previewed `updatedAt` as `ifMatch`, so a change
 *    between that check and the write fails with `version_mismatch` instead of being overwritten.
 */
import { createHash, randomBytes } from "node:crypto";
import { ServiceError, valueHash, type CallerContext, type Preview } from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { and, eq, lt, sql } from "drizzle-orm";
import { operationOfTool, type McpTool, type ToolServices } from "./tools.ts";

export const CONFIRM_TTL_MS = 5 * 60 * 1000;

/**
 * Reads what a confirmed tool would change: its operation's preview, or the arguments for an
 * operation confirmed in the catalog without a preview of its own.
 */
export async function previewOf(
  deps: ToolServices,
  tool: McpTool,
  ctx: CallerContext,
  args: Record<string, unknown>,
): Promise<Preview> {
  const op = operationOfTool(tool);
  if (op.preview) return op.preview(deps, ctx, args, tool.name);
  return { preview: { action: tool.name, arguments: args }, state: valueHash(null), apply: args };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface Binding {
  ctx: CallerContext;
  clientId: string;
  tool: string;
  args: Record<string, unknown>;
}

/** Stores a new token for a preview and returns it with its expiry. */
export async function issueConfirmation(
  db: ToolServices["db"],
  b: Binding,
  state: string,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + CONFIRM_TTL_MS);
  await withOrg(db, b.ctx.orgId, async (tx) => {
    await tx
      .delete(schema.mcpConfirmations)
      .where(lt(schema.mcpConfirmations.expiresAt, sql`now() - interval '1 hour'`));
    await tx.insert(schema.mcpConfirmations).values({
      orgId: b.ctx.orgId,
      tokenHash: sha256(token),
      userId: b.ctx.userId!,
      clientId: b.clientId,
      tool: b.tool,
      argsHash: valueHash(b.args),
      stateHash: state,
      expiresAt,
    });
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

/**
 * Uses up a token for exactly this binding and returns the state its preview showed. Throws
 * `confirmation_invalid` (unknown, or issued to another user, client, tool or arguments: such a
 * token is not used up), `confirmation_used` or `confirmation_expired`.
 */
export async function redeemConfirmation(
  db: ToolServices["db"],
  b: Binding,
  token: string,
): Promise<string> {
  return withOrg(db, b.ctx.orgId, async (tx) => {
    const c = schema.mcpConfirmations;
    const [row] = await tx
      .select()
      .from(c)
      .where(and(eq(c.orgId, b.ctx.orgId), eq(c.tokenHash, sha256(token))))
      .for("update")
      .limit(1);
    if (
      !row ||
      row.userId !== b.ctx.userId ||
      row.clientId !== b.clientId ||
      row.tool !== b.tool ||
      row.argsHash !== valueHash(b.args)
    ) {
      throw new ServiceError("confirmation_invalid", 409);
    }
    if (row.usedAt) throw new ServiceError("confirmation_used", 409);
    if (row.expiresAt.getTime() <= Date.now()) throw new ServiceError("confirmation_expired", 409);
    await tx
      .update(c)
      .set({ usedAt: new Date() })
      .where(and(eq(c.orgId, row.orgId), eq(c.tokenHash, row.tokenHash)));
    return row.stateHash;
  });
}
