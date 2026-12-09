import { CUSTOM_FEED, ENTITY_LIST, FEED_COLLECTIONS } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { flattenData, picker, pickValue } from "../src/feed-items.ts";
import { loadCore } from "../src/index.ts";
import { feedOfWrites, resourceDefs } from "../src/resources/defs.ts";

const event = { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] };

describe("picking a translatable value", () => {
  it("takes the first locale of the chain that holds a text or a list, whole", () => {
    expect(pickValue({ fr: "Bonjour", en: "Hello" }, ["fr-CA", "fr", "en"])).toBe("Bonjour");
    expect(pickValue({ fr: "", en: "Hello" }, ["fr", "en"])).toBe("Hello");
    // A list is one locale's, never two merged; an empty one is no value.
    expect(pickValue({ fr: [], en: [{ role: "Director" }] }, ["fr", "en"])).toEqual([
      { role: "Director" },
    ]);
    expect(pickValue({ de: "Hallo" }, ["fr", "en"])).toBeUndefined();
    expect(pickValue({ fr: 3 }, ["fr"])).toBeUndefined();
  });

  it("looks along the chain, then in the event's other enabled locales", () => {
    const text = picker(loadCore(), "fr-CA", event);
    expect(text.chain).toEqual(["fr-CA", "fr", "en"]);
    expect(text.wider).toEqual(["fr-CA", "fr", "en", "de"]);
    expect(text.required({ de: "Hallo" })).toBe("Hallo");
    expect(text.required({ en: "Hello", fr: "Bonjour" })).toBe("Bonjour");
    expect(text.required({ es: "Hola" })).toBe("");
    expect(text.required(null)).toBe("");
  });
});

describe("flattening data against a JSON Schema", () => {
  const schema = {
    type: "object",
    properties: {
      name: { type: "string", "x-odeon-translatable": true },
      menu: { type: "string", "x-odeon-translatable": true },
      price: { type: "number" },
    },
    required: ["name"],
  };
  const text = { chain: ["fr", "en"], wider: ["fr", "en", "de"] };

  it("flattens translatable properties along the chain and keeps the others", () => {
    expect(
      flattenData(schema, { name: { en: "Crêpes" }, menu: { fr: "Sucré" }, price: 4 }, text),
    ).toEqual({ name: "Crêpes", menu: "Sucré", price: 4 });
  });

  it("takes a required value from another enabled locale, an optional one never", () => {
    expect(flattenData(schema, { name: { de: "Pfannkuchen" }, menu: { de: "Süß" } }, text)).toEqual(
      { name: "Pfannkuchen" },
    );
  });

  it("leaves data as it is without a schema", () => {
    expect(flattenData(null, { name: { en: "x" } }, text)).toEqual({ name: { en: "x" } });
  });
});

describe("the served resources", () => {
  it("are the served entities of the schema's list, one definition per feed", () => {
    const served = resourceDefs.filter((d) => d.feed);
    expect(served.map((d) => d.feed!.name).sort()).toEqual(
      [...FEED_COLLECTIONS, CUSTOM_FEED].sort(),
    );
    for (const def of served) {
      const entry = ENTITY_LIST.find((e) => "feed" in e && e.feed.name === def.feed!.name)!;
      expect(def.entity.name, def.name).toBe(entry.name);
      // A feed is named like the resource it serves.
      if (def.feed!.name !== CUSTOM_FEED) expect(def.name).toBe(def.feed!.name);
    }
  });

  it("are served through their entries exactly when the list says so", () => {
    const through = resourceDefs.filter((d) => d.feed && d.entries).map((d) => d.name);
    expect(through).toEqual(["participants", "activities", "places", "partners", "promos"]);
    for (const name of through) {
      const def = resourceDefs.find((d) => d.name === name)!;
      expect(def.feed!.scope, name).toBe("edition");
      expect(feedOfWrites(def), name).toBeNull();
      const entries = resourceDefs.find((d) => d.tableName === def.entries!.table)!;
      expect(feedOfWrites(entries), name).toBe(name);
    }
  });
});
