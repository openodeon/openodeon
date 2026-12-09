// @vitest-environment jsdom
// The visitor filters over the home page of the fixture site (`test/golden/home.en`), whose
// `fx-lineup-filters` block offers a search box and a bar of two filters, the genres and the days,
// and whose `fx-activities-filters` block a bar of the types, the genres, the days and the places.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  filterCounts,
  filterKeeps,
  parseFilterPick,
  writeFilterPick,
} from "../../../schema/src/filters.ts";
import { enhance as filter, fold, forget } from "../filter.ts";
import { $, click, golden, load } from "./page.ts";

const ELECTRONIC = "7a900000-0000-4000-8000-000000000001";
const POP = "7a900000-0000-4000-8000-000000000002";
const BLOCK = '[data-block-id="fx-lineup-filters"]';
const ACTIVITIES = '[data-block-id="fx-activities-filters"]';
const TALK = "ac770000-0000-4000-8000-000000000001";
const TENT = "91ace000-0000-4000-8000-000000000005";
const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
const names = (block: string) =>
  all(`${block} [data-odeon-item]`)
    .filter((el) => !el.hidden)
    .map((el) => el.getAttribute("data-odeon-name"));
const shown = () => names(BLOCK);
const option = (param: string, value: string, block = BLOCK) =>
  $<HTMLAnchorElement>(
    `${block} [data-odeon-filter="${param}"] a[data-odeon-filter-value="${value}"]`,
  );
const menu = (param: string, block = BLOCK) =>
  $<HTMLDetailsElement>(`${block} details[data-odeon-filter="${param}"]`);
const status = (block = BLOCK) => $(`${block} [data-odeon-filter-status] > p`);
const search = () => $<HTMLInputElement>(`${BLOCK} [data-odeon-filter-search] input`);
const type = (text: string) => {
  search().value = text;
  search().dispatchEvent(new Event("input", { bubbles: true }));
};
const key = (el: Element, k: string) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
/** Opens a filter's panel, as a click on its control does. */
const open = (details: HTMLDetailsElement) => {
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
};

/** The fixture page also holds a timetable, whose day tabs are the server's: see the last test. */
const withoutTimetable = () => {
  for (const el of all("[data-odeon-param]")) el.removeAttribute("data-odeon-param");
};

beforeEach(() => {
  load(golden("home.en"));
  forget(document);
  filter(document);
});

describe("fold", () => {
  it("drops case, accents and outer space", () => {
    expect(fold("  Les Étoiles ")).toBe("les etoiles");
    expect(fold("Björk")).toBe("bjork");
  });
});

describe("the shared rules", () => {
  // The runtime takes `filters.ts` of the schema as it is; the vectors hold it to the apps.
  const vectors = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../../schema/vectors/filters.json"), "utf8"),
  ) as {
    picks: { written: string | null; options: string[]; kept: string[]; rewritten: string }[];
    lists: {
      options: Record<string, string[]>;
      items: { id: string; values: Record<string, string[]> }[];
      picks: Record<string, string[]>;
      expected: { kept: string[]; counts: Record<string, Record<string, number>> };
    }[];
  };

  it("reads and writes picks, keeps and counts as the vectors say", () => {
    for (const v of vectors.picks) {
      expect(parseFilterPick(v.written, v.options)).toEqual(v.kept);
      expect(writeFilterPick(v.kept, v.options)).toBe(v.rewritten);
    }
    for (const list of vectors.lists) {
      const kept = list.items.filter((i) => filterKeeps(i.values, list.picks)).map((i) => i.id);
      expect(kept).toEqual(list.expected.kept);
      expect(
        filterCounts(
          list.options,
          list.items.map((i) => i.values),
          list.picks,
        ),
      ).toEqual(list.expected.counts);
    }
  });
});

