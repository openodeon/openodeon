// Runs packages/schema/vectors/collections.json, the cases the Rust port also runs.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fixtureActivities,
  fixtureActivityTypes,
  fixtureCollection,
  fixtureCollectionItems,
  presentActivityFields,
  presentCollectionItem,
} from "../src/index.ts";

interface Vectors {
  present: { name: string; schema: unknown; item: { data?: unknown }; expected: unknown }[];
  activityFields: { name: string; schema: unknown; data: unknown; expected: unknown }[];
}

const vectors = JSON.parse(
  readFileSync(new URL("../vectors/collections.json", import.meta.url), "utf8"),
) as Vectors;

describe("presentCollectionItem", () => {
  it.each(vectors.present.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(presentCollectionItem(c.schema, c.item)).toEqual(c.expected);
  });

  it("presents the fixture collection by its roles", () => {
    const item = fixtureCollectionItems[0]!;
    const data = { ...item.data, menu: "Sweet and savoury crêpes." };
    const p = presentCollectionItem(fixtureCollection.jsonSchema, { data });
    expect(p.title).toBe("La Crêpe Mobile");
    expect(p.text).toBe("Sweet and savoury crêpes.");
    expect(p.fields.map((f) => [f.name, f.label, f.value.kind])).toEqual([
      ["cuisines", "Cuisines", "list"],
      ["placeId", "Pitch", "ref"],
      ["priceFrom", "Price from", "number"],
      ["vegetarian", "Vegetarian", "boolean"],
    ]);
  });
});

describe("presentActivityFields", () => {
  it.each(vectors.activityFields.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(presentActivityFields(c.schema, c.data)).toEqual(c.expected);
  });

  it("presents the fixture show's fields, credits flattened to one locale", () => {
    const choir = fixtureActivities[2]!;
    const type = fixtureActivityTypes.find((t) => t.id === choir.activityTypeId)!;
    const data = {
      ...choir.data,
      country: "France",
      credits: (choir.data!.credits as { en: unknown }).en,
    };
    expect(presentActivityFields(type.jsonSchema, data)).toEqual([
      { name: "country", label: "Country", value: { kind: "text", value: "France" } },
      {
        name: "credits",
        label: "Credits",
        value: { kind: "credits", credits: [{ role: "Conductor", names: ["Inès Laurent"] }] },
      },
    ]);
  });
});
