import { capsHash, fixtureEdition, fixtureEvent } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot, decodeCursor, encodeCursor, loadCore } from "../src/index.ts";

const event = {
  id: fixtureEvent.id,
  perpetual: fixtureEvent.perpetual,
  timeZone: fixtureEdition.timeZone,
  defaultLocale: fixtureEvent.locales.defaultLocale,
  enabledLocales: fixtureEvent.locales.enabledLocales,
  editionId: fixtureEdition.id,
  dayStartsAt: "06:00",
};

/** The activities feed's flattening: the activity's translatable fields, a title in every item. */

describe("feed cursor", () => {
  const byLengthThenBytes = (x: string, y: string) =>
    x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);

  it("encodes (epoch, xid, seq) as one decimal that sorts like the triple", () => {
    const a = encodeCursor({ epoch: 0n, xid: 999n, seq: 5n });
    const b = encodeCursor({ epoch: 0n, xid: 1000n, seq: 1n });
    const c = encodeCursor({ epoch: 0n, xid: 1000n, seq: 12n });
    expect([c, a, b].sort(byLengthThenBytes)).toEqual([a, b, c]);
    expect(decodeCursor(c)).toEqual({ epoch: 0n, xid: 1000n, seq: 12n });
    expect(decodeCursor("0")).toEqual({ epoch: 0n, xid: 0n, seq: 0n });
    for (const bad of ["", "-1", "01", "1.5", "abc", "1".repeat(61)]) {
      expect(decodeCursor(bad), bad).toBeNull();
    }
  });

  it("puts a later epoch after every position of an earlier one", () => {
    const maxXid = 2n ** 64n - 1n;
    const maxSeq = 2n ** 63n - 1n;
    const old = encodeCursor({ epoch: 0n, xid: maxXid, seq: maxSeq });
    const epoch = 1_800_000_000n;
    const older = encodeCursor({ epoch: epoch - 1n, xid: maxXid, seq: maxSeq });
    const first = encodeCursor({ epoch, xid: 0n, seq: 0n });
    const later = encodeCursor({ epoch, xid: 1n, seq: 7n });
    expect([later, first, older, old].sort(byLengthThenBytes)).toEqual([old, older, first, later]);
    expect(decodeCursor(older)).toEqual({ epoch: epoch - 1n, xid: maxXid, seq: maxSeq });
    expect(decodeCursor(later)).toEqual({ epoch, xid: 1n, seq: 7n });
  });
});

describe("snapshots", () => {
  const core = loadCore();
  const base = { event, locale: "fr", caps: ["schedule@1"] };

  it("falls back for a client without schedule@1", () => {
    const { snapshot } = buildSnapshot(core, { ...base, caps: [], proto: 1 });
    expect(snapshot.screens.flatMap((x) => x.blocks)).toEqual([]);
    expect(snapshot.capsHash).toBe(capsHash([]));
  });

  it("applies the controls: builds of the client's platform, maintenance, kill switches", () => {
    const controls = {
      minSupportedBuild: { ios: 40, android: 7 },
      recommendedBuild: { ios: 42 },
      maintenance: { enabled: true, message: { en: "Back soon", fr: "Bientôt de retour" } },
      killSwitches: ["block:video@1", "block:schedule@1"],
      notificationsAtLaunch: "every" as const,
    };
    const ios = buildSnapshot(core, { ...base, proto: 1, controls, platform: "ios" }).snapshot;
    expect([ios.minSupportedBuild, ios.recommendedBuild]).toEqual([40, 42]);
    expect(ios.app?.notificationsAtLaunch).toBe("every");
    // `off` is said by leaving it out, so a snapshot without the question is what it always was.
    const quiet = { ...controls, notificationsAtLaunch: "off" as const };
    expect(
      buildSnapshot(core, { ...base, proto: 1, controls: quiet, platform: "ios" }).snapshot.app,
    ).not.toHaveProperty("notificationsAtLaunch");
    expect(ios.maintenance).toEqual({ message: "Bientôt de retour" });
    expect(ios.killSwitches).toEqual(["block:schedule@1", "block:video@1"]);
    // The switched-off type is left out as if the client lacked it; its hash is the client's.
    expect(ios.screens.flatMap((x) => x.blocks)).toEqual([]);
    expect(ios.capsHash).toBe(capsHash(["schedule@1"]));
    const android = buildSnapshot(core, { ...base, proto: 1, controls, platform: "android" });
    expect([android.snapshot.minSupportedBuild, android.snapshot.recommendedBuild]).toEqual([7, 0]);
    const web = buildSnapshot(core, { ...base, proto: 1, controls, platform: "web" }).snapshot;
    expect([web.minSupportedBuild, web.recommendedBuild]).toEqual([0, 0]);
  });
});
