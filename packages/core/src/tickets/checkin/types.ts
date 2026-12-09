/** The check-in service: what it needs and what it answers. */
import type { Db } from "@openodeon/db";
import type {
  CheckInCounts,
  CheckInDeviceList,
  CheckInDeviceRecord,
  CheckInDuplicates,
  CheckInInvite,
  CheckInScanResult,
  CheckInSearch,
  CheckInSync,
} from "@openodeon/schema";
import type { CallerContext } from "../../access/context.ts";
import type { CoreBinding } from "../../binding.ts";
import type { SecretBox } from "../../secrets.ts";
import type { deviceSelf } from "./devices.ts";

/** What a scanner's token authenticated: its organization and device. */
export interface ScannerCaller {
  orgId: string;
  deviceId: string;
}

export interface CheckInDeps {
  db: Db;
  box: SecretBox;
  core: Pick<CoreBinding, "parseTicketSecret" | "decideCheckIn">;
  /** The server's public address: the pairing QR code names `{baseUrl}/v1`, an invite link is on it. */
  baseUrl: string;
  now?: () => number;
}

export interface CheckInService {
  /** The device of a request's `Authorization: Bearer odeon_cd_…`. */
  authenticate(header: string | undefined): Promise<ScannerCaller>;
  pair(input: unknown): Promise<{ token: string; device: ReturnType<typeof deviceSelf> }>;
  device(caller: ScannerCaller): Promise<ReturnType<typeof deviceSelf>>;
  sync(caller: ScannerCaller, q: { cursor?: string; locale?: string }): Promise<CheckInSync>;
  scan(
    caller: ScannerCaller,
    input: unknown,
    q?: { locale?: string; requestId?: string },
  ): Promise<CheckInScanResult>;
  upload(caller: ScannerCaller, input: unknown): Promise<UploadAnswer>;
  undo(
    caller: ScannerCaller,
    input: unknown,
    requestId?: string,
  ): Promise<UploadAnswer["results"][number]>;
  search(
    caller: ScannerCaller,
    q: { list?: string; q?: string; locale?: string },
  ): Promise<CheckInSearch>;
  counts(caller: ScannerCaller, listId: string): Promise<CheckInCounts>;

  createPairing(
    ctx: CallerContext,
    input: unknown,
  ): Promise<{ id: string; token: string; expiresAt: string; qr: string; link?: string }>;
  cancelPairing(ctx: CallerContext, id: string): Promise<void>;
  /** The edition's invites no device used, that still work, the newest first. */
  invites(ctx: CallerContext, editionId: unknown): Promise<{ items: CheckInInvite[] }>;
  devices(ctx: CallerContext, editionId: unknown): Promise<{ items: CheckInDeviceRecord[] }>;
  updateDevice(ctx: CallerContext, id: string, input: unknown): Promise<CheckInDeviceRecord>;
  revokeDevice(ctx: CallerContext, id: string): Promise<CheckInDeviceRecord>;
  overview(
    ctx: CallerContext,
    editionId: unknown,
  ): Promise<{ editionId: string; lists: CheckInDeviceList[] }>;
  listCounts(ctx: CallerContext, listId: string): Promise<CheckInCounts>;
  listSearch(
    ctx: CallerContext,
    listId: string,
    q: { q?: string; locale?: string },
  ): Promise<CheckInSearch>;
  scans(
    ctx: CallerContext,
    q: { edition?: string; list?: string; ticket?: string; limit?: string },
  ): Promise<{ items: ScanRecord[] }>;
  duplicates(
    ctx: CallerContext,
    q: { edition?: string; list?: string },
  ): Promise<CheckInDuplicates>;
  undoScan(ctx: CallerContext, scanId: string): Promise<ScanRecord>;
  admit(ctx: CallerContext, input: unknown, locale?: string): Promise<CheckInScanResult>;
  signingKeys(ctx: CallerContext, editionId: string): Promise<SigningKeysView>;
  rotateKey(ctx: CallerContext, editionId: string): Promise<SigningKeysView>;
}

export interface UploadAnswer {
  results: {
    kind: "scan" | "undo";
    nonce: string;
    result:
      | "recorded"
      | "repeat"
      | "unknown_ticket"
      | "unknown_list"
      | "undone"
      | "already_undone"
      | "not_found"
      | "too_late";
    scanId?: string;
  }[];
}

export interface SigningKeysView {
  editionId: string;
  activeKid?: number;
  keys: { kid: number; publicKey: string; createdAt: string }[];
}

export interface ScanRecord {
  id: string;
  listId: string;
  ticketId: string;
  orderId: string;
  orderCode: string;
  ticketTypeId: string;
  holderName?: string;
  deviceId?: string;
  device: string;
  scannedAt: string;
  receivedAt: string;
  offline: boolean;
  undoneAt?: string;
}
