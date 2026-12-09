// Runs packages/schema/vectors/filters.json, the cases the website and the apps also run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  filterCounts,
  filterKeeps,
  filterLayout,
  parseFilterPick,
  tagKindLabel,
  writeFilterPick,
} from "../src/index.ts";

interface Vectors {
  layout: { options: number[]; expected: "chips" | "bar" | null }[];
  picks: { written: string | null; options: string[]; kept: string[]; rewritten: string }[];
  lists: {
    name: string;
    options: Record<string, string[]>;
    items: { id: string; values: Record<string, string[]> }[];
    picks: Record<string, string[]>;
    expected: { kept: string[]; counts: Record<string, Record<string, number>> };
  }[];
  labels: { kind: string; expected: string }[];
}

const vectors = JSON.parse(
  readFileSync(new URL("../vectors/filters.json", import.meta.url), "utf8"),
) as Vectors;

describe("visitor filters", () => {
  it.each(vectors.layout.map((c) => [c.options.join(" "), c] as const))(
    "layout of [%s]",
    (_, c) => {
      expect(filterLayout(c.options)).toBe(c.expected);
    },
  );

  it.each(vectors.picks.map((c) => [String(c.written), c] as const))("pick %s", (_, c) => {
    const kept = parseFilterPick(c.written, c.options);
    expect(kept).toEqual(c.kept);
    expect(writeFilterPick(kept, c.options)).toBe(c.rewritten);
  });

  it.each(vectors.lists.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(c.items.filter((i) => filterKeeps(i.values, c.picks)).map((i) => i.id)).toEqual(
      c.expected.kept,
    );
    expect(
      filterCounts(
        c.options,
        c.items.map((i) => i.values),
        c.picks,
      ),
    ).toEqual(c.expected.counts);
  });

  it.each(vectors.labels.map((c) => [c.kind, c] as const))("label of %s", (_, c) => {
    expect(tagKindLabel(c.kind)).toBe(c.expected);
  });
});
