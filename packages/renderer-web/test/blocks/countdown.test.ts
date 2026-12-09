import { countdownBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, GOLDEN_LOCALES, goldenBlock, pretty, wireBlock } from "../harness.ts";

// At the harness's clock the edition is on and both targets have passed: these are empty.
goldenBlock("countdown");

/** Five months before the edition, and a month before the custom fixture's instant. */
const BEFORE = new Date("2027-02-01T12:00:00Z");

describe("countdown@1 golden HTML before its target", () => {
  for (const fixture of countdownBlock.fixtures) {
    for (const locale of GOLDEN_LOCALES) {
      it(`${fixture.name} in ${locale}`, async () => {
        const ctx = fixtureContext(locale, { now: BEFORE, moment: "before" });
        const chain = [...new Set([locale, "en", "fr"])];
        const html = renderBlock(ctx, wireBlock(fixture.block, chain));
        expect(html).not.toBe("");
        await expect(pretty(html)).toMatchFileSnapshot(
          `golden/countdown/${fixture.name}.before.${locale}.html.golden`,
        );
      });
    }
  }
});

const countdown = (props: Record<string, unknown>, variant?: string): BlockJson =>
  ({ id: "c", type: countdownBlock.type, variant, props }) as BlockJson;
const before = (locale = "en", now = BEFORE) => fixtureContext(locale, { now, moment: "before" });

describe("countdown@1", () => {
  it("counts down to the first instant of the edition's first day in the edition's time zone", () => {
    const html = renderBlock(
      before(),
      countdown({ heading: "It starts in", text: "Doors open at noon.", to: "editionStart" }),
    );
    // Midnight in Paris on 9 July 2027 is 22:00 UTC the day before.
    expect(html).toMatch(
      /^<section data-block-id="c" class="band countdown countdown-blocks" data-odeon-countdown="2027-07-08T22:00:00Z">/,
    );
    expect(html).toContain('<h2 class="block-heading countdown-heading">It starts in</h2>');
    expect(html).toContain('<p class="countdown-text">Doors open at noon.</p>');
    expect(html).toContain(
      '<p class="countdown-date"><time datetime="2027-07-08T22:00:00Z">July 9, 2027</time></p>',
    );
  });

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

  it("renders nothing to the edition's start on a venue, whose edition has no dates", () => {
    const venue = fixtureContext("en", {
      now: BEFORE,
      moment: "open",
      change: (s) => {
        s.event.perpetual = true;
        delete s.event.startsOn;
        delete s.event.endsOn;
      },
    });
    expect(renderBlock(venue, countdown({ to: "editionStart" }))).toBe("");
    expect(renderBlock(venue, countdown({ to: "custom", at: "2027-03-01T17:00:00Z" }))).toContain(
      'data-odeon-countdown="2027-03-01T17:00:00Z"',
    );
  });

  it("counts down to a custom instant, shown with its time", () => {
    const html = renderBlock(
      before(),
      countdown({ heading: "Line-up", to: "custom", at: "2027-03-01T17:00:00Z" }, "inline"),
    );
    expect(html).toContain('class="band countdown countdown-inline"');
    expect(html).toContain('data-odeon-countdown="2027-03-01T17:00:00Z"');
    expect(html).toContain(
      '<time datetime="2027-03-01T17:00:00Z">March 1, 2027</time> · <time datetime="2027-03-01T17:00:00Z">6:00 PM</time>',
    );
  });

  it("leaves the ticking to the runtime: a hidden clock, empty cells, labels in every plural form", () => {
    const html = renderBlock(before(), countdown({ to: "editionStart" }));
    expect(html).toContain(
      '<div class="countdown-clock" role="timer" data-odeon-countdown-clock="true" hidden="">',
    );
    for (const [unit, one, other] of [
      ["days", "day", "days"],
      ["hours", "hour", "hours"],
      ["minutes", "minute", "minutes"],
    ]) {
      expect(html).toContain(
        `<span class="countdown-unit" data-odeon-countdown-unit="${unit}"><b data-odeon-countdown-value="true"></b> <small data-odeon-countdown-label="true" data-other="${other}" data-one="${one}"></small></span>`,
      );
    }
    // Arabic has six plural forms; whole numbers reach all of them.
    const arabic = renderBlock(before("ar"), countdown({ to: "editionStart" }));
    for (const form of ["zero", "one", "two", "few", "many", "other"]) {
      expect(arabic).toContain(` data-${form}="`);
    }
  });

  it("does not depend on the minute, so a cached page stays right", () => {
    const block = countdown({ heading: "Soon", to: "editionStart" });
    const later = new Date(BEFORE.getTime() + 36 * 3_600_000 + 61_000);
    expect(renderBlock(before("en", later), block)).toBe(renderBlock(before(), block));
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
