/**
 * Check-in (H1, H5 to H7): what a door admits, the scanners paired with an edition, and what they
 * send and receive.
 *
 * - `CheckInList` belongs to an edition: it admits the edition (`edition`), a festival day (`day`)
 *   or a session (`session`), of the types `ticketTypeIds` names or every admission type, inside
 *   a window `validFrom` to `validUntil` (absent: the server's default, see CONTRACT.md). A session
 *   that sells gets its own list (`automatic`), which staff edit and do not delete. `fastMode`
 *   lets its scanners decide on the device first and upload after.
 * - A scanner (openodeon Scan) pairs with one edition through a single-use code and gets a device
 *   token. Its profile is `gate` (no buyer data: seeds and prior scans only) or `names` (holders'
 *   names and order codes too, for search).
 * - A scan admits a ticket on a list (an `ok` decision) once per list online; offline admissions
 *   are uploaded and always kept, so the duplicate report finds two devices that both admitted.
 */
import { z } from "zod";
import { isoDate, utcInstant, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { TICKET_LIST_MAX } from "./tickets.ts";

export const CHECKIN_ADMITS = ["edition", "day", "session"] as const;
export type CheckInAdmits = (typeof CHECKIN_ADMITS)[number];

/** A scanner's profile: `gate` holds no buyer data, `names` holds holders' names and order codes. */
export const CHECKIN_PROFILES = ["gate", "names"] as const;
export type CheckInProfile = (typeof CHECKIN_PROFILES)[number];

/** What a scan answers (H4), as `decideCheckIn` of the core decides it. */
export const CHECKIN_OUTCOMES = [
  "ok",
  "already_used",
  "cancelled",
  "blocked",
  "revoked",
  "wrong_list",
  "not_yet_valid",
  "expired",
  "test",
  "unknown",
] as const;
export type CheckInOutcome = (typeof CHECKIN_OUTCOMES)[number];

/** How long after a scan its device may undo it. Staff in the admin undo any scan. */
export const CHECKIN_UNDO_MS = 15 * 60_000;
/** How long a pairing code shown as a QR code is good for. */
export const CHECKIN_PAIRING_MS = 5 * 60_000;
/** How long a pairing code sent as an invite link is good for. */
export const CHECKIN_INVITE_MS = 48 * 3600_000;
/** The path of an invite link's page on the server, before its token. */
export const CHECKIN_INVITE_PATH = "/scan/pair";
/** Days after its edition's end a paired device wipes what it holds and its token stops working. */
export const CHECKIN_DEVICE_EXPIRY_DAYS = 7;
/** The most items one upload holds. */
export const CHECKIN_UPLOAD_MAX = 500;

const nonce = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,64}$/)
  .describe("Made by the device before it asks: 16 to 64 base64url characters, unique per device.");
const deviceName = z.string().trim().min(1).max(100);

