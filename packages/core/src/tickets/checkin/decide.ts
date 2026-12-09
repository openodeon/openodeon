/**
 * Deciding and recording an online scan, for a device (`scan`) and for staff (`admit`), inside the
 * caller's transaction.
 *
 * Locks, in the order `decide` takes them:
 *
 * 1. the ticket's row, `FOR KEY SHARE`;
 * 2. the transaction-scoped advisory lock of the pair `checkin:{ticket}:{list}`.
 *
 * `recordScan` then inserts under that lock; both are held until the caller's transaction ends.
 */
import type { Tx } from "@openodeon/db";
import type { CheckInScanResult } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CoreBinding } from "../../binding.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { defaultLocale, sessionViews } from "../orders.ts";
import { deviceLabel } from "./devices.ts";
import type { EditionRow } from "./edition.ts";
import { decideCheckIn, secretSeed, type Decided, type DecideInput } from "./decision.ts";
import { opt } from "./shared.ts";
import { readInfo, scanTicket, TICKET_INFO, type TicketInfo } from "./ticket-info.ts";

export async function keysOf(tx: Tx, editionId: string) {
  return (
    await tx.execute(sql`SELECT kid, public_key AS "publicKey" FROM edition_signing_keys
      WHERE edition_id = ${editionId} ORDER BY kid`)
  ).rows as { kid: number; publicKey: string }[];
}

export async function typesOfEdition(tx: Tx, editionId: string) {
  return (
    await tx.execute(sql`SELECT id, short_id, kind, scope, name, check_in_text
      FROM ticket_types WHERE edition_id = ${editionId} AND short_id IS NOT NULL
      ORDER BY short_id`)
  ).rows as {
    id: string;
    short_id: number;
    kind: "admission" | "addon";
    scope: "edition" | "days" | "session";
    name: Record<string, string>;
    check_in_text: Record<string, string> | null;
  }[];
}

/**
 * Decides `secret` on `list` with all the server knows, under the (ticket, list) lock, and
 * answers the ticket it names (when one does) with the decision.
 */
export async function decide(
  tx: Tx,
  core: Pick<CoreBinding, "parseTicketSecret" | "decideCheckIn">,
  o: DecideInput,
): Promise<{ decided: Decided; ticket: TicketInfo | null }> {
  const seed = secretSeed(core, o.secret);
  let ticket: TicketInfo | null = null;
  if (seed) {
    const [row] = (
      await tx.execute(sql`SELECT ${TICKET_INFO}
        FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
        JOIN orders o ON o.id = t.order_id
        LEFT JOIN sessions s ON s.id = t.session_id
        WHERE t.edition_id = ${o.edition.id} AND t.seed = ${seed}
        FOR KEY SHARE OF t`)
    ).rows as Record<string, unknown>[];
    ticket = row ? readInfo(row) : null;
  }
  let scans: { at: string; device: string }[] = [];
  let revokedOld = false;
  if (seed && !ticket) {
    // An earlier secret of a reissued ticket: on the revoked list, its scans the ticket's.
    const [old] = (
      await tx.execute(sql`SELECT 1 FROM ticket_revocations
        WHERE edition_id = ${o.edition.id} AND seed = ${seed} AND lifted_at IS NULL LIMIT 1`)
    ).rows;
    revokedOld = old !== undefined;
  }
  if (ticket) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(
      hashtextextended(${`checkin:${ticket.id}:${o.list.id}`}, 0))`);
    scans = (
      (
        await tx.execute(sql`SELECT ${isoSql("sc.scanned_at")} AS at, d.name, d.gate
          FROM checkin_scans sc LEFT JOIN checkin_devices d ON d.id = sc.device_id
          WHERE sc.ticket_id = ${ticket.id} AND sc.list_id = ${o.list.id}
            AND sc.undone_at IS NULL
          ORDER BY sc.scanned_at, sc.id`)
      ).rows as { at: string; name: string | null; gate: string | null }[]
    ).map((r) => ({ at: trimInstant(r.at), device: deviceLabel(r.name, r.gate) }));
  }
  const keys = await keysOf(tx, o.edition.id);
  const types = (await typesOfEdition(tx, o.edition.id)).map((t) => ({
    shortId: t.short_id,
    kind: t.kind,
  }));
  const decided = decideCheckIn(core, o, { seed, ticket, scans, revokedOld, keys, types });
  return { decided, ticket };
}

export async function recordScan(
  tx: Tx,
  o: {
    orgId: string;
    edition: EditionRow;
    listId: string;
    ticket: { id: string; seed: string };
    deviceId: string | null;
    nonce: string;
    at: string;
    offline: boolean;
  },
): Promise<string | null> {
  const [r] = (
    await tx.execute(sql`INSERT INTO checkin_scans (org_id, event_id, edition_id, list_id,
        ticket_id, seed, device_id, nonce, scanned_at, offline)
      VALUES (${o.orgId}, ${o.edition.event_id}, ${o.edition.id}, ${o.listId}, ${o.ticket.id},
        ${o.ticket.seed}, ${o.deviceId}, ${o.nonce}, ${o.at}::timestamptz, ${o.offline})
      ON CONFLICT (device_id, nonce) WHERE device_id IS NOT NULL DO NOTHING
      RETURNING id`)
  ).rows as { id: string }[];
  return r?.id ?? null;
}

export async function answer(
  tx: Tx,
  o: { edition: EditionRow; decided: Decided; ticket: TicketInfo | null; nonce: string },
  extra: { recorded: boolean; scanId?: string; withNames: boolean; locale?: string },
): Promise<CheckInScanResult> {
  const fallback = await defaultLocale(tx, o.edition.event_id);
  const locale = extra.locale ?? fallback;
  let sessionTitle: string | undefined;
  if (o.ticket?.session_id) {
    sessionTitle = (await sessionViews(tx, [o.ticket.session_id], locale, fallback)).get(
      o.ticket.session_id,
    )?.title;
  }
  return {
    outcome: o.decided.outcome,
    nonce: o.nonce,
    recorded: extra.recorded,
    ...opt("scanId", extra.scanId),
    ...opt("seed", o.decided.seed),
    ...(o.ticket
      ? {
          ticket: {
            ...scanTicket(o.ticket, extra.withNames, locale, fallback),
            ...opt("sessionTitle", sessionTitle),
          },
        }
      : {}),
    ...opt("firstScan", o.decided.firstScan),
    ...opt("scanCount", o.decided.scanCount),
  };
}
