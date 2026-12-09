/**
 * Check-in (`@openodeon/core`'s `CheckInService`): openodeon Scan's protocol and the staff's
 * tools. Routes written by hand, which no MCP tool reaches (K5); every answer is
 * `Cache-Control: private, no-store`.
 *
 * openodeon Scan. `POST /checkin/pair` is public (the pairing code is its key); every other call
 * carries the device's token (`Authorization: Bearer odeon_cd_...`), accepted nowhere else:
 *
 *   POST /v1/checkin/pair                            a pairing code for a device token
 *   GET  /v1/checkin/device                          the device as the server holds it
 *   GET  /v1/checkin/device/sync?cursor=&locale=     what changed since the cursor
 *   POST /v1/checkin/device/scans                    decide and record one scan online
 *   POST /v1/checkin/device/uploads                  offline scans and undos
 *   POST /v1/checkin/device/undo                     undo one of its scans online
 *   GET  /v1/checkin/device/search?list=&q=          tickets by name or order code (`names`)
 *   GET  /v1/checkin/device/lists/{id}/counts        admitted and expected, per type
 *
 * Staff:
 *
 *   GET  /v1/checkin/overview?edition=               lists with the windows in force   checkin:scan
 *   GET  /v1/checkin/lists/{id}/counts               admitted and expected, per type   checkin:scan
 *   GET  /v1/checkin/lists/{id}/search?q=            tickets to check in by hand       checkin:scan
 *   POST /v1/checkin/pairings                        a pairing code (QR or invite link) checkin:scan
 *   GET  /v1/checkin/pairings?edition=               the invites not used yet          checkin:scan
 *   DELETE /v1/checkin/pairings/{id}                 an unused code cancelled          checkin:scan
 *   GET  /v1/checkin/devices?edition=                the edition's devices             checkin:scan
 *   PATCH /v1/checkin/devices/{id}                   name, gate, profile, lists        checkin:scan
 *   POST /v1/checkin/devices/{id}/revoke             the device wipes at next contact  checkin:scan
 *   GET  /v1/checkin/scans?edition=&list=&ticket=    scans, newest first               checkin:scan
 *   POST /v1/checkin/scans/{id}/undo                 undo any scan                     checkin:scan
 *   POST /v1/checkin/admit                           check a ticket in from the admin  checkin:scan
 *   GET  /v1/checkin/duplicates?edition=&list=       tickets admitted twice (H7)       checkin:scan
 *   GET  /v1/editions/{id}/signing-keys              the edition's public keys         tickets:write
 *   POST /v1/editions/{id}/signing-keys/rotate       a new active key                  tickets:write
 *
 * A `names` profile needs `orders:read` too, where a pairing or a change gives it. Holders' names
 * in the scans and the duplicate report are shown to members holding `orders:read`.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { type ScannerCaller } from "@openodeon/core";
import {
  CHECKIN_UNDO_MS,
  CHECKIN_UPLOAD_MAX,
  checkInAdmitSchema,
  checkInCountsSchema,
  checkInDeviceRecordSchema,
  checkInDeviceSelfSchema,
  checkInDeviceUpdateSchema,
  checkInDuplicatesSchema,
  checkInOverviewSchema,
  checkInPairedSchema,
  checkInInviteSchema,
  checkInPairingCreateSchema,
  checkInPairingSchema,
  checkInPairSchema,
  checkInScanInputSchema,
  checkInScanRecordSchema,
  checkInScanResultSchema,
  checkInSearchSchema,
  checkInSyncSchema,
  checkInUndoSchema,
  checkInUploadResultSchema,
  checkInUploadSchema,
  signingKeysSchema,
} from "@openodeon/schema";
import type { Context, MiddlewareHandler } from "hono";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { callerOf } from "./org.ts";

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
const body = <T extends z.ZodType>(s: T) => ({
  required: true,
  content: { "application/json": { schema: s } },
});
const idParam = z.object({ id: z.string() });
const editionQuery = z.object({ edition: z.string().describe("The edition (uuid).") });
const localeQuery = z.object({
  locale: z.string().max(35).optional().describe("Names in this locale, else the event's default."),
});

const DEVICE =
  "Authenticated with the device's token (`Authorization: Bearer odeon_cd_...`). 401 `device_unauthorized` for a token the server does not know, `device_revoked` once staff revoked the device, `device_expired` a week after its edition ended: the device wipes what it holds and pairs again. 503 `organization_suspended`. It works while the event lacks the `tickets` product.";

/** Authenticates the device of the request's token: the gate's check of `scanner`. */
export function scannerAuthenticator(deps: Pick<Container, "checkIn">): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    c.set("scanner", await deps.checkIn.authenticate(c.req.header("authorization")));
    await next();
  };
}