export const CheckInList = defineEntity({
  name: "CheckInList",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(z.string().trim().min(1).max(200).optional(), {
      kind: "text",
      label: msg("field.checkInList.name.label", "Name"),
      help: msg(
        "field.checkInList.name.help",
        "For your team, e.g. the door it is for. A session's own list is named after the session.",
      ),
    }),
    admits: field(named("CheckInAdmits", z.enum(CHECKIN_ADMITS)), {
      kind: "enum",
      label: msg("field.checkInList.admits.label", "Admits"),
      options: [
        { value: "edition", label: msg("enum.CheckInAdmits.edition", "The whole edition") },
        { value: "day", label: msg("enum.CheckInAdmits.day", "One day") },
        { value: "session", label: msg("enum.CheckInAdmits.session", "One session") },
      ],
    }),
    day: field(isoDate.optional(), {
      kind: "date",
      label: msg("field.checkInList.day.label", "Day"),
    }),
    sessionId: field(uuid.optional(), {
      kind: "relation",
      ref: "session",
      label: msg("field.checkInList.sessionId.label", "Session"),
    }),
    ticketTypeIds: field(z.array(uuid).min(1).max(TICKET_LIST_MAX).optional(), {
      kind: "relation",
      ref: "ticketType",
      label: msg("field.checkInList.ticketTypeIds.label", "Ticket types"),
      help: msg(
        "field.checkInList.ticketTypeIds.help",
        "Only these types. Leave empty for every admission type.",
      ),
    }),
    validFrom: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.checkInList.validFrom.label", "Opens"),
      help: msg(
        "field.checkInList.validFrom.help",
        "Leave empty for the default: a session's doors, else an hour before it starts; a day's start.",
      ),
    }),
    validUntil: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.checkInList.validUntil.label", "Closes"),
      help: msg(
        "field.checkInList.validUntil.help",
        "Leave empty for the default: an hour after a session ends; the next day's start.",
      ),
    }),
    fastMode: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.checkInList.fastMode.label", "Fast mode"),
      help: msg(
        "field.checkInList.fastMode.help",
        "Scanners decide on the phone first and upload after: faster, but a ticket shown at two doors at once can get in twice.",
      ),
    }),
    automatic: field(z.boolean().optional(), {
      kind: "boolean",
      readOnly: true,
      label: msg("field.checkInList.automatic.label", "The session's own list"),
    }),
  },
  refine: [
    { path: "day", check: (l) => (l.admits === "day") === (l.day !== undefined) },
    { path: "sessionId", check: (l) => (l.admits === "session") === (l.sessionId !== undefined) },
    {
      path: "ticketTypeIds",
      check: (l) => new Set(l.ticketTypeIds ?? []).size === (l.ticketTypeIds?.length ?? 0),
    },
    {
      path: "validUntil",
      check: (l) =>
        l.validFrom === undefined ||
        l.validUntil === undefined ||
        Date.parse(l.validUntil) > Date.parse(l.validFrom),
    },
  ],
});
export type CheckInList = z.infer<typeof CheckInList.schema>;

// ---------------------------------------------------------------------------------------------
// What a list admits, as the core's decision reads it

export const checkInAdmitsSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("edition") }),
    z.object({ kind: z.literal("day"), day: isoDate }),
    z.object({ kind: z.literal("session"), sessionShortId: z.int().min(0) }),
  ])
  .meta({ id: "CheckInListAdmits" });

/** A list as a scanner holds it: its window is the one in force, the server's default or staff's. */
export const checkInDeviceListSchema = z
  .object({
    id: uuid,
    name: z.string().optional(),
    automatic: z.boolean(),
    admits: checkInAdmitsSchema,
    sessionId: uuid.optional(),
    typeShortIds: z
      .array(z.int())
      .optional()
      .describe("Only these types; absent: every `admission` type."),
    validFrom: utcInstant.optional(),
    validUntil: utcInstant.optional(),
    fastMode: z.boolean(),
  })
  .meta({ id: "CheckInDeviceList" });
export type CheckInDeviceList = z.infer<typeof checkInDeviceListSchema>;

// ---------------------------------------------------------------------------------------------
// Pairing

export const checkInPairingCreateSchema = z
  .object({
    editionId: uuid,
    name: deviceName.describe("The device's name, shown at the door and in the duplicate report."),
    gate: deviceName.optional().describe("The gate or door it stands at."),
    profile: z.enum(CHECKIN_PROFILES),
    listIds: z
      .array(uuid)
      .max(TICKET_LIST_MAX)
      .optional()
      .describe("The lists it scans; absent or empty: the edition's active lists."),
    replaces: uuid
      .optional()
      .describe(
        "A pairing code this one replaces: it stops working at once unless a device used it.",
      ),
    invite: z
      .boolean()
      .optional()
      .describe(
        "true: a code to send as a link, good for 48 hours and listed until it is used, cancelled or lapsed. Otherwise a code to show as a QR code, good for 5 minutes.",
      ),
  })
  .meta({ id: "CheckInPairingCreate" });

