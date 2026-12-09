// Check-in, without a database: deciding a scan from what the server holds (the core's decision
// and the server's own rule), a list's active window, and when an edition and its devices end.
import { describe, expect, it } from "vitest";
import { loadCore, newKeyPair, secretScope, signTicket } from "../src/index.ts";
import {
  checkInInput,
  decideCheckIn,
  secretSeed,
  type CheckInFacts,
} from "../src/tickets/checkin/decision.ts";
import { deviceRecord, deviceSelf, type DeviceRow } from "../src/tickets/checkin/devices.ts";
import { editionEnd, type EditionRow } from "../src/tickets/checkin/edition.ts";
import { activeList, type ListRow } from "../src/tickets/checkin/lists.ts";

const core = loadCore();
const signer = { core, box: undefined as never };

const edition: EditionRow = {
  id: "2f0a4c1e-8b7d-4e5f-9a3b-1c2d3e4f5a6b",
  event_id: "7d1b0f3a-2c4e-4a6b-8d9f-0a1b2c3d4e5f",
  time_zone: "Europe/Prague",
  day_starts_at: "06:00",
  starts_on: "2026-07-10",
  ends_on: "2026-07-12",
};
/** The second festival day, mid-afternoon in Prague. */
const NOW = Date.parse("2026-07-11T13:00:00Z");

const key = { kid: 1, ...newKeyPair() };
const keys = [{ kid: key.kid, publicKey: key.publicKey }];
const types = [
  { shortId: 1, kind: "admission" as const },
  { shortId: 2, kind: "admission" as const },
];
const signingEdition = {
  id: edition.id,
  startsOn: edition.starts_on,
  endsOn: edition.ends_on,
  timeZone: edition.time_zone,
  dayStartsAt: edition.day_starts_at,
};

let seeds = 0;
/** A signed secret of a new seed, and the seed. */
function secret(
  o: {
    typeShortId?: number;
    scope?: "edition" | "days" | "session";
    days?: string[];
    sessionShortId?: number;
    test?: boolean;
  } = {},
) {
  const seed = Buffer.from(`seed-${String(++seeds).padStart(7, "0")}`).toString("base64url");
  const scope = secretScope(
    { scope: o.scope ?? "edition", days: o.days ?? [] },
    o.sessionShortId ?? null,
    signingEdition,
    NOW,
  );
  const signed = signTicket(signer, key, edition.id, {
    seed,
    typeShortId: o.typeShortId ?? 1,
    test: o.test ?? false,
    scope,
  });
  return { secret: signed, seed: secretSeed(core, signed)! };
}

const list = (over: Partial<ListRow> = {}): ListRow => ({
  id: "list",
  name: null,
  admits: "edition",
  day: null,
  session_id: null,
  session_short_id: null,
  automatic: true,
  fast_mode: false,
  ticket_type_ids: [],
  type_short_ids: [],
  valid_from: null,
  valid_until: null,
  ...over,
});

const valid = (over: Partial<NonNullable<CheckInFacts["ticket"]>> = {}) => ({
  state: "valid" as const,
  type_short_id: 1,
  session_short_id: null,
  revoked: false,
  ...over,
});

function decide(
  s: { secret: string; seed: string | null },
  facts: Partial<CheckInFacts> = {},
  o: { list?: ListRow; now?: number } = {},
) {
  return decideCheckIn(
    core,
    { edition, list: o.list ?? list(), secret: s.secret, now: o.now ?? NOW },
    { seed: s.seed, ticket: valid(), scans: [], revokedOld: false, keys, types, ...facts },
  );
}

describe("a secret's seed", () => {
  it("is read from a signed secret, and null for anything else", () => {
    const s = secret();
    expect(s.seed).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(secretSeed(core, "not a ticket")).toBeNull();
    expect(secretSeed(core, "")).toBeNull();
  });
});

