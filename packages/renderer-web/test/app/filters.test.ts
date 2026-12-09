/**
 * A list's visitor filters in the app screen (CONTRACT.md "Visitor filters"), drawn as the app
 * opens them, nothing picked: one block filter of at most six options as toggle chips without an
 * "All" chip, any other as one row of controls, each named.
 */
import { activitiesBlock, lineupBlock, scheduleBlock, type StoredBlock } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderAppScreen } from "../../src/app/index.ts";
import { VisitorFilters } from "../../src/app/ui.tsx";
import { stageInput } from "./harness.ts";

const fixture = (
  definition: typeof activitiesBlock | typeof lineupBlock | typeof scheduleBlock,
  name: string,
) => definition.fixtures.find((f) => f.name === name)!.block as StoredBlock;

const withProps = (block: StoredBlock, props: Record<string, unknown>): StoredBlock => ({
  ...block,
  props: { ...block.props, ...props },
});

const render = (block: StoredBlock, locale = "en") => {
  const { html, errors } = renderAppScreen(stageInput([block], { locale }));
  expect(errors).toEqual([]);
  return html;
};

/** The names on the bar's controls, in order. */
const controls = (html: string) =>
  [...html.matchAll(/class="oa-filter-control"[^>]*>\s*<span>([^<]*)<\/span>/g)].map((m) => m[1]);

/** The labels of the toggle chips, in order. */
const chips = (html: string) =>
  [...html.matchAll(/class="oa-filter-chip" aria-pressed="false">([^<]*)</g)].map((m) => m[1]);

describe("visitor filters in the app", () => {
  it("draws an activities block's filters as one bar: type, each tag kind, day, place", () => {
    const html = render(fixture(activitiesBlock, "filters"));
    expect(controls(html)).toEqual(["Type", "Genre", "Day", "Place"]);
    expect(html).toContain('aria-haspopup="dialog" aria-expanded="false"');
    expect(chips(html)).toEqual([]);
    expect(html).not.toContain('class="oa-chips"');
    expect(html).not.toContain(">All<");
    expect(controls(render(fixture(activitiesBlock, "filters"), "de"))).toEqual([
      "Art",
      "Genre",
      "Tag",
      "Ort",
    ]);
  });

  it("names a tag filter by its label, else by its kind read as words", () => {
    const block = fixture(activitiesBlock, "filters");
    expect(
      controls(
        render(
          withProps(block, {
            filterByTagKinds: [{ id: "g", tagKind: "genre", label: { en: "Style" } }],
          }),
        ),
      ),
    ).toEqual(["Type", "Style", "Day", "Place"]);
    expect(
      controls(render(withProps(block, { filterByTagKinds: [{ id: "g", tagKind: "genre" }] }))),
    ).toEqual(["Type", "Genre", "Day", "Place"]);
  });

  it("draws a lineup's tag and day filters as one bar", () => {
    const block = fixture(lineupBlock, "directory-filters");
    expect(controls(render(block))).toEqual(["Genre", "Day"]);
    expect(controls(render(withProps(block, { filterLabel: { en: "Sound" } })))).toEqual([
      "Sound",
      "Day",
    ]);
  });

  it("draws a block's only small filter as toggle chips, without an All chip", () => {
    const lineup = withProps(fixture(lineupBlock, "directory-filters"), { filterByDay: false });
    const html = render(lineup);
    expect(controls(html)).toEqual([]);
    expect(chips(html)).toEqual(["Electronic", "French pop"]);
    expect(html).toContain('<div class="oa-filters" role="group" aria-label="Genre">');
    expect(html).not.toContain(">All<");

    const activities = withProps(fixture(activitiesBlock, "filters"), {
      filterByType: false,
      filterByTagKinds: [],
      filterByPlace: false,
    });
    expect(chips(render(activities))).toEqual(["Fri 9", "Sat 10", "Sun 11"]);
  });

  it("gives a schedule's tag filter its kind's name, and a timetable keeps its day strip", () => {
    const calendar = render(fixture(scheduleBlock, "calendar"));
    expect(calendar).toContain('<div class="oa-filters" role="group" aria-label="Genre">');
    expect(chips(calendar)).toEqual(["Electronic", "French pop"]);

    const timetable = render(
      withProps(fixture(scheduleBlock, "timetable"), {
        filterByTagKind: "genre",
        filterLabel: { en: "Style" },
      }),
    );
    expect(timetable).toContain('href="/screens/golden?day=2027-07-10"');
    expect(timetable).toContain('<div class="oa-filters" role="group" aria-label="Style">');
  });

  it("draws one filter of more than six options as a bar of one control, and none of one option", () => {
    const options = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `Option ${i}` }));
    const bar = String(VisitorFilters({ filters: [{ name: "Genre", options: options(7) }] }));
    expect(controls(bar)).toEqual(["Genre"]);
    expect(chips(bar)).toEqual([]);
    const six = String(VisitorFilters({ filters: [{ name: "Genre", options: options(6) }] }));
    expect(chips(six)).toHaveLength(6);
    expect(
      VisitorFilters({
        filters: [
          { name: "Genre", options: options(1) },
          { name: "Day", options: [] },
        ],
      }),
    ).toBeNull();
  });
});
