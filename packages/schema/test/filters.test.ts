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
  it("lay their options out", () => {
    for (const c of vectors.layout) {
      expect(filterLayout(c.options), c.options.join(" ")).toBe(c.expected);
    }
  });

  it("read a pick and write it back", () => {
    for (const c of vectors.picks) {
      const kept = parseFilterPick(c.written, c.options);
      expect(kept, String(c.written)).toEqual(c.kept);
      expect(writeFilterPick(kept, c.options), String(c.written)).toBe(c.rewritten);
    }
  });

  it("keep and count the items of a list", () => {
    for (const c of vectors.lists) {
      const kept = c.items.filter((i) => filterKeeps(i.values, c.picks)).map((i) => i.id);
      expect(kept, c.name).toEqual(c.expected.kept);
      const values = c.items.map((i) => i.values);
      expect(filterCounts(c.options, values, c.picks), c.name).toEqual(c.expected.counts);
    }
  });

  it("label a kind of tag", () => {
    for (const c of vectors.labels) expect(tagKindLabel(c.kind), c.kind).toBe(c.expected);
  });
});
