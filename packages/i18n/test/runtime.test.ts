import { compileMessageOrThrow } from "@lingui/message-utils/compileMessage";
import { describe, expect, it } from "vitest";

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
});