describe("visitor filters", () => {
  it("shows the search boxes and the panels' buttons, which the server renders hidden", () => {
    load(golden("home.en"));
    forget(document);
    expect($(`${BLOCK} [data-odeon-filter-search]`).hidden).toBe(true);
    expect($(`${BLOCK} [data-odeon-filter-foot]`).hidden).toBe(true);
    filter(document);
    expect($(`${BLOCK} [data-odeon-filter-search]`).hidden).toBe(false);
    expect($(`${BLOCK} [data-odeon-filter-foot]`).hidden).toBe(false);
  });

  it("toggles an option in place, the control, the status and the address following", () => {
    withoutTimetable();
    expect(shown()).toEqual(["Aurore", "Les Étoiles", "Léa Martin"]);
    expect(status().hidden).toBe(true);
    const before = history.length;
    expect(click(option("tag", ELECTRONIC)).defaultPrevented).toBe(true);
    expect(shown()).toEqual(["Aurore"]);
    expect(option("tag", ELECTRONIC).getAttribute("aria-checked")).toBe("true");
    expect(location.search).toBe(`?tag=${ELECTRONIC}`);
    expect(history.length).toBe(before);
    const summary = menu("tag").querySelector("summary")!;
    expect(summary.getAttribute("aria-label")).toBe("Genre, Electronic");
    expect(summary.querySelector("[data-odeon-filter-label]")!.textContent).toBe("Electronic");
    expect(status().hidden).toBe(false);
    expect(status().querySelector("[data-odeon-filter-results]")!.textContent).toBe("1 result");
    expect($(`${BLOCK} [data-odeon-filter-show]`).textContent).toBe("Show 1 result");
    // The other filter's links and counts follow the pick.
    expect(option("day", "2027-07-11").getAttribute("href")).toBe(
      `/?tag=${ELECTRONIC}&day=2027-07-11`,
    );
    expect(
      option("day", "2027-07-09").querySelector("[data-odeon-filter-count]")!.textContent,
    ).toBe("1");
    expect(option("tag", ELECTRONIC).getAttribute("href")).toBe("/");

    // A second value of the same filter: either kept, written in the options' order.
    click(option("tag", POP));
    expect(shown()).toEqual(["Aurore", "Les Étoiles"]);
    expect(location.search).toBe(`?tag=${ELECTRONIC},${POP}`);
    expect(summary.getAttribute("aria-label")).toBe("Genre, 2 selected");
    expect(summary.querySelector("[data-odeon-filter-label]")!.textContent).toBe("Genre");
    const badge = $(`${BLOCK} details[data-odeon-filter="tag"] [data-odeon-filter-badge]`);
    expect([badge.hidden, badge.textContent]).toEqual([false, "2"]);

    // Across filters, both must keep.
    click(option("day", "2027-07-11"));
    expect(shown()).toEqual(["Aurore", "Les Étoiles"]);
    click(option("tag", ELECTRONIC));
    expect(location.search).toBe(`?tag=${POP}&day=2027-07-11`);
    expect(summary.getAttribute("aria-label")).toBe("Genre, French pop");
  });

  it("counts with the other filters and the search, and refuses an option that keeps nothing", () => {
    click(option("type", TALK, ACTIVITIES));
    expect(names(ACTIVITIES)).toEqual(["Making of the festival", "Sound engineering 101"]);
    const genre = option("tag.genre", ELECTRONIC, ACTIVITIES);
    expect(genre.querySelector("[data-odeon-filter-count]")!.textContent).toBe("0");
    expect(genre.getAttribute("aria-disabled")).toBe("true");
    expect(genre.hasAttribute("href")).toBe(false);
    expect(click(genre).defaultPrevented).toBe(true);
    expect(genre.getAttribute("aria-checked")).toBe("false");
    // The lineup offers no `tag.genre` or `type`: it shows everyone.
    expect(shown()).toHaveLength(3);
    // Taking the type out frees the genres again.
    click(option("type", TALK, ACTIVITIES));
    expect(genre.hasAttribute("aria-disabled")).toBe(false);
    expect(genre.getAttribute("href")).toBe(`/?tag.genre=${ELECTRONIC}`);
    click(option("place", TENT, ACTIVITIES));
    click(option("type", TALK, ACTIVITIES));
    expect(location.search).toBe(`?place=${TENT}&type=${TALK}`);
  });

  it("clears a filter, or every filter and the search, in place", () => {
    withoutTimetable();
    click(option("tag", ELECTRONIC));
    click(option("day", "2027-07-09"));
    type("aur");
    const clear = $(`${BLOCK} details[data-odeon-filter="tag"] a[data-odeon-filter-clear]`);
    expect(clear.getAttribute("href")).toBe("/?day=2027-07-09&q=aur");
    expect(click(clear).defaultPrevented).toBe(true);
    expect(location.search).toBe("?day=2027-07-09&q=aur");
    expect(clear.getAttribute("aria-disabled")).toBe("true");
    expect(clear.hasAttribute("href")).toBe(false);
    const clearAll = $(`${BLOCK} [data-odeon-filter-status] a[data-odeon-filter-clear-all]`);
    expect(clearAll.getAttribute("href")).toBe("/");
    click(clearAll);
    expect(location.search).toBe("");
    expect(search().value).toBe("");
    expect(shown()).toHaveLength(3);
    expect(status().hidden).toBe(true);
  });

  it("leaves a modified click to the browser", () => {
    expect(click(option("tag", ELECTRONIC), { metaKey: true }).defaultPrevented).toBe(false);
    expect(shown()).toHaveLength(3);
  });

  it("searches names without case or accents, with the picks, and shows the empty state", () => {
    withoutTimetable();
    type("etoi");
    expect(shown()).toEqual(["Les Étoiles"]);
    expect(location.search).toBe("?q=etoi");
    expect(status().hidden).toBe(false);
    // The counts are of what the search keeps.
    expect(option("tag", ELECTRONIC).querySelector("[data-odeon-filter-count]")!.textContent).toBe(
      "0",
    );
    expect($(`${BLOCK} [data-odeon-filter-empty]`).hidden).toBe(true);
    type("zzz");
    expect(shown()).toEqual([]);
    expect($(`${BLOCK} [data-odeon-filter-empty]`).hidden).toBe(false);
    // The empty state takes the status line's place.
    expect(status().hidden).toBe(true);
    expect($(`${BLOCK} [data-odeon-filter-group]`).hidden).toBe(true);
    click($(`${BLOCK} [data-odeon-filter-empty] a[data-odeon-filter-clear-all]`));
    expect(shown()).toHaveLength(3);
    expect($(`${BLOCK} [data-odeon-filter-group]`).hidden).toBe(false);
  });

  it("puts the picks back after the page was rendered again", () => {
    click(option("tag", ELECTRONIC));
    type("aur");
    // As the preview morph does: the server's markup, then `enhance`.
    const path = location.pathname + location.search;
    load(golden("home.en"), path);
    expect(shown()).toHaveLength(3);
    filter(document);
    expect(shown()).toEqual(["Aurore"]);
    expect(search().value).toBe("aur");
    expect(option("tag", ELECTRONIC).getAttribute("aria-checked")).toBe("true");
  });

  it("follows an option whose parameter the server renders by elsewhere on the page", () => {
    expect(document.querySelector('[data-odeon-param="day"]')).not.toBeNull();
    expect(click(option("day", "2027-07-11")).defaultPrevented).toBe(false);
  });
});

