import { compileMessageOrThrow } from "@lingui/message-utils/compileMessage";
import { describe, expect, it } from "vitest";

import { createI18n, localeChain, msg } from "../src/index.ts";
import { createTranslator, type CompiledCatalog } from "../src/translator.ts";

const compiled: CompiledCatalog = {
  en: {
    "site.a": compileMessageOrThrow("Schedule"),
    "site.b": compileMessageOrThrow("{count, plural, one {# day} other {# days}}"),
    "site.c": compileMessageOrThrow("Buy tickets"),
  },
  fr: {
    "site.a": compileMessageOrThrow("Programme"),
    "site.b": compileMessageOrThrow("{count, plural, one {# jour} other {# jours}}"),
  },
  "fr-CA": { "site.a": compileMessageOrThrow("Horaire") },
};

describe("runtime", () => {
  it("builds the fallback chain", () => {
    expect(localeChain("fr-CA")).toEqual(["fr-CA", "fr", "en"]);
    expect(localeChain("zh-Hant-TW")).toEqual(["zh-Hant-TW", "zh-Hant", "zh", "en"]);
    expect(localeChain("en")).toEqual(["en"]);
  });

  it("falls back fr-CA, fr, en", () => {
    const { t } = createTranslator(compiled, "fr-CA");
    expect(t("site.a")).toBe("Horaire");
    expect(t("site.b", { count: 2 })).toBe("2 jours");
    expect(t("site.c")).toBe("Buy tickets");
  });

  it("lets organizer overrides win, with ICU", () => {
    const { t } = createTranslator(compiled, "fr", { "site.a": "Line-up", "site.b": "{count} j." });
    expect(t("site.a")).toBe("Line-up");
    expect(t("site.b", { count: 3 })).toBe("3 j.");
  });

  it("formats a descriptor not yet in the catalog from its English text", () => {
    const { t } = createI18n("site", "de");
    expect(t(msg("site.unknown", "Hello {name}"), { name: "Ana" })).toBe("Hello Ana");
    expect(t("site.unknown.id")).toBe("site.unknown.id");
  });
});
