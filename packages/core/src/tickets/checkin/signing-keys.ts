/**
 * An edition's ticket signing keys, for staff with `tickets:write`: reading them and rotating.
 *
 * Locks, in the order `rotateKey` takes them: the edition's `edition_signing_private_keys` row
 * `FOR UPDATE` first (none yet: `activeSigningKey` makes the first key), then the new
 * `edition_signing_keys` row, then the private key's row again (its `UPDATE`).
 */
import type { Db, Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../../access/context.ts";
import { ServiceError } from "../../errors.ts";
import type { SecretBox } from "../../secrets.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { runRead, runWrite } from "../../write/path.ts";
import { activeSigningKey, newKeyPair, signingKeyContext } from "../signing.ts";
import { staffEdition } from "./edition.ts";
import { opt } from "./shared.ts";
import type { CheckInService, SigningKeysView } from "./types.ts";

interface SigningKeyEnv {
  db: Db;
  box: SecretBox;
}

async function keysView(tx: Tx, editionId: string): Promise<SigningKeysView> {
  const keys = (
    await tx.execute(sql`SELECT kid, public_key, ${isoSql("created_at")} AS created_at
      FROM edition_signing_keys WHERE edition_id = ${editionId} ORDER BY kid`)
  ).rows as { kid: number; public_key: string; created_at: string }[];
  const [active] = (
    await tx.execute(
      sql`SELECT kid FROM edition_signing_private_keys WHERE edition_id = ${editionId}`,
    )
  ).rows as { kid: number }[];
  return {
    editionId,
    ...opt("activeKid", active?.kid),
    keys: keys.map((k) => ({
      kid: k.kid,
      publicKey: k.public_key,
      createdAt: trimInstant(k.created_at),
    })),
  };
}

async function signingKeys(
  { db }: SigningKeyEnv,
  ctx: CallerContext,
  editionId: string,
): Promise<SigningKeysView> {
  return runRead(
    db,
    ctx,
    async (tx) => keysView(tx, (await staffEdition(tx, editionId)).id),
    "tickets:write",
  );
}

async function rotateKey(
  { db, box }: SigningKeyEnv,
  ctx: CallerContext,
  editionId: string,
): Promise<SigningKeysView> {
  return runWrite(db, ctx, "tickets:write", async (w) => {
    const e = await staffEdition(w.tx, editionId);
    const [cur] = (
      await w.tx.execute(sql`SELECT kid FROM edition_signing_private_keys
        WHERE edition_id = ${e.id} FOR UPDATE`)
    ).rows as { kid: number }[];
    if (!cur) {
      // No key yet: the first, as the first sale would make it.
      await activeSigningKey(w.tx, box, ctx.orgId, { id: e.id, eventId: e.event_id });
    } else {
      const [next] = (
        await w.tx.execute(sql`SELECT max(kid) + 1 AS kid FROM edition_signing_keys
          WHERE edition_id = ${e.id}`)
      ).rows as { kid: number }[];
      if (next!.kid > 255) throw new ServiceError("signing_keys_exhausted", 409);
      const pair = newKeyPair();
      await w.tx.execute(sql`INSERT INTO edition_signing_keys (org_id, event_id, edition_id,
          kid, public_key)
        VALUES (${ctx.orgId}, ${e.event_id}, ${e.id}, ${next!.kid}, ${pair.publicKey})`);
      const sealed = box.seal(pair.privateKey, signingKeyContext(ctx.orgId, e.id));
      await w.tx.execute(sql`UPDATE edition_signing_private_keys SET kid = ${next!.kid},
          sealed = ${sealed}, key_id = ${box.keyId}, created_at = now()
        WHERE edition_id = ${e.id}`);
    }
    const view = await keysView(w.tx, e.id);
    w.audit({
      action: "tickets.signing_key_rotate",
      entityType: "edition",
      entityId: e.id,
      summary: { kid: view.activeKid ?? null },
    });
    return view;
  });
}

export function signingKeyOps(
  env: SigningKeyEnv,
): Pick<CheckInService, "signingKeys" | "rotateKey"> {
  return {
    signingKeys: (ctx, editionId) => signingKeys(env, ctx, editionId),
    rotateKey: (ctx, editionId) => rotateKey(env, ctx, editionId),
  };
}
