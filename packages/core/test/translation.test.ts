// Translation without a database: unit ids, state rules, list units, glossary matching,
// the XML reader's refusals, CSV, XLIFF writing and reading, and interface string override checks.
import { describe, expect, it } from "vitest";
import {
  fieldState,
  formatUnitId,
  overrideProblem,
  parseCsv,
  parseUnitId,
  parseXliff,
  parseXml,
  valueHash,
  writeCsv,
  XLIFF_NS,
  XmlError,
} from "../src/index.ts";

const ID = "3f0c2d8e-5a1b-4c7d-9e2f-0a1b2c3d4e5f";

describe("unit ids", () => {
  it("round-trip, with and without a list position", () => {
    for (const a of [
      { entityType: "session", entityId: ID, field: "title" },
      { entityType: "participant", entityId: ID, field: "links", index: 2, key: "label" as const },
      { entityType: "collection_item", entityId: ID, field: "blurb_2" },
    ]) {
      expect(parseUnitId(formatUnitId(a))).toEqual(a);
    }
    expect(
      formatUnitId({ entityType: "faq", entityId: ID, field: "details", index: 0, key: "value" }),
    ).toBe(`faq:${ID}:details:0:value`);
  });
});

describe("state rules", () => {
  const S = "en";
  const at = (t: string) => `2027-01-01T00:00:0${t}.000000Z`;
  const tr = (source: unknown, t = "1") => ({
    valueHash: "x",
    sourceLocale: S,
    sourceHash: valueHash(source),
    updatedAt: at(t),
  });

  it("current when translated from the source as it is, outdated once it changed", () => {
    const row = tr("Hi");
    expect(
      fieldState({ sourceLocale: S, sourceValue: "Hi", targetValue: "Salut", targetRow: row }),
    ).toBe("current");
    expect(
      fieldState({ sourceLocale: S, sourceValue: "Hello", targetValue: "Salut", targetRow: row }),
    ).toBe("outdated");
  });
});

describe("XML reader", () => {
  it("refuses a DTD, so external entities and entity bombs never expand", () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>`;
    const laughs = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><lolz>&lol3;</lolz>`;
    for (const doc of [xxe, laughs]) {
      expect(() => parseXml(doc)).toThrow(XmlError);
      try {
        parseXml(doc);
      } catch (err) {
        expect((err as XmlError).code).toBe("doctype_refused");
      }
    }
    // Without a DTD, an entity is undefined.
    expect(() => parseXml(`<r>&x;</r>`)).toThrow("undefined_entity");
  });
});

describe("CSV", () => {
  it("writes RFC 4180 and reads it back", () => {
    const rows = [
      ["id", "text"],
      ["a", 'He said "hi", then\r\nleft'],
      ["b", ""],
      ["c", "plain"],
    ];
    const text = writeCsv(rows, { bom: true });
    expect(text.startsWith("\uFEFFid,text\r\n")).toBe(true);
    expect(text).toContain('a,"He said ""hi"", then\r\nleft"\r\n');
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv("a,b\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(() => parseCsv('a,"b')).toThrow("invalid_csv");
    expect(() => parseCsv('a,b"c')).toThrow("invalid_csv");
  });
});

describe("XLIFF 2.0", () => {
  it("joins segments, keeps marked text and refuses codes it never wrote", () => {
    const doc = `<xliff xmlns="${XLIFF_NS}" version="2.0" srcLang="en" trgLang="fr"><file id="f">
      <unit id="a"><segment><source>One.</source><target>Un.</target></segment>
        <ignorable><source> </source></ignorable>
        <segment><source>Two.</source><target><mrk id="m" translate="no">Deux</mrk>.<sm id="s"/></target></segment></unit>
      <group id="g"><unit id="b"><segment><source>x</source><target>y<ph id="1"/></target></segment></unit></group>
      </file></xliff>`;
    expect(parseXliff(doc).units).toEqual([
      { id: "a", source: "One. Two.", target: "Un. Deux." },
      { id: "b", target: null, error: "unsupported_markup" },
    ]);
  });
});

describe("string overrides", () => {
  it("checks the id, the ICU syntax and the placeholders against the English message", () => {
    expect(overrideProblem("site", "site.error.notFound.title", "Programme")).toBeNull();
    expect(
      overrideProblem("site", "site.language.banner.text", "Cette page se lit en {language}."),
    ).toBeNull();
    expect(overrideProblem("site", "site.nope", "x")).toBe("unknown_message");
    expect(overrideProblem("app", "site.error.notFound.title", "x")).toBe("unknown_message");
    expect(overrideProblem("site", "toString", "x")).toBe("unknown_message");
    // The attribution is not an organizer's to reword.
    expect(overrideProblem("site", "site.attribution", "x")).toBe("unknown_message");
    expect(overrideProblem("site", "site.language.banner.text", "Cette page ({language")).toBe(
      "invalid_message",
    );
    expect(overrideProblem("site", "site.language.banner.text", "Cette page")).toBe(
      "placeholder_mismatch",
    );
    expect(overrideProblem("site", "site.language.banner.text", "{lang}")).toBe(
      "placeholder_mismatch",
    );
    expect(overrideProblem("site", "site.error.notFound.title", "Hi {name}")).toBe(
      "placeholder_mismatch",
    );
  });
});