export const checkInPairingSchema = z
  .object({
    id: uuid,
    token: z.string().describe("Single-use, `odeon_cp_…`. Never shown again."),
    expiresAt: utcInstant,
    qr: z
      .string()
      .describe(
        'The QR code\'s text: JSON `{ "openodeonScan": 1, "api": "<base URL of /v1>", "token": "<token>" }`.',
      ),
    link: z
      .string()
      .optional()
      .describe(
        "An invite's link, `<server>/scan/pair/<token>`: a page that opens openodeon Scan on the phone, which pairs. Never shown again.",
      ),
  })
  .meta({ id: "CheckInPairing" });

/** An invite no device used yet, as staff see it: never its token. */
export const checkInInviteSchema = z
  .object({
    id: uuid,
    name: z.string(),
    gate: z.string().optional(),
    profile: z.enum(CHECKIN_PROFILES),
    listIds: z.array(uuid),
    createdAt: utcInstant,
    expiresAt: utcInstant,
  })
  .meta({ id: "CheckInInvite" });
export type CheckInInvite = z.infer<typeof checkInInviteSchema>;

export const checkInPairSchema = z
  .object({
    token: z.string().max(200),
    platform: z.string().max(100).optional().describe("e.g. `ios 18.2`."),
    appVersion: z.string().max(50).optional(),
  })
  .meta({ id: "CheckInPair" });

export const checkInDeviceSelfSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    editionId: uuid,
    name: z.string(),
    gate: z.string().optional(),
    profile: z.enum(CHECKIN_PROFILES),
    listIds: z.array(uuid),
    expiresAt: utcInstant
      .optional()
      .describe(
        "When the device wipes what it holds, connection or not; absent for an edition without dates, whose devices count from their last sync.",
      ),
  })
  .meta({ id: "CheckInDeviceSelf" });

export const checkInPairedSchema = z
  .object({
    token: z.string().describe("The device token, `odeon_cd_…`: `Authorization: Bearer`."),
    device: checkInDeviceSelfSchema,
  })
  .meta({ id: "CheckInPaired" });

// ---------------------------------------------------------------------------------------------
// Scans

export const checkInScanInputSchema = z
  .object({
    secret: z.string().max(512).optional().describe("The QR code's text."),
    ticketId: uuid
      .optional()
      .describe("A ticket found by search (`names` devices): in place of `secret`."),
    listId: uuid,
    nonce,
    at: utcInstant
      .optional()
      .describe("When the device scanned it; the server decides at its own now."),
  })
  .refine((s) => (s.secret === undefined) !== (s.ticketId === undefined), {
    path: ["secret"],
  })
  .meta({ id: "CheckInScanInput" });

export const checkInPriorScanSchema = z
  .object({
    at: utcInstant,
    device: z.string().describe("The device's name and gate, or `admin`."),
  })
  .meta({ id: "CheckInPriorScan" });

export const checkInScanTicketSchema = z
  .object({
    id: uuid,
    typeShortId: z.int(),
    typeName: z.string(),
    checkInText: z.string().optional(),
    sessionId: uuid.optional(),
    sessionTitle: z.string().optional(),
    holderName: z.string().optional().describe("Only for a `names` device or staff."),
    orderCode: z.string().optional().describe("Only for a `names` device or staff."),
  })
  .meta({ id: "CheckInScanTicket" });

export const checkInScanResultSchema = z
  .object({
    outcome: z.enum(CHECKIN_OUTCOMES),
    nonce,
    recorded: z
      .boolean()
      .describe("An admission was recorded (by this request or the first with its nonce)."),
    scanId: uuid.optional(),
    seed: z.string().optional(),
    ticket: checkInScanTicketSchema.optional(),
    firstScan: checkInPriorScanSchema.optional(),
    scanCount: z.int().optional(),
  })
  .meta({ id: "CheckInScanResult" });
