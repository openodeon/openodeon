/**
 * Check-in (H1, H5 to H7): lists, the scanners paired with an edition (openodeon Scan), their
 * scans, sync and the staff's tools.
 *
 * Lists. A `checkin-lists` item admits the edition, a festival day or a session, of the types it
 * names or every admission type. A session gets its own list (`automatic`) when its sales are made
 * (`session-tickets`), so every session on sale has one without anyone creating it; an edition
 * gets one (`admits: edition`) once its sales are open and it publishes a pass or day ticket. A list's
 * window is the one staff set, else the server's default:
 *
 * - a session's: from its doors (`doorsAt`), else an hour before it starts, to an hour after it
 *   ends (`endsAt`, else its start plus its activities' durations, else its start plus three
 *   hours); none for a session without a start;
 * - a day's: the festival day, from its day start to the next (the core's own default);
 * - the edition's: none (the tickets' own validity bounds it).
 *
 * The default follows the session: moving it moves the window.
 *
 * Scanners. Staff make a single-use pairing code: shown as a QR code that holds the API address
 * and the code (5 minutes), or sent as an invite link to a page of this server that opens
 * openodeon Scan (48 hours, listed for staff until used, cancelled or lapsed). The device trades
 * it for a token of its own (`odeon_cd_…`, stored hashed), which checks in on that edition only. Its profile is chosen at pairing and stored on its row: a
 * `gate` device receives seeds and prior scans, never a name, address or order code; a `names`
 * device receives the tickets of its lists with their holder's name and order code, and searches.
 * A revoked device's next call answers 401 `device_revoked`, and it wipes what it holds; so does
 * one past `expiresAt`, which it also enforces offline.
 *
 * Scans. The server decides an online scan with the core's `decideCheckIn` over all it knows (the
 * ticket's record, its scans on the list, whether its seed is revoked) and records an `ok` as an
 * admission. Admission is unique per (ticket, list) online: the decision runs under a
 * transaction-scoped advisory lock of the pair, after reading the ticket `FOR KEY SHARE` (so a
 * booking being cancelled is decided after its cancellation, and a cancellation that checks for
 * scans after this admission). Offline admissions are uploaded and always kept, so two offline
 * devices that both admitted a ticket leave two scans, which the duplicate report lists. A scan's
 * nonce is the device's and unique per device: a repeat answers the first result and records
 * nothing again. A device undoes its own scans within 15 minutes; staff undo any. An undone scan
 * no longer counts. Scans belong to the ticket, not its secret, so the scans of an earlier secret
 * of a reissued ticket count for it.
 *
 * What a device sees is in CONTRACT.md ("Check-in").
 *
 * The operations are grouped by who calls them and each group's file states the locks its
 * transactions take: `scanner.ts` and `sync.ts` (a paired device), `staff-devices.ts`,
 * `staff-scans.ts` and `signing-keys.ts` (staff). `decide.ts` holds the one sequence both an online
 * scan and a staff admission run: the ticket `FOR KEY SHARE`, then the (ticket, list) advisory lock.
 */
import { withOrg } from "@openodeon/db";
import { countsOf, sharedCounts } from "./checkin/lists.ts";
import { scannerOps } from "./checkin/scanner.ts";
import { signingKeyOps } from "./checkin/signing-keys.ts";
import { staffDeviceOps } from "./checkin/staff-devices.ts";
import { staffScanOps } from "./checkin/staff-scans.ts";
import { syncOps } from "./checkin/sync.ts";
import type { CheckInDeps, CheckInService } from "./checkin/types.ts";

export { DEVICE_TOKEN_PREFIX, PAIRING_TOKEN_PREFIX } from "./checkin/devices.ts";
export {
  checkInListFilters,
  checkInListHooks,
  ensureEditionList,
  ensureSessionList,
  ticketCheckedIn,
} from "./checkin/resource.ts";
export type { CheckInService, ScannerCaller } from "./checkin/types.ts";

export function createCheckInService(deps: CheckInDeps): CheckInService {
  const { db, box, core } = deps;
  const now = deps.now ?? Date.now;
  const readCounts = sharedCounts((orgId, list) => withOrg(db, orgId, (tx) => countsOf(tx, list)));
  const serverBase = deps.baseUrl.replace(/\/+$/, "");
  return {
    ...scannerOps({ db, core, now, readCounts }),
    ...syncOps({ db, now }),
    ...staffDeviceOps({ db, now, serverBase }),
    ...staffScanOps({ db, core, now, readCounts }),
    ...signingKeyOps({ db, box }),
  };
}
