import { describe, expect, it } from "vitest";
import { flattenData, picker } from "../src/feed-items.ts";
import { loadCore } from "../src/index.ts";

const event = { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] };

describe("picking a translatable value", () => {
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

  it("takes a required value from another enabled locale, an optional one never", () => {
    expect(flattenData(schema, { name: { de: "Pfannkuchen" }, menu: { de: "Süß" } }, text)).toEqual(
      { name: "Pfannkuchen" },
    );
  });
});