export type CheckInScanResult = z.infer<typeof checkInScanResultSchema>;

export const checkInUploadItemSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("scan"),
      nonce,
      listId: uuid,
      secret: z.string().max(512),
      at: utcInstant,
    }),
    z.object({
      kind: z.literal("undo"),
      nonce: nonce.describe("The nonce of the scan it undoes."),
      at: utcInstant,
    }),
  ])
  .meta({ id: "CheckInUploadItem" });

export const checkInUploadSchema = z
  .object({
    items: z.array(checkInUploadItemSchema).max(CHECKIN_UPLOAD_MAX),
    queued: z.int().min(0).optional().describe("What the device still holds to send after this."),
  })
  .meta({ id: "CheckInUpload" });

export const CHECKIN_UPLOAD_RESULTS = [
  "recorded",
  "repeat",
  "unknown_ticket",
  "unknown_list",
  "undone",
  "already_undone",
  "not_found",
  "too_late",
] as const;

export const checkInUploadResultSchema = z
  .object({
    results: z.array(
      z.object({
        kind: z.enum(["scan", "undo"]),
        nonce,
        result: z.enum(CHECKIN_UPLOAD_RESULTS),
        scanId: uuid.optional(),
      }),
    ),
  })
  .meta({ id: "CheckInUploadResult" });

export const checkInUndoSchema = z.object({ nonce }).meta({ id: "CheckInUndo" });

// ---------------------------------------------------------------------------------------------
// Sync

export const checkInSyncSchema = z
  .object({
    reset: z
      .boolean()
      .describe("The device drops the tickets and scans it holds before applying this answer."),
    cursor: z.string().describe("Sent as `cursor` next time."),
    more: z.boolean().describe("More changes wait: sync again at once with `cursor`."),
    device: checkInDeviceSelfSchema,
    edition: z.object({
      id: uuid,
      eventId: uuid,
      timeZone: z.string(),
      dayStartsAt: z.string().optional(),
      startsOn: isoDate.optional(),
      endsOn: isoDate.optional(),
      endsAt: utcInstant.optional().describe("The start of the day after its last."),
    }),
    keys: z.array(z.object({ kid: z.int(), publicKey: z.string() })),
    types: z.array(
      z.object({
        id: uuid,
        shortId: z.int(),
        kind: z.enum(["admission", "addon"]),
        scope: z.enum(["edition", "days", "session"]),
        name: z.string(),
        checkInText: z.string().optional(),
      }),
    ),
    sessions: z.array(
      z.object({
        id: uuid,
        shortId: z.int(),
        title: z.string().optional(),
        startsAt: utcInstant.optional(),
        endsAt: utcInstant.optional(),
        placeName: z.string().optional(),
        cancelled: z.boolean(),
      }),
    ),
    lists: z.array(checkInDeviceListSchema),
    revoked: z.array(z.string()).describe("Seeds added to the revoked list."),
    unrevoked: z.array(z.string()).describe("Seeds lifted from it."),
    tickets: z
      .array(
        z.object({
          id: uuid,
          seed: z.string(),
          previousSeeds: z.array(z.string()).optional(),
          state: z.enum(["valid", "cancelled", "blocked"]),
          typeShortId: z.int(),
          sessionShortId: z.int().optional(),
          holderName: z.string().optional(),
          orderCode: z.string(),
        }),
      )
      .optional()
      .describe("`names` devices only."),
    scannedTickets: z
      .array(z.object({ id: uuid, seeds: z.array(z.string()) }))
      .describe("The seeds of each ticket `scans` names, current first."),
    scans: z.array(
      z.object({
        id: uuid,
        ticketId: uuid,
        listId: uuid,
        at: utcInstant,
        device: z.string(),
        own: z.boolean().describe("Scanned by this device: it may undo it."),
        nonce: nonce.optional().describe("This device's own scans only."),
        undone: z.boolean(),
      }),
    ),
  })
  .meta({ id: "CheckInSync" });
