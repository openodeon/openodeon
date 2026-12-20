// Runs packages/schema/vectors/collections.json, the cases the Rust port also runs.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { presentActivityFields, presentCollectionItem } from "../src/index.ts";

interface Vectors {
  present: { name: string; schema: unknown; item: { data?: unknown }; expected: unknown }[];
  activityFields: { name: string; schema: unknown; data: unknown; expected: unknown }[];
}

const vectors = JSON.parse(
  readFileSync(new URL("../vectors/collections.json", import.meta.url), "utf8"),
) as Vectors;

it("presentCollectionItem", () => {
  for (const c of vectors.present) {
    expect(presentCollectionItem(c.schema, c.item), c.name).toEqual(c.expected);
  }
});

it("presentActivityFields", () => {
  for (const c of vectors.activityFields) {
    expect(presentActivityFields(c.schema, c.data), c.name).toEqual(c.expected);
  }
});