export function checkInRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "checkIn">) {
  const scanner = (c: Context<V1Env>): ScannerCaller => c.get("scanner")!;
  for (const path of ["/checkin/*", "/editions/:id/signing-keys", "/editions/:id/signing-keys/*"]) {
    app.use(path, async (c, next) => {
      await next();
      c.res.headers.set("cache-control", "private, no-store");
    });
  }

  // -- openodeon Scan --

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/pair",
      operationId: "checkin.pair",
      tags: ["checkin"],
      summary: "Pair a scanner",
      description:
        "Public: the pairing code staff showed (the QR code's `token`) or sent (the last segment of an invite link) is the key. Single use, good for 5 minutes shown and 48 hours sent. Answers the device's token, shown once, and the device: its edition, name, gate, profile and lists, and `expiresAt`. 401 `pairing_invalid` for a code unknown, used or expired, whatever the reason. 503 `organization_suspended`.",
      ...access.public,
      request: { body: body(checkInPairSchema) },
      responses: {
        201: json(checkInPairedSchema, "The device's token"),
        ...errors(400, 401, 503),
      },
    }),
    async (c) => c.json(await deps.checkIn.pair(c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/device",
      operationId: "checkin.device",
      tags: ["checkin"],
      summary: "The device",
      description: `${DEVICE} The device as staff set it: name, gate, profile, lists, and \`expiresAt\`.`,
      ...access.scanner,
      responses: {
        200: json(checkInDeviceSelfSchema, "The device"),
        ...errors(401, 503),
      },
    }),
    async (c) => c.json(await deps.checkIn.device(scanner(c)), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/device/sync",
      operationId: "checkin.sync",
      tags: ["checkin"],
      summary: "Sync a scanner",
      description: `${DEVICE} What the device needs to decide offline, and what changed since \`cursor\` (see CONTRACT.md, "Check-in"): the edition, its public keys, its types and the sessions of its lists, its lists with the windows in force, the revoked seeds added and lifted, its lists' scans, and for a \`names\` device its lists' tickets with their holder's name and order code. A \`gate\` device receives no name, address or order code. \`reset\` drops what it holds first; \`more\` asks for the next page at once. The device uploads before it syncs.`,
      ...access.scanner,
      request: {
        query: localeQuery.extend({ cursor: z.string().max(2000).optional() }),
      },
      responses: {
        200: json(checkInSyncSchema, "What changed"),
        ...errors(401, 503),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      return c.json(
        await deps.checkIn.sync(scanner(c), {
          ...(q.cursor ? { cursor: q.cursor } : {}),
          ...(q.locale ? { locale: q.locale } : {}),
        }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/device/scans",
      operationId: "checkin.scan",
      tags: ["checkin"],
      summary: "Decide a scan online",
      description: `${DEVICE} The server decides with all it knows (every ticket and scan) and records an \`ok\` as an admission, once per ticket and list. \`secret\` is the QR code's text; a \`names\` device may send \`ticketId\` from search instead (\`403 profile_forbidden\` otherwise). A repeat of \`nonce\` answers the admission the first recorded and records nothing: the device keeps the nonce when it decides locally after a timeout and queues the scan. Answers the outcome, the ticket's type, \`checkInText\` and session, its holder's name and order code for a \`names\` device, and on \`already_used\` the first scan's time and device with the count. 403 \`list_not_allowed\` for a list not the device's; 404 \`list_not_found\`, \`ticket_not_found\`.`,
      ...access.scanner,
      request: { query: localeQuery, body: body(checkInScanInputSchema) },
      responses: {
        200: json(checkInScanResultSchema, "The decision"),
        ...errors(400, 401, 403, 404, 503),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      return c.json(
        await deps.checkIn.scan(
          scanner(c),
          c.req.valid("json"),
          q.locale ? { locale: q.locale } : {},
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/device/uploads",
      operationId: "checkin.upload",
      tags: ["checkin"],
      summary: "Upload offline scans and undos",
      description: `${DEVICE} At most ${CHECKIN_UPLOAD_MAX} items, applied in order. Always accepted: a scan the device admitted is recorded whatever the server would have decided (two devices that both admitted a ticket offline leave two scans, for the duplicate report), and a repeat of its nonce is dropped (\`repeat\`). A scan whose secret names no ticket of the edition is \`unknown_ticket\`, one of a list not of the edition \`unknown_list\`. An undo names its scan's nonce: \`undone\`, \`already_undone\`, \`not_found\`, or \`too_late\` more than ${CHECKIN_UNDO_MS / 60_000} minutes after the scan (by the undo's \`at\`). \`queued\` is what the device still holds, shown to staff.`,
      ...access.scanner,
      request: { body: body(checkInUploadSchema) },
      responses: {
        200: json(checkInUploadResultSchema, "Each item's result, in order"),
        ...errors(400, 401, 503),
      },
    }),
    async (c) => c.json(await deps.checkIn.upload(scanner(c), c.req.valid("json")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/device/undo",
      operationId: "checkin.undo",
      tags: ["checkin"],
      summary: "Undo a scan",
      description: `${DEVICE} One of the device's own scans, by its nonce, within ${CHECKIN_UNDO_MS / 60_000} minutes of it: \`undone\`, \`already_undone\`, \`not_found\` or \`too_late\`. An undone scan no longer counts. Audited (\`checkin_scan.undo\`).`,
      ...access.scanner,
      request: { body: body(checkInUndoSchema) },
      responses: {
        200: json(checkInUploadResultSchema.shape.results.element, "The result"),
        ...errors(400, 401, 503),
      },
    }),
    async (c) => c.json(await deps.checkIn.undo(scanner(c), c.req.valid("json")), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/device/search",
      operationId: "checkin.search",
      tags: ["checkin"],
      summary: "Search tickets by name or order code",
      description: `${DEVICE} A \`names\` device only (\`403 profile_forbidden\`). The tickets \`list\` admits whose holder's or buyer's name holds \`q\` (2 to 100 characters, any case), or whose order code is \`q\`: at most 50, each with its state and its scans on the list. 400 \`invalid_query\`; 403 \`list_not_allowed\`; 404 \`list_not_found\`.`,
      ...access.scanner,
      request: {
        query: localeQuery.extend({ list: z.string().optional(), q: z.string().optional() }),
      },
      responses: {
        200: json(checkInSearchSchema, "The tickets found"),
        ...errors(400, 401, 403, 404, 503),
      },
    }),
    async (c) => c.json(await deps.checkIn.search(scanner(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/device/lists/{id}/counts",
      operationId: "checkin.deviceCounts",
      tags: ["checkin"],
      summary: "A list's counts",
      description: `${DEVICE} The valid tickets the list admits and those admitted, in all and per type (H6), as of now on every device. 403 \`list_not_allowed\`; 404 \`list_not_found\`.`,
      ...access.scanner,
      request: { params: idParam },
      responses: {
        200: json(checkInCountsSchema, "The counts"),
        ...errors(401, 403, 404, 503),
      },
    }),
    async (c) => c.json(await deps.checkIn.counts(scanner(c), c.req.valid("param").id), 200),
  );

  // -- staff --

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/overview",
      operationId: "checkin.overview",
      tags: ["checkin"],
      summary: "The edition's check-in lists",
      description:
        "Needs `checkin:scan`. The edition's live lists as scanners receive them, each with the window in force: staff's, else the server's default (a session's doors, else an hour before it starts, to an hour after it ends; a day's day). 400 `invalid_query`; 404 `edition_not_found`.",
      ...access.member("checkin:scan"),
      request: { query: editionQuery },
      responses: {
        200: json(checkInOverviewSchema, "The lists"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await deps.checkIn.overview(callerOf(c), c.req.valid("query").edition), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/lists/{id}/search",
      operationId: "checkin.listSearch",
      tags: ["checkin"],
      summary: "Find tickets to check in by hand",
      description:
        "Needs `checkin:scan`. The tickets the list admits (test ones aside), at most 50, each with its state and its scans on the list. With `orders:read` too, as a `names` device searches: those whose holder's or buyer's name holds `q` (2 to 100 characters, any case) or whose order code is `q`, with the holder's name and the order code. Without it, only the tickets of the order whose code is `q`, the code the buyer shows, without the holder's name or the order code. 400 `invalid_query`; 404 `list_not_found`.",
      ...access.member("checkin:scan"),
      request: {
        params: idParam,
        query: localeQuery.extend({ q: z.string().optional() }),
      },
      responses: {
        200: json(checkInSearchSchema, "The tickets found"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        await deps.checkIn.listSearch(callerOf(c), c.req.valid("param").id, c.req.valid("query")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/lists/{id}/counts",
      operationId: "checkin.counts",
      tags: ["checkin"],
      summary: "A list's counts",
      description:
        "Needs `checkin:scan`. The valid tickets the list admits (test ones aside) and those admitted, in all and per type. 404 `list_not_found`.",
      ...access.member("checkin:scan"),
      request: { params: idParam },
      responses: {
        200: json(checkInCountsSchema, "The counts"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.listCounts(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/pairings",
      operationId: "checkin.createPairing",
      tags: ["checkin"],
      summary: "Make a pairing code",
      description:
        "Needs `checkin:scan`, and `orders:read` for the `names` profile, whose devices hold buyers' names and order codes. A single-use code, which openodeon Scan trades for a device token of the edition (`POST /checkin/pair`). Shown, it is good for 5 minutes and `qr` is the QR code's text. With `invite`, it is good for 48 hours and `link` is the address to send: a page of this server that opens openodeon Scan on the phone; the invite is listed (`GET /checkin/pairings`) until it is used, cancelled or lapsed, and its token and link are never shown again. The device takes its name, gate, profile and lists from it. Audited (`checkin_device.pairing`). 404 `edition_not_found`; 422 `reference_not_found` (`listIds`).",
      ...access.member("checkin:scan"),
      request: { body: body(checkInPairingCreateSchema) },
      responses: {
        201: json(checkInPairingSchema, "The pairing code"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) => c.json(await deps.checkIn.createPairing(callerOf(c), c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/pairings",
      operationId: "checkin.invites",
      tags: ["checkin"],
      summary: "The edition's invites",
      description:
        "Needs `checkin:scan`. The invites of the edition that no device used and that still work, the newest first: the device's name, gate, profile and lists, when it was made and `expiresAt`. Never a token or a link. 400 `invalid_query`; 404 `edition_not_found`.",
      ...access.member("checkin:scan"),
      request: { query: editionQuery },
      responses: {
        200: json(z.object({ items: z.array(checkInInviteSchema) }), "The invites"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.invites(callerOf(c), c.req.valid("query").edition), 200),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/checkin/pairings/{id}",
      operationId: "checkin.cancelPairing",
      tags: ["checkin"],
      summary: "Cancel a pairing code",
      description:
        "Needs `checkin:scan`. A code or invite no device used stops working at once. Audited (`checkin_device.pairing_cancel`). 404 `pairing_not_found` for a code unknown or used.",
      ...access.member("checkin:scan"),
      request: { params: idParam },
      responses: {
        204: { description: "Cancelled" },
        ...errors(401, 403, 404),
      },
    }),
    async (c) => {
      await deps.checkIn.cancelPairing(callerOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/devices",
      operationId: "checkin.devices",
      tags: ["checkin"],
      summary: "The edition's scanners",
      description:
        "Needs `checkin:scan`. Every device paired with the edition, revoked ones too, by pairing: name, gate, profile, lists, platform, when it was last seen and last synced, what it still had to upload, and `expiresAt`. 400 `invalid_query`; 404 `edition_not_found`.",
      ...access.member("checkin:scan"),
      request: { query: editionQuery },
      responses: {
        200: json(z.object({ items: z.array(checkInDeviceRecordSchema) }), "The devices"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.devices(callerOf(c), c.req.valid("query").edition), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/checkin/devices/{id}",
      operationId: "checkin.updateDevice",
      tags: ["checkin"],
      summary: "Change a scanner",
      description:
        "Needs `checkin:scan`, and `orders:read` to give it the `names` profile. Its name, gate (null: none), profile and lists, which it follows at its next sync (a change of profile or lists starts its sync again). Audited (`checkin_device.update`). 404 `not_found`; 409 `device_revoked`; 422 `reference_not_found` (`listIds`).",
      ...access.member("checkin:scan"),
      request: { params: idParam, body: body(checkInDeviceUpdateSchema) },
      responses: {
        200: json(checkInDeviceRecordSchema, "The device"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) =>
      c.json(
        await deps.checkIn.updateDevice(callerOf(c), c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/devices/{id}/revoke",
      operationId: "checkin.revokeDevice",
      tags: ["checkin"],
      summary: "Revoke a scanner",
      description:
        "Needs `checkin:scan`. Its token stops working: its next call answers 401 `device_revoked` and it wipes what it holds. Its scans stay. Audited (`checkin_device.revoke`). 404 `not_found`.",
      ...access.member("checkin:scan"),
      request: { params: idParam },
      responses: {
        200: json(checkInDeviceRecordSchema, "The device"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.revokeDevice(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/scans",
      operationId: "checkin.scans",
      tags: ["checkin"],
      summary: "Scans",
      description:
        "Needs `checkin:scan`. The edition's scans, undone ones too, newest first, those of `list` or `ticket` when given; at most `limit` (100 unless given, at most 500). The holder's name only for a member holding `orders:read`. 400 `invalid_query`; 404 `edition_not_found`.",
      ...access.member("checkin:scan"),
      request: {
        query: editionQuery.extend({
          list: z.string().optional(),
          ticket: z.string().optional(),
          limit: z.string().optional(),
        }),
      },
      responses: {
        200: json(z.object({ items: z.array(checkInScanRecordSchema) }), "The scans"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.scans(callerOf(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/scans/{id}/undo",
      operationId: "checkin.undoScan",
      tags: ["checkin"],
      summary: "Undo a scan",
      description:
        "Needs `checkin:scan`. Any scan, whenever it was made: it no longer counts, and scanners learn at their next sync. Audited (`checkin_scan.undo`). 404 `not_found`; 409 `scan_undone`.",
      ...access.member("checkin:scan"),
      request: { params: idParam },
      responses: {
        200: json(checkInScanRecordSchema, "The scan"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) => c.json(await deps.checkIn.undoScan(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/checkin/admit",
      operationId: "checkin.admit",
      tags: ["checkin"],
      summary: "Check a ticket in from the admin",
      description:
        "Needs `checkin:scan`. Decides the ticket on the list as a scanner online would and records an `ok` (no device: `admin`). Audited (`checkin_scan.admit`). 404 `ticket_not_found`, `list_not_found`.",
      ...access.member("checkin:scan"),
      request: { query: localeQuery, body: body(checkInAdmitSchema) },
      responses: {
        200: json(checkInScanResultSchema, "The decision"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        await deps.checkIn.admit(callerOf(c), c.req.valid("json"), c.req.valid("query").locale),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/checkin/duplicates",
      operationId: "checkin.duplicates",
      tags: ["checkin"],
      summary: "Tickets admitted more than once",
      description:
        "Needs `checkin:scan`. The duplicate report (H7): each ticket with more than one scan that stands on one list (devices that admitted it offline, or in fast mode), with every such scan's device and time, of `list` when given. The holder's name only for a member holding `orders:read`. 400 `invalid_query`; 404 `edition_not_found`.",
      ...access.member("checkin:scan"),
      request: { query: editionQuery.extend({ list: z.string().optional() }) },
      responses: {
        200: json(checkInDuplicatesSchema, "The report"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.duplicates(callerOf(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/editions/{id}/signing-keys",
      operationId: "editions.signingKeys",
      tags: ["tickets"],
      summary: "The edition's ticket signing keys",
      description:
        "Needs `tickets:write`. Every public key the edition's tickets were signed with, by `kid`, and which one signs now (`activeKid`, absent before the first sale). Private keys are never answered. 400 `invalid_query`; 404 `edition_not_found`.",
      ...access.member("tickets:write"),
      request: { params: idParam },
      responses: {
        200: json(signingKeysSchema, "The keys"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.checkIn.signingKeys(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/editions/{id}/signing-keys/rotate",
      operationId: "editions.rotateSigningKey",
      tags: ["tickets"],
      summary: "Give the edition a new signing key",
      description:
        "Needs `tickets:write`. A new key pair with the next `kid` signs every ticket from now on; the earlier public keys stay, so tickets sold before stay valid. Scanners verify the new tickets offline once they synced the new key. Audited (`tickets.signing_key_rotate`). 404 `edition_not_found`; 409 `signing_keys_exhausted` after 255 keys.",
      ...access.member("tickets:write"),
      request: { params: idParam },
      responses: {
        200: json(signingKeysSchema, "The keys"),
        ...errors(400, 401, 403, 404, 409),
      },
    }),
    async (c) => c.json(await deps.checkIn.rotateKey(callerOf(c), c.req.valid("param").id), 200),
  );
}
