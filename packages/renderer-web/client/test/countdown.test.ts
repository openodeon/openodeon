// @vitest-environment jsdom
// The countdown over the home page of the fixture site as the renderer writes it months before
// the edition (the `home-before` state). Alone in its file: the runtime keeps one clock per
// document, and these tests drive it with fake timers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enhance as countdown } from "../countdown.ts";
import { $, load, stateDocument } from "./page.ts";

const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));

afterEach(() => vi.useRealTimers());

describe("countdown block", () => {
  const edition = () => $('[data-block-id="fx-countdown-edition"]');
  const custom = () => $('[data-block-id="fx-countdown-custom"]');
  const figures = (root: HTMLElement) =>
    Array.from(root.querySelectorAll("[data-odeon-countdown-unit]"), (unit) =>
      [
        unit.querySelector("[data-odeon-countdown-value]")!.textContent?.trim(),
        unit.querySelector("[data-odeon-countdown-label]")!.textContent?.trim(),
      ].join(" "),
    );
  const clock = (root: HTMLElement) =>
    root.querySelector<HTMLElement>("[data-odeon-countdown-clock]")!;

  it("fills and shows the clock, picks each plural form, ticks, and hides the block once over", () => {
    vi.useFakeTimers();
    // One day, one hour and one minute before the custom target.
    vi.setSystemTime(Date.parse("2027-02-28T15:59:00Z"));
    load(stateDocument("home-before"));
    countdown(document);
    expect(clock(custom()).hidden).toBe(false);
    expect(figures(custom())).toEqual(["1 day", "1 hour", "1 minute"]);
    // The edition starts at midnight in Paris on 9 July: 22:00 UTC the day before.
    expect(clock(edition()).hidden).toBe(false);
    expect(figures(edition())).toEqual(["130 days", "6 hours", "1 minute"]);

    vi.advanceTimersByTime(60_000);
    expect(figures(custom())).toEqual(["1 day", "1 hour", "0 minutes"]);
    vi.advanceTimersByTime(60_000);
    expect(figures(custom())).toEqual(["1 day", "0 hours", "59 minutes"]);
    // Enhancing again starts no second clock.
    const timers = vi.getTimerCount();
    countdown(document);
    expect(vi.getTimerCount()).toBe(timers);

    // The last minute counts as one, and the block goes when the target passes.
    vi.setSystemTime(Date.parse("2027-03-01T16:59:30Z"));
    countdown(document);
    expect(figures(custom())).toEqual(["0 days", "0 hours", "1 minute"]);
    expect(custom().hidden).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(custom().hidden).toBe(true);
    expect(edition().hidden).toBe(false);
  });

  it("picks the label among the forms of the page's locale", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2027-02-26T14:00:00Z"));
    load(stateDocument("home-before"));
    // As the block writes them for Arabic: one form per category.
    document.documentElement.setAttribute("data-odeon-locale", "ar");
    for (const label of all("[data-odeon-countdown-label]"))
      for (const form of ["zero", "one", "two", "few", "many", "other"])
        label.setAttribute(`data-${form}`, form);
    countdown(document);
    // Three days, three hours, no minute.
    expect(figures(custom())).toEqual(["3 few", "3 few", "0 zero"]);
  });

  it("leaves a countdown without a readable target alone", () => {
    load(stateDocument("home-before"));
    custom().setAttribute("data-odeon-countdown", "soon");
    countdown(document);
    expect(clock(custom()).hidden).toBe(true);
    expect(custom().hidden).toBe(false);
  });
});
