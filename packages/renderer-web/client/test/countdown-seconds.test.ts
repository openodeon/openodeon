// @vitest-environment jsdom
// A countdown with a seconds unit, as the app screen writes one: whole seconds left, second by
// second, two digits where asked, a unit left out at zero. Alone in its file: the runtime keeps
// one clock per document, and this test drives it with fake timers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enhance as countdown } from "../countdown.ts";
import { $, load } from "./page.ts";

afterEach(() => vi.useRealTimers());

const unit = (name: string, attrs = "", value = "") =>
  `<span data-odeon-countdown-unit="${name}" ${attrs}><b data-odeon-countdown-value ${value}></b> ` +
  `<small data-odeon-countdown-label data-one="${name.slice(0, -1)}" data-other="${name}"></small></span>`;

describe("a countdown with seconds", () => {
  it("counts whole seconds, pads, hides a unit at zero and is over under one second", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2027-03-01T15:58:58.400Z"));
    load(
      `<!doctype html><html lang="en"><body><div id="c" data-odeon-countdown="2027-03-01T17:00:00Z">` +
        unit("days", 'data-odeon-countdown-zero="hide"') +
        unit("hours", 'data-odeon-countdown-zero="hide"') +
        unit("minutes", "", 'data-odeon-countdown-pad="2"') +
        unit("seconds", "", 'data-odeon-countdown-pad="2"') +
        `</div></body></html>`,
    );
    countdown(document);
    const root = $("#c");
    const read = () =>
      Array.from(root.querySelectorAll<HTMLElement>("[data-odeon-countdown-unit]"))
        .filter((u) => !u.hidden)
        .map((u) => u.textContent!.replace(/\s+/g, " ").trim());
    expect(read()).toEqual(["1 hour", "01 minute", "01 second"]);
    // On a whole second that many are still left.
    vi.advanceTimersByTime(600);
    expect(read()).toEqual(["1 hour", "01 minute", "01 second"]);
    vi.advanceTimersByTime(1000);
    expect(read()).toEqual(["1 hour", "01 minute", "00 seconds"]);
    vi.advanceTimersByTime(1000);
    expect(read()).toEqual(["1 hour", "00 minutes", "59 seconds"]);
    vi.advanceTimersByTime(60_000);
    expect(read()).toEqual(["59 minutes", "59 seconds"]);
    vi.setSystemTime(Date.parse("2027-03-01T16:59:59.500Z"));
    vi.advanceTimersByTime(1000);
    expect(root.hidden).toBe(true);
  });
});
