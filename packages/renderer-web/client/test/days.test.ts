// @vitest-environment jsdom
// A timetable's strip of days, over the home page of the fixture site (`test/golden/home.en`),
// laid out by hand: jsdom lays nothing out. Each day is 100 pixels wide, the strip 150.
import { describe, expect, it } from "vitest";
import { enhance as days } from "../days.ts";
import { golden, load } from "./page.ts";

/** The page's first strip of days, `picked` its picked day, laid out side by side. */
function strip(picked: number, width = 150) {
  load(golden("home.en"));
  const nav = document.querySelector<HTMLElement>('nav[data-odeon-param="day"]')!;
  const links = Array.from(nav.querySelectorAll<HTMLElement>("a"));
  links.forEach((a, i) => {
    if (i === picked) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
    a.getBoundingClientRect = () => ({ left: i * 100, width: 100 }) as DOMRect;
  });
  let left = 0;
  Object.defineProperties(nav, {
    scrollWidth: { value: links.length * 100 },
    clientWidth: { value: width },
    scrollLeft: {
      get: () => left,
      set: (v: number) => {
        left = v;
      },
    },
  });
  nav.getBoundingClientRect = () => ({ left: 0, width }) as DOMRect;
  return { nav, links, left: () => left };
}

describe("a strip of days", () => {
  it("brings the picked day into its middle, once", () => {
    const s = strip(2);
    expect(s.links.length).toBeGreaterThan(2);
    days(document);
    // The third day starts at 200: it is centred when the strip starts at 175.
    expect(s.left()).toBe(175);
    days(document);
    expect(s.left()).toBe(175);
  });

  it("leaves a strip alone that holds every day", () => {
    const s = strip(1, 10_000);
    days(document);
    expect(s.left()).toBe(0);
  });
});