describe("deciding a scan", () => {
  it("admits a valid ticket the list admits, once", () => {
    const s = secret();
    const d = decide(s);
    expect(d.outcome).toBe("ok");
    expect(d.seed).toBe(s.seed);
    expect(d.typeShortId).toBe(1);
  });

  it("answers a second scan with the first: when, and on which device", () => {
    const scans = [
      { at: "2026-07-11T10:00:00Z", device: "Gate A (north)" },
      { at: "2026-07-11T11:30:00Z", device: "admin" },
    ];
    const d = decide(secret(), { scans });
    expect(d.outcome).toBe("already_used");
    expect(d.firstScan).toEqual(scans[0]);
    expect(d.scanCount).toBe(2);
  });

  it("refuses a cancelled ticket and a blocked one", () => {
    expect(decide(secret(), { ticket: valid({ state: "cancelled" }) }).outcome).toBe("cancelled");
    expect(decide(secret(), { ticket: valid({ state: "blocked" }) }).outcome).toBe("blocked");
  });

  it("refuses a ticket whose seed is on the revoked list", () => {
    expect(decide(secret(), { ticket: valid({ revoked: true }) }).outcome).toBe("revoked");
  });

  it("refuses the earlier secret of a reissued ticket: no ticket has its seed, and it is revoked", () => {
    expect(decide(secret(), { ticket: null, revokedOld: true }).outcome).toBe("revoked");
  });

  it("does not know a signed secret whose ticket the server does not hold", () => {
    const d = decide(secret(), { ticket: null });
    expect(d.outcome).toBe("unknown");
  });

  it("does not know a secret that is not a ticket's, or one signed by another key", () => {
    expect(decide({ secret: "not a ticket", seed: null }, { ticket: null }).outcome).toBe(
      "unknown",
    );
    const other = { kid: 1, ...newKeyPair() };
    const forged = signTicket(signer, other, edition.id, {
      seed: secret().seed,
      typeShortId: 1,
      test: false,
      scope: secretScope({ scope: "edition", days: [] }, null, signingEdition, NOW),
    });
    expect(decide({ secret: forged, seed: secretSeed(core, forged) }).outcome).not.toBe("ok");
  });

  it("refuses a test ticket", () => {
    expect(decide(secret({ test: true })).outcome).toBe("test");
  });

  it("refuses a type the list does not admit", () => {
    const only2 = list({ ticket_type_ids: ["type-2"], type_short_ids: [2] });
    expect(decide(secret(), {}, { list: only2 }).outcome).toBe("wrong_list");
    expect(
      decide(secret({ typeShortId: 2 }), { ticket: valid({ type_short_id: 2 }) }, { list: only2 })
        .outcome,
    ).toBe("ok");
  });

  it("admits a session's ticket on its session's list only", () => {
    const s = secret({ scope: "session", sessionShortId: 7 });
    const ticket = valid({ session_short_id: 7 });
    const of = (short: number) => list({ admits: "session", session_short_id: short });
    expect(decide(s, { ticket }, { list: of(7) }).outcome).toBe("ok");
    expect(decide(s, { ticket }, { list: of(8) }).outcome).toBe("wrong_list");
  });

  it("admits a day ticket on its day's list: before it is not yet valid, after it expired", () => {
    const s = secret({ scope: "days", days: ["2026-07-11"] });
    const on = (day: string) =>
      decide(s, {}, { list: list({ admits: "day", day }), now: Date.parse(`${day}T13:00:00Z`) })
        .outcome;
    expect(on("2026-07-10")).toBe("not_yet_valid");
    expect(on("2026-07-11")).toBe("ok");
    expect(on("2026-07-12")).toBe("expired");
  });

  it("keeps a day list to its festival day", () => {
    const s = secret({ scope: "days", days: ["2026-07-11"] });
    const at = (iso: string) =>
      decide(s, {}, { list: list({ admits: "day", day: "2026-07-11" }), now: Date.parse(iso) })
        .outcome;
    // The day runs from 06:00 in Prague on the 11th to 06:00 on the 12th.
    expect(at("2026-07-11T03:59:59Z")).toBe("not_yet_valid");
    expect(at("2026-07-11T04:00:00Z")).toBe("ok");
    expect(at("2026-07-12T03:59:59Z")).toBe("ok");
    expect(at("2026-07-12T04:00:00Z")).toBe("expired");
  });

  it("keeps to the list's window", () => {
    const windowed = list({
      valid_from: "2026-07-11T12:00:00.000Z",
      valid_until: "2026-07-11T14:00:00.000Z",
    });
    const at = (iso: string) =>
      decide(secret(), {}, { list: windowed, now: Date.parse(iso) }).outcome;
    expect(at("2026-07-11T11:59:59Z")).toBe("not_yet_valid");
    expect(at("2026-07-11T12:00:00Z")).toBe("ok");
    expect(at("2026-07-11T13:59:59Z")).toBe("ok");
    expect(at("2026-07-11T14:00:00Z")).toBe("expired");
  });

  it("keeps an edition ticket to the edition's days", () => {
    const at = (iso: string) => decide(secret(), {}, { now: Date.parse(iso) }).outcome;
    // The first day starts at 06:00 in Prague, 04:00 UTC; the last ends then on the 13th.
    expect(at("2026-07-10T03:59:59Z")).toBe("not_yet_valid");
    expect(at("2026-07-10T04:00:00Z")).toBe("ok");
    expect(at("2026-07-13T03:59:59Z")).toBe("ok");
    expect(at("2026-07-13T04:00:00Z")).toBe("expired");
  });
});

