import { countdownBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext } from "../harness.ts";

/** Five months before the edition, and a month before the custom fixture's instant. */
const BEFORE = new Date("2027-02-01T12:00:00Z");

const countdown = (props: Record<string, unknown>, variant?: string): BlockJson =>
  ({ id: "c", type: countdownBlock.type, variant, props }) as BlockJson;
const before = (locale = "en", now = BEFORE) => fixtureContext(locale, { now, moment: "before" });

describe("countdown@1", () => {
  it("follows the edition's time zone, on either side of UTC", () => {
    const target = (timeZone: string, startsOn = "2027-07-09") => {
      const ctx = fixtureContext("en", {
        now: BEFORE,
        change: (s) => {
          s.event.timeZone = timeZone;
          s.event.startsOn = startsOn;
        },
      });
      return /data-odeon-countdown="([^"]*)"/.exec(
        renderBlock(ctx, countdown({ to: "editionStart" })),
      )?.[1];
    };
    expect(target("UTC")).toBe("2027-07-09T00:00:00Z");
    expect(target("America/Los_Angeles")).toBe("2027-07-09T07:00:00Z");
    expect(target("Pacific/Kiritimati")).toBe("2027-07-08T10:00:00Z");
    expect(target("Asia/Kolkata")).toBe("2027-07-08T18:30:00Z");
    // Clocks in Santiago skip midnight on 5 September 2027: the day starts at 01:00 local.
    expect(target("America/Santiago", "2027-09-05")).toBe("2027-09-05T04:00:00Z");
  });

  it("renders nothing once the target has passed, and without a target", () => {
    const start = new Date("2027-07-08T22:00:00Z");
    const edition = countdown({ heading: "It starts in", to: "editionStart" });
    expect(renderBlock(before("en", new Date(start.getTime() - 1000)), edition)).not.toBe("");
    expect(renderBlock(before("en", start), edition)).toBe("");
    const custom = { heading: "Line-up", to: "custom" };
    expect(renderBlock(before(), countdown({ ...custom, at: "2027-01-31T00:00:00Z" }))).toBe("");
    expect(renderBlock(before(), countdown(custom))).toBe("");
    expect(renderBlock(before(), countdown({ ...custom, at: "soon" }))).toBe("");
    const undated = fixtureContext("en", {
      now: BEFORE,
      change: (s) => delete s.event.startsOn,
    });
    expect(renderBlock(undated, edition)).toBe("");
  });
});
