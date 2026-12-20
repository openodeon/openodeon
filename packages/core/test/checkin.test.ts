// Check-in, without a database: deciding a scan from what the server holds (the core's decision
// and the server's own rule), a list's active window, and when an edition and its devices end.
import { describe, expect, it } from "vitest";
import { loadCore, newKeyPair, secretScope, signTicket } from "../src/index.ts";
import { decideCheckIn, secretSeed, type CheckInFacts } from "../src/tickets/checkin/decision.ts";
import { editionEnd, type EditionRow } from "../src/tickets/checkin/edition.ts";
import { type ListRow } from "../src/tickets/checkin/lists.ts";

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

  it("admits a day ticket on its day's list: before it is not yet valid, after it expired", () => {
    const s = secret({ scope: "days", days: ["2026-07-11"] });
    const on = (day: string) =>
      decide(s, {}, { list: list({ admits: "day", day }), now: Date.parse(`${day}T13:00:00Z`) })
        .outcome;
    expect(on("2026-07-10")).toBe("not_yet_valid");
    expect(on("2026-07-11")).toBe("ok");
    expect(on("2026-07-12")).toBe("expired");
  });
});

describe("an edition's end", () => {
  it("is the start of the festival day after its last", () => {
    expect(editionEnd(edition)).toBe(Date.parse("2026-07-13T04:00:00Z"));
  });
});
