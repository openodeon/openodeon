// The app's countdown as the server writes it: the app's figures for `now`, seconds included,
// and the hooks the frame's runtime (`client/countdown.ts`) keeps them current through.
import { blockRegistry, type StoredBlock } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderAppBlock } from "../../src/app/index.ts";
import { stageContext } from "./harness.ts";

const fixture = (name: string): StoredBlock =>
  blockRegistry.get("countdown@1")!.fixtures.find((f) => f.name === name)!.block as StoredBlock;

function render(name: string, now: string, locale = "en"): string {
  const ctx = stageContext([fixture(name)], { locale }, { now: new Date(now) });
  return String(renderAppBlock(ctx, ctx.screen!.blocks[0]!));
}

/** The text of every element whose opening tag holds `mark`, tags stripped. */
function texts(html: string, mark: string): string[] {
  const found: string[] = [];
  for (const part of html.split(/(?=<(?:span|p|b|small) )/)) {
    const tag = /^<(span|p|b|small) [^>]*>/.exec(part);
    if (!tag || !tag[0].includes(mark)) continue;
    found.push(
      part
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
  return found;
}

describe("countdown@1 in the app", () => {
  it("draws the app's four tiles for `now`, to the start of the edition window", () => {
    const html = render("edition-start", "2027-07-02T10:00:07Z");
    // Midnight in Paris on 9 July.
    expect(html).toContain('data-odeon-countdown="2027-07-08T22:00:00Z"');
    expect(texts(html, "oa-countdown-value")).toEqual(["06", "11", "59", "53"]);
    expect(texts(html, "oa-countdown-label")).toEqual(["days", "hours", "minutes", "seconds"]);
  });

  it("carries the runtime's hooks: four driven units, two digits each, each label's plural forms", () => {
    const html = render("edition-start", "2027-07-07T20:58:30Z");
    expect(html.match(/data-odeon-countdown-unit="(\w+)"/g)).toEqual([
      'data-odeon-countdown-unit="days"',
      'data-odeon-countdown-unit="hours"',
      'data-odeon-countdown-unit="minutes"',
      'data-odeon-countdown-unit="seconds"',
    ]);
    expect(html.match(/data-odeon-countdown-pad="2"/g)).toHaveLength(4);
    expect(html).toMatch(/data-odeon-countdown-label="[^"]*" data-other="days" data-one="day"/);
    expect(html).toMatch(
      /data-odeon-countdown-label="[^"]*" data-other="seconds" data-one="second"/,
    );
  });

  it("is nothing to the edition window on a venue, which has none", () => {
    const ctx = stageContext(
      [fixture("edition-start")],
      { locale: "en" },
      {
        now: new Date("2027-07-02T10:00:07Z"),
      },
    );
    // A venue's edition has no dates; the kind alone leaves it without a window.
    const venue = { ...ctx, event: { ...ctx.event, perpetual: true as const } };
    expect(String(renderAppBlock(venue, ctx.screen!.blocks[0]!))).toBe("");
  });

  it("is nothing once the target has passed", () => {
    expect(render("custom-inline", "2027-07-02T10:00:00Z")).toBe("");
  });

  /** The one-line form as read: the units that are not hidden, in order. */
  const short = (now: string) =>
    render("custom-inline", now)
      .split('class="oa-countdown-short"')[1]!
      .split("</p>")[0]!
      .split(/(?=<span data-odeon-countdown-unit)/)
      .slice(1)
      .filter((unit) => !/^<span [^>]*hidden/.test(unit))
      .map((unit) =>
        unit
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      );

  it("writes the time left in words, days and hours only when there are some", () => {
    expect(short("2027-02-20T17:00:00Z")).toEqual(["9 days", "0 minutes", "0 seconds"]);
    expect(short("2027-02-20T11:42:00Z")).toEqual(["9 days", "5 hours", "18 minutes", "0 seconds"]);
    expect(short("2027-03-01T11:41:53Z")).toEqual(["5 hours", "18 minutes", "7 seconds"]);
  });

  it("gives the runtime every unit of the one-line form, days and hours to hide at zero", () => {
    const html = render("custom-inline", "2027-02-20T17:00:00Z");
    expect(html.match(/data-odeon-countdown-unit="\w+"/g)).toHaveLength(4);
    expect(html.match(/data-odeon-countdown-zero="hide"/g)).toHaveLength(2);
    expect(html).toMatch(/data-other="minutes" data-one="minute"/);
  });
});