export type CheckInSync = z.infer<typeof checkInSyncSchema>;

export const checkInSearchSchema = z
  .object({
    items: z.array(
      checkInScanTicketSchema.extend({
        state: z.enum(["valid", "cancelled", "blocked"]),
        scans: z.array(checkInPriorScanSchema),
      }),
    ),
  })
  .meta({ id: "CheckInSearch" });
export type CheckInSearch = z.infer<typeof checkInSearchSchema>;

export const checkInCountsSchema = z
  .object({
    listId: uuid,
    admitted: z.int(),
    expected: z.int().describe("Valid tickets the list admits."),
    types: z.array(
      z.object({ ticketTypeId: uuid, typeShortId: z.int(), admitted: z.int(), expected: z.int() }),
    ),
  })
  .meta({ id: "CheckInCounts" });
export type CheckInCounts = z.infer<typeof checkInCountsSchema>;

// ---------------------------------------------------------------------------------------------
// Staff

export const checkInDeviceRecordSchema = z
  .object({
    id: uuid,
    editionId: uuid,
    name: z.string(),
    gate: z.string().optional(),
    profile: z.enum(CHECKIN_PROFILES),
    listIds: z.array(uuid),
    platform: z.string().optional(),
    appVersion: z.string().optional(),
    queued: z.int().optional().describe("What it said it still had to upload, at its last upload."),
    createdAt: utcInstant,
    lastSeenAt: utcInstant.optional(),
    lastSyncAt: utcInstant.optional(),
    revokedAt: utcInstant.optional(),
    expiresAt: utcInstant.optional(),
  })
  .meta({ id: "CheckInDevice" });
export type CheckInDeviceRecord = z.infer<typeof checkInDeviceRecordSchema>;

export const checkInDeviceUpdateSchema = z
  .object({
    name: deviceName.optional(),
    gate: deviceName.nullable().optional(),
    profile: z.enum(CHECKIN_PROFILES).optional(),
    listIds: z.array(uuid).max(TICKET_LIST_MAX).optional(),
  })
  .meta({ id: "CheckInDeviceUpdate" });

export const checkInScanRecordSchema = z
  .object({
    id: uuid,
    listId: uuid,
    ticketId: uuid,
    orderId: uuid,
    orderCode: z.string(),
    ticketTypeId: uuid,
    holderName: z.string().optional(),
    deviceId: uuid.optional(),
    device: z.string(),
    scannedAt: utcInstant,
    receivedAt: utcInstant,
    offline: z.boolean(),
    undoneAt: utcInstant.optional(),
  })
  .meta({ id: "CheckInScan" });

export const checkInDuplicatesSchema = z
  .object({
    items: z.array(
      z.object({
        ticketId: uuid,
        listId: uuid,
        orderId: uuid,
        orderCode: z.string(),
        ticketTypeId: uuid,
        holderName: z.string().optional(),
        scans: z.array(checkInScanRecordSchema),
      }),
    ),
  })
  .meta({ id: "CheckInDuplicates" });
export type CheckInDuplicates = z.infer<typeof checkInDuplicatesSchema>;

export const checkInAdmitSchema = z
  .object({ listId: uuid, ticketId: uuid })
  .meta({ id: "CheckInAdmit" });

export const checkInOverviewSchema = z
  .object({
    editionId: uuid,
    lists: z.array(checkInDeviceListSchema),
  })
  .meta({ id: "CheckInOverview" });

export const signingKeysSchema = z
  .object({
    editionId: uuid,
    activeKid: z.int().optional(),
    keys: z.array(z.object({ kid: z.int(), publicKey: z.string(), createdAt: utcInstant })),
  })
  .meta({ id: "SigningKeys" });
