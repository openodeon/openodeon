/**
 * An edition's signing keys and the signed secret of each ticket it sells (H2).
 *
 * An edition has Ed25519 key pairs, each with a `kid` (a byte, from 1). Their public halves are in
 * `edition_signing_keys`, unsealed and exported with the organization, so tickets sold under an
 * older key stay verifiable. Only the active private key is kept, sealed with the organization
 * and the edition as additional data, in `edition_signing_private_keys`, which exports leave out.
 * The first ticket of an edition makes its first key; an edition whose private key does not open
 * (imported from another install, or sealed under a key the ring dropped) gets a new one with the
 * next `kid` when it next sells.
 *
 * A ticket's secret names its edition's key, its type's short id, a random seed, whether it is a
 * test, and its scope:
 *
 * - `session`: the session's short id;
 * - `days`: the offset of its first day from the edition's first day, and a mask of its days;
 * - `edition`: valid from the start of the edition's first festival day to the start of the day
 *   after its last (`dayStartsAt` in its time zone). An edition without dates (a venue's) has no
 *   end: its edition tickets are valid from the moment they are issued to the largest instant the
 *   format holds (`VALID_UNTIL_OPEN`, 2106), and the scanner's check-in list bounds admission.
 */
import { generateKeyPairSync } from "node:crypto";
import type { Tx } from "@openodeon/db";
import { dayStart, nextDate } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import type { SecretBox } from "../secrets.ts";

/** The `validUntil` of an edition ticket of an edition without dates: u32's largest. */
export const VALID_UNTIL_OPEN = 0xffff_ffff;

/** The additional data an edition's private key is sealed with. */
export const signingKeyContext = (orgId: string, editionId: string) =>
  `ticket-signing:${orgId}:${editionId}`;

export interface SigningKey {
  kid: number;
  /** The Ed25519 seed, base64url (a JWK's `d`). */
  privateKey: string;
}

export interface TicketSigner {
  box: SecretBox;
  core: Pick<CoreBinding, "encodeTicketSecret">;
}

/** A fresh Ed25519 key pair, both halves base64url (a JWK's `d` and `x`). */
export function newKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" }) as { d: string; x: string };
  return { privateKey: jwk.d, publicKey: jwk.x };
}

/**
 * The edition's active key, made when it has none or when its own does not open. Two
 * transactions making the first key at once agree on one: the second finds the first's.
 */
export async function activeSigningKey(
  tx: Tx,
  box: SecretBox,
  orgId: string,
  edition: { id: string; eventId: string },
): Promise<SigningKey> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [row] = (
      await tx.execute(sql`SELECT kid, sealed FROM edition_signing_private_keys
        WHERE edition_id = ${edition.id}`)
    ).rows as { kid: number; sealed: string }[];
    if (row) {
      const opened = box.open(row.sealed, signingKeyContext(orgId, edition.id));
      if (opened !== null) return { kid: row.kid, privateKey: opened };
    }
    const [next] = (
      await tx.execute(sql`SELECT coalesce(max(kid), 0) + 1 AS kid FROM edition_signing_keys
        WHERE edition_id = ${edition.id}`)
    ).rows as { kid: number }[];
    const kid = next!.kid;
    if (kid > 255) throw new ServiceError("signing_keys_exhausted", 409);
    const pair = newKeyPair();
    const inserted = await tx.execute(sql`INSERT INTO edition_signing_keys (org_id, event_id,
        edition_id, kid, public_key)
      VALUES (${orgId}, ${edition.eventId}, ${edition.id}, ${kid}, ${pair.publicKey})
      ON CONFLICT DO NOTHING`);
    if (!inserted.rowCount) continue;
    const sealed = box.seal(pair.privateKey, signingKeyContext(orgId, edition.id));
    const r = row
      ? await tx.execute(sql`UPDATE edition_signing_private_keys SET kid = ${kid},
          sealed = ${sealed}, key_id = ${box.keyId}, created_at = now()
          WHERE edition_id = ${edition.id} AND kid = ${row.kid}`)
      : await tx.execute(sql`INSERT INTO edition_signing_private_keys (org_id, edition_id, kid,
            sealed, key_id)
          VALUES (${orgId}, ${edition.id}, ${kid}, ${sealed}, ${box.keyId})
          ON CONFLICT DO NOTHING`);
    if (r.rowCount) return { kid, privateKey: pair.privateKey };
  }
  throw new ServiceError("signing_key_unavailable", 409);
}

/** An edition as a ticket's scope reads it. */
export interface SigningEdition {
  id: string;
  startsOn: string | null;
  endsOn: string | null;
  timeZone: string;
  dayStartsAt: string | null;
}

/** What a ticket's secret says it admits to. */
export type SecretScope =
  | { kind: "edition"; validFrom: number; validUntil: number }
  | { kind: "days"; editionDayOffset: number; dayMask: number }
  | { kind: "session"; sessionShortId: number };

/** Whole days from `a` to `b` (`YYYY-MM-DD`). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * The scope of a ticket of a type of `scope` (its `days`, its session's short id) in `edition`,
 * issued at `now`.
 */
export function secretScope(
  type: { scope: "edition" | "days" | "session"; days: readonly string[] },
  sessionShortId: number | null,
  edition: SigningEdition,
  now: number,
): SecretScope {
  if (type.scope === "session") {
    if (sessionShortId === null) throw new ServiceError("session_required", 422);
    return { kind: "session", sessionShortId };
  }
  if (type.scope === "days") {
    if (!edition.startsOn || !type.days.length) {
      throw new ServiceError("edition_dates_required", 409);
    }
    const days = [...type.days].sort();
    const offset = daysBetween(edition.startsOn, days[0]!);
    if (offset < 0 || offset > 0xffff) throw new ServiceError("ticket_days_outside_edition", 409);
    let mask = 0;
    for (const d of days) {
      const bit = daysBetween(days[0]!, d);
      if (bit > 31) throw new ServiceError("ticket_days_outside_edition", 409);
      mask = (mask | (1 << bit)) >>> 0;
    }
    return { kind: "days", editionDayOffset: offset, dayMask: mask };
  }
  if (!edition.startsOn) {
    return { kind: "edition", validFrom: Math.floor(now / 1000), validUntil: VALID_UNTIL_OPEN };
  }
  const startsAt = edition.dayStartsAt ?? "00:00";
  const from = dayStart(edition.startsOn, edition.timeZone, startsAt);
  const until = dayStart(nextDate(edition.endsOn ?? edition.startsOn), edition.timeZone, startsAt);
  return {
    kind: "edition",
    validFrom: Math.floor(from / 1000),
    validUntil: Math.floor(until / 1000),
  };
}

/** A ticket's signed secret: what its QR code holds. */
export function signTicket(
  signer: TicketSigner,
  key: SigningKey,
  editionId: string,
  ticket: { seed: string; typeShortId: number; test: boolean; scope: SecretScope },
): string {
  return signer.core.encodeTicketSecret(
    key.privateKey,
    editionId,
    JSON.stringify({
      kid: key.kid,
      ...(ticket.test ? { test: true } : {}),
      seed: ticket.seed,
      typeShortId: ticket.typeShortId,
      scope: ticket.scope,
    }),
  );
}
