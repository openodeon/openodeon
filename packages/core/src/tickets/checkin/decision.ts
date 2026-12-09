/**
 * The decision of a scan from what the server holds, without a database: `decide.ts` reads the
 * facts under its locks and hands them here.
 *
 * The core decides (`decideCheckIn`): the signature, the list's window and what it admits, the
 * ticket's state, its revocation and the scans that stand. The server adds one rule: a secret the
 * core accepts whose ticket the server does not hold was never sold here, and is `unknown`.
 */
import type { CheckInOutcome } from "@openodeon/schema";
import type { CoreBinding } from "../../binding.ts";
import type { EditionRow } from "./edition.ts";
import { deviceList, type ListRow } from "./lists.ts";
import { opt } from "./shared.ts";
import type { TicketInfo } from "./ticket-info.ts";

export interface Decided {
  outcome: CheckInOutcome;
  seed?: string;
  typeShortId?: number;
  firstScan?: { at: string; device: string };
  scanCount?: number;
}

/** A scan to decide: the secret read, on a list of an edition, at `now`. */
export interface DecideInput {
  edition: EditionRow;
  list: ListRow;
  secret: string;
  now: number;
}

/** What the server holds about a scanned secret. */
export interface CheckInFacts {
  /** The seed the secret names, when it parses. */
  seed: string | null;
  /** The edition's ticket of that seed. */
  ticket: Pick<TicketInfo, "state" | "type_short_id" | "session_short_id" | "revoked"> | null;
  /** The ticket's scans on the list that stand, oldest first. */
  scans: { at: string; device: string }[];
  /** No ticket has the seed and it is on the revoked list: an earlier secret of a reissued ticket. */
  revokedOld: boolean;
  /** The edition's public keys. */
  keys: { kid: number; publicKey: string }[];
  /** The edition's ticket types that have a short id. */
  types: { shortId: number; kind: "admission" | "addon" }[];
}

/** The seed `secret` names, or null for one that does not parse. */
export function secretSeed(core: Pick<CoreBinding, "parseTicketSecret">, secret: string) {
  try {
    return (JSON.parse(core.parseTicketSecret(secret)) as { seed: string }).seed || null;
  } catch {
    return null;
  }
}

/** What `decideCheckIn` of the core reads for the scan `o` and `facts`. */
export function checkInInput(o: DecideInput, facts: CheckInFacts) {
  const list = deviceList(o.list);
  const { ticket, seed } = facts;
  return {
    secret: o.secret,
    now: new Date(o.now).toISOString(),
    edition: {
      id: o.edition.id,
      timeZone: o.edition.time_zone,
      ...opt("dayStartsAt", o.edition.day_starts_at),
      ...opt("startsOn", o.edition.starts_on),
    },
    keys: facts.keys,
    list: {
      admits: list.admits,
      ...opt("typeShortIds", list.typeShortIds),
      ...opt("validFrom", list.validFrom),
      ...opt("validUntil", list.validUntil),
    },
    ...(ticket
      ? {
          ticket: {
            state: ticket.state,
            typeShortId: ticket.type_short_id,
            ...opt("sessionShortId", ticket.session_short_id),
          },
        }
      : {}),
    scans: facts.scans,
    revoked: (ticket?.revoked || facts.revokedOld) && seed ? [seed] : [],
    types: facts.types,
  };
}

/** Decides the scan `o` with `facts`. */
export function decideCheckIn(
  core: Pick<CoreBinding, "decideCheckIn">,
  o: DecideInput,
  facts: CheckInFacts,
): Decided {
  const decided = JSON.parse(core.decideCheckIn(JSON.stringify(checkInInput(o, facts)))) as Decided;
  // A ticket the server does not hold, signed and of no revoked seed, was never sold here.
  if (decided.outcome === "ok" && !facts.ticket) return { ...decided, outcome: "unknown" };
  return decided;
}
