// The app's countdown as the server writes it: the app's figures for `now`, seconds included,
// and the hooks the frame's runtime (`client/countdown.ts`) keeps the days, hours and minutes
// current through.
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

  it("carries the runtime's hooks: a hidden marker, three driven units, each label's plural forms", () => {
    const html = render("edition-start", "2027-07-07T20:58:30Z");
    expect(html).toMatch(
      /<span class="oa-countdown-running" data-odeon-countdown-clock="[^"]*" hidden/,
    );
    expect(html.match(/data-odeon-countdown-unit="(\w+)"/g)).toEqual([
      'data-odeon-countdown-unit="days"',
      'data-odeon-countdown-unit="hours"',
      'data-odeon-countdown-unit="minutes"',
    ]);
    expect(html).toMatch(/data-odeon-countdown-label="[^"]*" data-other="days" data-one="day"/);
    expect(html).toMatch(
      /data-odeon-countdown-label="[^"]*" data-other="minutes" data-one="minute"/,
    );
    // The seconds are the server's alone: no hook, and they leave once the runtime runs.
    expect(html).toMatch(/class="oa-countdown-unit oa-countdown-still"/);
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

  it("writes the time left on one line, without the units at zero", () => {
    const still = (now: string) =>
      texts(render("custom-inline", now), 'class="oa-countdown-still"');
    expect(still("2027-02-20T17:00:00Z")).toEqual(["9 days"]);
    expect(still("2027-02-20T11:42:00Z")).toEqual(["9 days, 5 hr, 18 min"]);
    expect(still("2027-03-01T11:41:53Z")).toEqual(["05:18:07"]);
  });

  it("gives the runtime every unit of the one-line form, zero or not", () => {
    const html = render("custom-inline", "2027-02-20T17:00:00Z");
    const moving = html.split('class="oa-countdown-moving">')[1]!.split("</p>")[0]!;
    expect(moving.replace(/<[^>]*>/g, "")).toBe("9 days, 0 hr, 0 min");
    expect(moving.match(/data-odeon-countdown-unit="\w+"/g)).toHaveLength(3);
    expect(moving).toMatch(/data-other="min" data-one="min"/);
  });
});