describe("what the core reads of a scan", () => {
  it("is the edition, the list as a device holds it, the ticket, its scans and its revoked seed", () => {
    const input = checkInInput(
      {
        edition,
        list: list({
          admits: "session",
          session_short_id: 7,
          ticket_type_ids: ["type-1"],
          type_short_ids: [1],
          valid_from: "2026-07-11T12:00:00.000Z",
        }),
        secret: "S",
        now: NOW,
      },
      {
        seed: "c2VlZA",
        ticket: valid({ session_short_id: 7, revoked: true }),
        scans: [{ at: "2026-07-11T10:00:00Z", device: "admin" }],
        revokedOld: false,
        keys,
        types,
      },
    );
    expect(input).toEqual({
      secret: "S",
      now: "2026-07-11T13:00:00.000Z",
      edition: {
        id: edition.id,
        timeZone: "Europe/Prague",
        dayStartsAt: "06:00",
        startsOn: "2026-07-10",
      },
      keys,
      list: {
        admits: { kind: "session", sessionShortId: 7 },
        typeShortIds: [1],
        validFrom: "2026-07-11T12:00:00Z",
      },
      ticket: { state: "valid", typeShortId: 1, sessionShortId: 7 },
      scans: [{ at: "2026-07-11T10:00:00Z", device: "admin" }],
      revoked: ["c2VlZA"],
      types,
    });
  });

  it("names no ticket and no revoked seed for a secret the server knows nothing of", () => {
    const input = checkInInput(
      {
        edition: { ...edition, day_starts_at: null, starts_on: null },
        list: list(),
        secret: "S",
        now: NOW,
      },
      { seed: null, ticket: null, scans: [], revokedOld: true, keys, types },
    );
    expect(input).not.toHaveProperty("ticket");
    expect(input.revoked).toEqual([]);
    expect(input.edition).toEqual({ id: edition.id, timeZone: "Europe/Prague" });
    expect(input.list).toEqual({ admits: { kind: "edition" } });
  });
});

describe("an edition's end", () => {
  it("is the start of the festival day after its last", () => {
    expect(editionEnd(edition)).toBe(Date.parse("2026-07-13T04:00:00Z"));
  });

  it("is the day after its first for an edition of one day, from midnight without a day start", () => {
    expect(editionEnd({ ...edition, ends_on: null, day_starts_at: null })).toBe(
      Date.parse("2026-07-10T22:00:00Z"),
    );
  });

  it("is none for an edition without dates", () => {
    expect(editionEnd({ ...edition, starts_on: null, ends_on: null })).toBeNull();
  });
});

describe("a list's active window", () => {
  const DAY = 86_400_000;

  it("is always open for a list without a window", () => {
    expect(activeList(list(), edition, NOW)).toBe(true);
  });

  it("meets the day before now to a week after", () => {
    const until = (ms: number) => list({ valid_until: new Date(ms).toISOString() });
    expect(activeList(until(NOW - DAY + 1), edition, NOW)).toBe(true);
    expect(activeList(until(NOW - DAY), edition, NOW)).toBe(false);
    const from = (ms: number) => list({ valid_from: new Date(ms).toISOString() });
    expect(activeList(from(NOW + 7 * DAY - 1), edition, NOW)).toBe(true);
    expect(activeList(from(NOW + 7 * DAY), edition, NOW)).toBe(false);
  });

  it("is a day list's festival day when it has no window of its own", () => {
    const day = list({ admits: "day", day: "2026-07-11" });
    // The day runs from 04:00 UTC on the 11th to 04:00 UTC on the 12th.
    const end = Date.parse("2026-07-12T04:00:00Z");
    expect(activeList(day, edition, end + DAY - 1)).toBe(true);
    expect(activeList(day, edition, end + DAY)).toBe(false);
    const start = Date.parse("2026-07-11T04:00:00Z");
    expect(activeList(day, edition, start - 7 * DAY + 1)).toBe(true);
    expect(activeList(day, edition, start - 7 * DAY)).toBe(false);
  });
});

describe("a device's expiry", () => {
  const device: DeviceRow = {
    id: "device",
    org_id: "org",
    event_id: edition.event_id,
    edition_id: edition.id,
    name: "Gate A",
    gate: "north",
    profile: "gate",
    list_ids: [],
    platform: null,
    app_version: null,
    queued: null,
    created_at: "2026-07-01T08:00:00.000Z",
    last_seen_at: null,
    last_sync_at: null,
    revoked_at: null,
  } as DeviceRow;

  it("is a week after the edition ends", () => {
    expect(deviceSelf(device, edition, NOW).expiresAt).toBe("2026-07-20T04:00:00.000Z");
    expect(deviceRecord(device, edition).expiresAt).toBe("2026-07-20T04:00:00.000Z");
  });

  it("is a week from now for an edition without dates, and absent from its record", () => {
    const open = { ...edition, starts_on: null, ends_on: null };
    expect(deviceSelf(device, open, NOW).expiresAt).toBe("2026-07-18T13:00:00.000Z");
    expect(deviceRecord(device, open)).not.toHaveProperty("expiresAt");
    expect(deviceRecord(device, null)).not.toHaveProperty("expiresAt");
  });
});
