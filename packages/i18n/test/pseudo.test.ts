import { describe, expect, it } from "vitest";

import { pseudoLocalize } from "../tools/pseudo.ts";
import { createTranslator } from "../src/translator.ts";
import { compileMessageOrThrow } from "@lingui/message-utils/compileMessage";

const format = (locale: string, message: string, values: Record<string, unknown>) =>
  createTranslator({ [locale]: { m: compileMessageOrThrow(message) } }, locale).t("m", values);

describe("en-XA pseudo-locale", () => {
  it("accents, lengthens by about 40% and brackets en-XA", () => {
    const out = pseudoLocalize("Add to favorites");
    expect(out).toBe("[Åðð ţö ƒåṽöŕîţéš one two]");
    expect(out.length).toBeGreaterThanOrEqual(Math.floor("Add to favorites".length * 1.4));
  });

  it("keeps ICU placeholders, plurals, select and # working", () => {
    const source =
      "{name} saved {count, plural, =0 {no sessions} one {# session} other {# sessions}} on {day, select, sat {Saturday} other {another day}}";
    const pseudo = pseudoLocalize(source);
    expect(() => compileMessageOrThrow(pseudo)).not.toThrow();
    const one = format("en-XA", pseudo, { name: "Ana", count: 1, day: "sat" });
    const many = format("en-XA", pseudo, { name: "Ana", count: 5, day: "sun" });
    expect(one).toContain("Ana");
    expect(one).toContain("1");
    expect(many).toContain("5");
    expect(one).not.toContain("{");
    expect(format("en-XA", pseudo, { name: "Ana", count: 0, day: "sat" })).toBe(
      "[Ana šåṽéð ñö šéššîöñš öñ Šåţûŕðåý one two three four]",
    );
  });

  it("keeps escaped quotes and braces literal", () => {
    const source = "It''s '{'raw'}' for {name}";
    const pseudo = pseudoLocalize(source);
    expect(format("en-XA", pseudo, { name: "x" })).toBe("[Îţ'š {ŕåŵ} ƒöŕ x one two]");
  });

  it("leaves an empty message empty", () => {
    expect(pseudoLocalize("")).toBe("");
  });
});
