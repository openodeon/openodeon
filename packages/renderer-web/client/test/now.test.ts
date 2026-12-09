// @vitest-environment jsdom
// What is on now, over the home page of the fixture site (`test/golden/home.en`): its schedules
// list the sessions of 9 to 11 July 2027 and its two timetables show Saturday the 10th from 14:00
// in Paris. Alone in its file: the runtime keeps one clock per document.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enhance as now, isNow } from "../now.ts";
import { golden, load } from "./page.ts";

const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
const on = () => [
  ...new Set(all("[data-session-id][data-odeon-now]").map((el) => el.dataset.sessionId)),
];
const line = () => document.querySelector<HTMLElement>("[data-odeon-axis] > .schedule-now");

afterEach(() => vi.useRealTimers());

describe("isNow", () => {
  it("is from the start to just before the end, and never without an end", () => {
    expect(isNow(10, 20, 10)).toBe(true);
    expect(isNow(10, 20, 19)).toBe(true);
    expect(isNow(10, 20, 20)).toBe(false);
    expect(isNow(10, Number.NaN, 15)).toBe(false);
  });
});

describe("what is on now", () => {
  it("marks the sessions in progress, draws the timetable's line and keeps both current", () => {
    vi.useFakeTimers();
    // 16:30 in Paris on Saturday: "Sound engineering 101" runs from 16:00 to 17:00.
    vi.setSystemTime(Date.parse("2027-07-10T14:30:10Z"));
    load(golden("home.en"));
    expect(on()).toEqual([]);
    expect(line()).toBeNull();
    now(document);
    expect(on()).toEqual(["5e550000-0000-4000-8000-000000000007"]);
    // The ruler starts at 14:00: two and a half hours in.
    expect(line()?.style.getPropertyValue("--m")).toBe("150");
    expect(line()?.getAttribute("aria-hidden")).toBe("true");
    expect(line()?.hasAttribute("data-odeon-runtime")).toBe(true);

    // Enhancing again draws no second line in a timetable and starts no second clock.
    const timers = vi.getTimerCount();
    now(document);
    expect(all(".schedule-now")).toHaveLength(all("[data-odeon-axis]").length);
    expect(vi.getTimerCount()).toBe(timers);

    // On the next minute the line moves, and at 17:00 the session is over.
    vi.advanceTimersByTime(60_000);
    expect(line()?.style.getPropertyValue("--m")).toBe("151");
    vi.advanceTimersByTime(30 * 60_000);
    expect(on()).toEqual([]);
  });

  it("draws no line outside the ruler", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2027-07-10T09:00:00Z"));
    load(golden("home.en"));
    now(document);
    expect(line()).toBeNull();
    expect(on()).toEqual([]);
  });
});
