import { describe, expect, it } from "vitest";
import {
  androidName,
  androidValuesDir,
  buildAppStrings,
  emitAndroidStrings,
  emitXcstrings,
  type Messages,
} from "../src/strings.ts";

const catalog = (byLocale: Record<string, Record<string, string>>): Messages =>
  new Map(Object.entries(byLocale).map(([l, m]) => [l, new Map(Object.entries(m))]));

const xc = (byLocale: Record<string, Record<string, string>>) =>
  JSON.parse(emitXcstrings(buildAppStrings(catalog(byLocale)))).strings;

const android = (byLocale: Record<string, Record<string, string>>) =>
  emitAndroidStrings(buildAppStrings(catalog(byLocale)), Object.keys(byLocale));

describe("app strings", () => {
  it("maps plain text and text arguments", () => {
    const s = xc({
      en: { "app.a": "Hi", "app.b": "Times in {zone}, 100%" },
      fr: { "app.a": "Salut" },
    });
    expect(s["app.a"]).toEqual({
      extractionState: "manual",
      localizations: {
        en: { stringUnit: { state: "translated", value: "Hi" } },
        fr: { stringUnit: { state: "translated", value: "Salut" } },
      },
    });
    expect(s["app.b"].comment).toBe("Arguments: 1 zone (text)");
    expect(s["app.b"].localizations.en.stringUnit.value).toBe("Times in %@, 100%%");
  });

  it("maps a lone plural to plural variations of the whole string", () => {
    const s = xc({
      en: { "app.n": "Total: {count, plural, one {# item} other {# items}}" },
      fr: { "app.n": "{count, plural, one {# élément} many {# éléments} other {# éléments}}" },
    });
    expect(s["app.n"].localizations.en.variations.plural).toEqual({
      one: { stringUnit: { state: "translated", value: "Total: %lld item" } },
      other: { stringUnit: { state: "translated", value: "Total: %lld items" } },
    });
    expect(Object.keys(s["app.n"].localizations.fr.variations.plural)).toEqual([
      "one",
      "many",
      "other",
    ]);
  });

  it("maps a plural with other arguments to a substitution, numbered from English", () => {
    const s = xc({
      en: { "app.n": "{name} has {count, plural, one {# item} other {# items}}" },
      de: { "app.n": "{count, plural, one {Ein Element} other {# Elemente}} für {name}" },
    });
    expect(s["app.n"].comment).toBe("Arguments: 1 name (text), 2 count (integer)");
    expect(s["app.n"].localizations.en).toEqual({
      stringUnit: { state: "translated", value: "%1$@ has %#@count@" },
      substitutions: {
        count: {
          argNum: 2,
          formatSpecifier: "lld",
          variations: {
            plural: {
              one: { stringUnit: { state: "translated", value: "%arg item" } },
              other: { stringUnit: { state: "translated", value: "%arg items" } },
            },
          },
        },
      },
    });
    expect(s["app.n"].localizations.de.stringUnit.value).toBe("%#@count@ für %1$@");
  });

  it("writes Android resources with plurals expanded and text escaped", () => {
    const files = android({
      en: {
        "app.n": "{name} has {count, plural, one {# item} other {# items}}",
        "app.q": `It's "<b>" & @home`,
        "app.p": "@100%",
      },
      "pt-BR": { "app.n": "{name} tem {count, plural, one {# item} other {# itens}}" },
    });
    expect(Object.keys(files)).toEqual(["values/strings.xml", "values-pt-rBR/strings.xml"]);
    const en = files["values/strings.xml"]!;
    expect(en).toContain('<plurals name="app_n">');
    expect(en).toContain('<item quantity="one">%1$s has %2$d item</item>');
    expect(en).toContain('<item quantity="other">%1$s has %2$d items</item>');
    expect(en).toContain(`<string name="app_q">It\\'s \\"&lt;b&gt;\\" &amp; @home</string>`);
    expect(en).toContain('<string name="app_p" formatted="false">\\@100%</string>');
  });

  it("names Android resources and locale directories", () => {
    expect(androidName("app.schedule.time-zone")).toBe("app_schedule_time_zone");
    expect(androidValuesDir("en")).toBe("values");
    expect(androidValuesDir("fr")).toBe("values-fr");
    expect(androidValuesDir("en-XA")).toBe("values-en-rXA");
    expect(androidValuesDir("es-419")).toBe("values-es-r419");
    expect(androidValuesDir("zh-Hant")).toBe("values-b+zh+Hant");
  });

  it("fails on ICU it cannot map faithfully", () => {
    const fails = (en: string, fr?: string) => () =>
      buildAppStrings(catalog({ en: { "app.x": en }, ...(fr ? { fr: { "app.x": fr } } : {}) }));
    expect(fails("{n, select, a {A} other {B}}")).toThrow(/not supported/);
    expect(fails("{n, plural, =0 {none} other {#}}")).toThrow(/not a CLDR category/);
    expect(fails("{n, plural, offset:1 one {#} other {#}}")).toThrow(/offset/);
    expect(fails("{n, plural, one {#} other {#}} {m, plural, one {#} other {#}}")).toThrow(
      /more than one plural/,
    );
    expect(fails("{n, plural, one {#}}")).toThrow(/other/);
    expect(fails("Hi {name}", "Salut {nom}")).toThrow(/fr\.po, app\.x: \{nom\} is not an argument/);
    expect(fails("Hi {name")).toThrow(/en\.po/);
  });
});