describe("a filter's panel", () => {
  const sheet = (matches: boolean) => {
    window.matchMedia = ((query: string) => ({ matches, media: query })) as typeof matchMedia;
  };
  afterEach(() => sheet(false));

  it("closes the others when one opens, and Escape closes it, back to its control", () => {
    open(menu("tag"));
    open(menu("day"));
    expect(menu("tag").open).toBe(false);
    const summary = menu("day").querySelector("summary")!;
    key(option("day", "2027-07-09"), "Escape");
    expect(menu("day").open).toBe(false);
    expect(document.activeElement).toBe(summary);
  });

  it("closes on Show N results, and focuses the first option where it is a sheet", () => {
    sheet(true);
    open(menu("tag"));
    expect(document.activeElement).toBe(option("tag", ELECTRONIC));
    click($(`${BLOCK} details[data-odeon-filter="tag"] [data-odeon-filter-show]`));
    expect(menu("tag").open).toBe(false);
    expect(document.activeElement).toBe(menu("tag").querySelector("summary"));
  });

  it("toggles an option with Space, as a checkbox", () => {
    withoutTimetable();
    key(option("tag", POP), " ");
    expect(option("tag", POP).getAttribute("aria-checked")).toBe("true");
  });

  it("narrows its options by its own search field", () => {
    // The server draws one past ten options: one is added here.
    const panel = menu("day").querySelector(".filter-panel")!;
    panel.insertAdjacentHTML(
      "afterbegin",
      '<div data-odeon-filter-find hidden><input type="search"></div>',
    );
    filter(document);
    const input = panel.querySelector<HTMLInputElement>("[data-odeon-filter-find] input")!;
    expect(input.parentElement!.hidden).toBe(false);
    input.value = "sund";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(all(`${BLOCK} details[data-odeon-filter="day"] li`).map((li) => li.hidden)).toEqual([
      true,
      false,
    ]);
  });
});

describe("promos through a filtered list", () => {
  /** The block's promos, a second one cut into its list as the server places one past 12 rows. */
  const promos = () => {
    const first = $(`${BLOCK} [data-odeon-promo]`);
    if (all(`${BLOCK} [data-odeon-promo]`).length === 1) {
      const second = first.cloneNode(true) as HTMLElement;
      $(`${BLOCK} [data-odeon-item]`).after(second);
    }
    return all(`${BLOCK} [data-odeon-promo]`);
  };

  it("keep the first above the list while a pick leaves rows out, and none when nothing matches", () => {
    withoutTimetable();
    expect(promos().map((p) => p.hidden)).toEqual([false, false]);
    click(option("tag", ELECTRONIC));
    expect(promos().map((p) => p.hidden)).toEqual([false, true]);
    type("nobody by that name");
    expect(promos().map((p) => p.hidden)).toEqual([true, true]);
    type("");
    click(option("tag", ELECTRONIC));
    expect(promos().map((p) => p.hidden)).toEqual([false, false]);
  });
});
