// @vitest-environment jsdom
// The visitor filters over the home page of the fixture site (`test/documents.ts`), whose
// `fx-lineup-filters` block offers a search box and a bar of two filters, the genres and the days,
// and whose `fx-activities-filters` block a bar of the types, the genres, the days and the places.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  filterCounts,
  filterKeeps,
  parseFilterPick,
  writeFilterPick,
} from "../../../schema/src/filters.ts";
import { enhance as filter, forget } from "../filter.ts";
import { $, click, load, stateDocument } from "./page.ts";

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
const withoutTimetable = () => {
  for (const el of all("[data-odeon-param]")) el.removeAttribute("data-odeon-param");
};

beforeEach(() => {
  load(stateDocument("home"));
  forget(document);
  filter(document);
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
});
