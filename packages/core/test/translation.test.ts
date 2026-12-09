// Translation without a database: unit ids, state rules, list units, glossary matching,
// the XML reader's refusals, CSV, XLIFF writing and reading, and interface string override checks.
import { describe, expect, it } from "vitest";
import {
  fieldState,
  formatUnitId,
  matchTerms,
  overrideProblem,
  parseCsv,
  parseUnitId,
  parseXliff,
  parseXml,
  toCsv,
  toXliff,
  valueHash,
  writeCsv,
  XLIFF_NS,
  XmlError,
} from "../src/index.ts";
import { fieldUnits, textIssue, type FieldSpec } from "../src/translation/units.ts";
import { parseCsvImport } from "../src/translation/exchange.ts";
import { formItemId, formLeaves } from "@openodeon/document";
import type { TranslationUnit } from "../src/translation/view.ts";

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

  it("refuses anything else", () => {
    for (const bad of [
      "",
      `session:${ID}`,
      `session:${ID.toUpperCase()}:title`,
      `session:not-a-uuid:title`,
      `Session:${ID}:title`,
      `session:${ID}:title:0`,
      `session:${ID}:links:-1:label`,
      `session:${ID}:links:01:label`,
      `session:${ID}:links:0:url`,
      `session:${ID}:ti tle`,
      `session:${ID}:title:0:label:x`,
    ]) {
      expect(parseUnitId(bad), bad).toBeNull();
    }
  });
});

describe("activity unit ids", () => {
  it("name a property of an activity's data and the label of a type's role", () => {
    for (const a of [
      { entityType: "activity", entityId: ID, field: "data:country" },
      { entityType: "activity_type", entityId: ID, field: "roles:director:label" },
      { entityType: "activity_type", entityId: ID, field: "roles:sound-design:label" },
    ]) {
      expect(parseUnitId(formatUnitId(a))).toEqual(a);
    }
    // A custom property named like them is still a field.
    expect(parseUnitId(`collection_item:${ID}:roles`)).toMatchObject({ field: "roles" });
    for (const bad of [
      `activity:${ID}:data:`,
      `activity:${ID}:data:2fast`,
      `activity:${ID}:data:a-b`,
      `activity_type:${ID}:roles:Director:label`,
      `activity_type:${ID}:roles:director:name`,
      `activity_type:${ID}:roles:director`,
    ]) {
      expect(parseUnitId(bad), bad).toBeNull();
    }
  });
});

describe("path unit ids", () => {
  it("a page, the site and a form name a leaf by its path of keys and item ids", () => {
    for (const a of [
      { entityType: "page", entityId: ID, field: "title" },
      { entityType: "page", entityId: ID, field: "blocks:hero:heading" },
      { entityType: "page", entityId: ID, field: "blocks:b_1-x:items:0:caption" },
      { entityType: "site", entityId: ID, field: "navigation:about:label" },
      { entityType: "form", entityId: ID, field: "fields:topic:options:.79ec38d5416d6bda:label" },
    ]) {
      expect(parseUnitId(formatUnitId(a))).toEqual(a);
      expect(formatUnitId(a)).toMatch(/^[\w.:-]+$/);
    }
    for (const bad of [
      `page:${ID}`,
      `page:${ID}:`,
      `page:${ID}:blocks::heading`,
      `page:${ID}:blocks:he ro:heading`,
      `page:${ID.toUpperCase()}:title`,
      `site:${ID}:${"x".repeat(65)}`,
      `form:${ID}:${Array.from({ length: 80 }, () => "abcde").join(":")}`,
    ]) {
      expect(parseUnitId(bad), bad).toBeNull();
    }
  });

  it("a form's items are named by key and value, a value that cannot be a path part by its hash", () => {
    expect(formItemId({ key: "topic" })).toBe("topic");
    expect(formItemId({ value: "press" })).toBe("press");
    expect(formItemId({ value: "Press & media" })).toMatch(/^\.[0-9a-f]{16}$/);
    expect(formItemId({ value: "a:b" })).toMatch(/^\.[0-9a-f]{16}$/);
    expect(formItemId({ value: ".hidden" })).toMatch(/^\.[0-9a-f]{16}$/);
    expect(formItemId({ value: "Press & media" })).toBe(formItemId({ value: "Press & media" }));
    expect(formItemId({})).toBeUndefined();
    const form = {
      fields: [
        {
          key: "topic",
          label: { en: "Topic" },
          options: [{ value: "a b", label: { en: "A", fr: "Ah" } }],
        },
      ],
      submitLabel: { en: "Send" },
    };
    expect(formLeaves(form)).toEqual({
      "fields:topic:label": { en: "Topic" },
      [`fields:topic:options:${formItemId({ value: "a b" })}:label`]: { en: "A", fr: "Ah" },
      submitLabel: { en: "Send" },
    });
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

  it("missing without a target value", () => {
    expect(fieldState({ sourceLocale: S, sourceValue: "Hi", targetValue: undefined })).toBe(
      "missing",
    );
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

  it("outdated when translated from another locale (the default changed)", () => {
    const row = { ...tr("Hi"), sourceLocale: "de" };
    expect(
      fieldState({ sourceLocale: S, sourceValue: "Hi", targetValue: "Salut", targetRow: row }),
    ).toBe("outdated");
  });

  it("an original is outdated when the source was written after it", () => {
    const orig = (t: string) => ({
      valueHash: "x",
      sourceLocale: null,
      sourceHash: null,
      updatedAt: at(t),
    });
    const base = { sourceLocale: S, sourceValue: "Hi", targetValue: "Salut" };
    expect(fieldState({ ...base, targetRow: orig("2"), sourceRow: orig("1") })).toBe("current");
    expect(fieldState({ ...base, targetRow: orig("1"), sourceRow: orig("2") })).toBe("outdated");
    expect(fieldState({ ...base, targetRow: orig("1"), sourceRow: orig("1") })).toBe("current");
  });

  it("an untracked value counts as current", () => {
    expect(fieldState({ sourceLocale: S, sourceValue: "Hi", targetValue: "Salut" })).toBe(
      "current",
    );
  });
});

describe("list units", () => {
  const links: FieldSpec = {
    field: "links",
    kind: "links",
    labelId: "field.common.links.label",
    title: null,
    maxLength: null,
    minLength: null,
  };
  const details: FieldSpec = { ...links, field: "details", kind: "details" };
  const base = { entityType: "participant", entityId: ID };
  const src = [
    { kind: "website", url: "https://a.test", label: "Site" },
    { kind: "music", url: "https://b.test" },
    { kind: "video", url: "https://c.test", label: "Live" },
  ];

  it("a link label per labelled link, with its kind and address", () => {
    const units = fieldUnits(links, base, src, undefined, "missing");
    expect(units.map((u) => formatUnitId(u.address))).toEqual([
      `participant:${ID}:links:0:label`,
      `participant:${ID}:links:2:label`,
    ]);
    expect(units[1]).toMatchObject({
      source: "Live",
      target: null,
      state: "missing",
      link: { kind: "video", url: "https://c.test" },
    });
  });

  it("label and value of each detail; a missing string is missing on its own", () => {
    const units = fieldUnits(
      details,
      base,
      [{ label: "Origin", value: "Lyon" }],
      [{ label: "Origine" }],
      "current",
    );
    expect(units.map((u) => [u.address.key, u.source, u.target, u.state])).toEqual([
      ["label", "Origin", "Origine", "current"],
      ["value", "Lyon", null, "missing"],
    ]);
  });

  it("a target list of another length is reported, every unit outdated", () => {
    const units = fieldUnits(
      links,
      base,
      src,
      [{ kind: "website", url: "https://a.test", label: "x" }],
      "current",
    );
    expect(units.every((u) => u.state === "outdated" && u.listMismatch && u.target === null)).toBe(
      true,
    );
  });

  it("checks texts against the limits", () => {
    const title: FieldSpec = { ...links, field: "title", kind: "text", maxLength: 5 };
    expect(textIssue(title, "Salut")).toBeNull();
    expect(textIssue(title, "Saluts")).toBe("too_long");
    expect(textIssue(title, "")).toBe("empty");
    expect(textIssue({ ...title, maxLength: null }, "x".repeat(65_537))).toBe("too_long");
    expect(textIssue({ ...title, maxLength: null }, "see data:text/html,<b>")).toBe("data_uri");
    expect(textIssue({ ...title, kind: "slug", maxLength: null }, "Le Programme")).toBe(
      "invalid_slug",
    );
    // Code points, not UTF-16 units.
    expect(textIssue(title, "😀😀😀😀😀")).toBeNull();
  });
});

describe("glossary matching", () => {
  const terms = [
    { term: "Night Owls" },
    { term: "Owl" },
    { term: "Scène" },
    { term: "東京" },
    { term: "C++" },
  ];
  const hits = (text: string) => matchTerms(text, terms).map((t) => t.term);

  it("is case-insensitive and respects word boundaries", () => {
    expect(hits("Tonight: NIGHT OWLS live")).toEqual(["Night Owls"]);
    expect(hits("an owl, then owls")).toEqual(["Owl"]);
    expect(hits("bowl")).toEqual([]);
    expect(hits("owl_x")).toEqual([]);
  });

  it("works on Unicode text, composed or not", () => {
    expect(hits("la grande scène")).toEqual(["Scène"]);
    expect(hits("la grande sce\u0300ne")).toEqual(["Scène"]);
    expect(hits("scènes")).toEqual([]);
    expect(hits("ようこそ東京へ")).toEqual(["東京"]);
    expect(hits("learn C++ today")).toEqual(["C++"]);
  });
});

describe("XML reader", () => {
  it("reads namespaces, attributes, entities, CDATA and character references", () => {
    const root = parseXml(
      `\uFEFF<?xml version="1.0"?><!-- c --><r xmlns="urn:a" xmlns:b="urn:b" a='1 &amp; 2'>x &lt;y&gt; &#233;&#x1F600;<![CDATA[<raw>&amp;]]><b:e/>\r\nz</r>`,
    );
    expect(root).toMatchObject({ local: "r", ns: "urn:a", attrs: { a: "1 & 2" } });
    expect(root.children[0]).toBe("x <y> é😀<raw>&amp;");
    expect(root.children[1]).toMatchObject({ local: "e", ns: "urn:b" });
    expect(root.children[2]).toBe("\nz");
  });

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

  it("refuses broken documents", () => {
    for (const [doc, code] of [
      ["<r><a></r>", "mismatched_tag"],
      ["<r>", "unclosed_tag"],
      ["<r/><s/>", "multiple_roots"],
      ["<r>a & b</r>", "invalid_entity"],
      ["<r>&#0;</r>", "invalid_char_ref"],
      ["<r>\u0001</r>", "invalid_char"],
      ["<p:r/>", "unbound_prefix"],
      ["<r a='1' a='2'/>", "duplicate_attribute"],
      ["text", "text_outside_root"],
      ["", "no_root"],
      [`${"<a>".repeat(100)}${"</a>".repeat(100)}`, "too_deep"],
    ] as const) {
      expect(() => parseXml(doc), doc.slice(0, 20)).toThrow(code);
    }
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

function unit(over: Partial<TranslationUnit> = {}): TranslationUnit {
  return {
    id: `session:${ID}:description`,
    entityType: "session",
    entityId: ID,
    field: "description",
    sourceLocale: "en",
    locale: "fr",
    state: "outdated",
    source: "# Title\n\n*Bold* <b>html</b> & `code`\r\nline\twith tab \u0007 bell",
    sourceHash: "h",
    target: "# Titre ]]> <!DOCTYPE x>",
    context: {
      entityLabel: "Opening <night>",
      fieldLabelId: "field.session.description.label",
      fieldTitle: null,
      kind: "markdown",
      maxBytes: 65_536,
      maxLength: null,
    },
    glossary: [{ id: ID, term: "Night Owls", rule: "keep" }],
    ...over,
  };
}

describe("XLIFF 2.0", () => {
  it("writes a core document: one file per entity, notes, states, preserved text", () => {
    const units = [
      unit(),
      unit({
        id: `session:${ID}:title`,
        field: "title",
        state: "missing",
        source: "Opening",
        target: null,
      }),
      unit({
        id: `participant:${ID}:links:0:label`,
        entityType: "participant",
        field: "links",
        index: 0,
        key: "label",
        state: "current",
        source: "Site",
        target: "Site web",
        context: {
          ...unit().context,
          kind: "text",
          list: "links",
          link: { kind: "website", url: "https://a.test/?a=1&b=2" },
        },
        glossary: [],
      }),
    ];
    const xml = toXliff("en", "fr", units);
    const root = parseXml(xml);
    expect(root).toMatchObject({
      local: "xliff",
      ns: XLIFF_NS,
      attrs: { version: "2.0", srcLang: "en", trgLang: "fr" },
    });
    const files = root.children.filter((c) => typeof c !== "string");
    expect(files.map((f) => (f as { attrs: Record<string, string> }).attrs.id)).toEqual([
      `session.${ID}`,
      `participant.${ID}`,
    ]);
    expect(xml).toContain(`<segment state="initial" subState="odeon:outdated">`);
    expect(xml).toContain(`<segment state="initial" subState="odeon:missing">`);
    expect(xml).toContain(`<segment state="translated" subState="odeon:current">`);
    expect(xml).toContain(`<cp hex="0007"/>`);
    expect(xml).toContain(`&#13;`);
    expect(xml).toContain(`<note category="glossary">Night Owls: keep</note>`);
    // Every unit id is an NMTOKEN, unique in its file.
    for (const m of xml.matchAll(/<unit id="([^"]+)"/g)) expect(m[1]).toMatch(/^[\w.:-]+$/);

    // Read back: same ids, the exact texts (markdown, CR, control characters), missing has no target.
    const parsed = parseXliff(xml);
    expect(parsed).toMatchObject({ srcLang: "en", trgLang: "fr" });
    expect(parsed.units).toEqual([
      { id: units[0]!.id, source: units[0]!.source, target: units[0]!.target },
      { id: units[1]!.id, source: "Opening", target: null },
      { id: units[2]!.id, source: "Site", target: "Site web" },
    ]);
  });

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

  it("refuses other XML and XLIFF 1.2", () => {
    expect(() => parseXliff("<html/>")).toThrow("invalid_xliff");
    expect(() =>
      parseXliff(`<xliff xmlns="urn:oasis:names:tc:xliff:document:1.2" version="1.2"/>`),
    ).toThrow("invalid_xliff");
    expect(() => parseXliff(`<xliff xmlns="${XLIFF_NS}" version="2.1"/>`)).toThrow(
      "unsupported_xliff_version",
    );
    expect(() =>
      parseXliff(`<!DOCTYPE x [<!ENTITY a "b">]><xliff xmlns="${XLIFF_NS}" version="2.0"/>`),
    ).toThrow("invalid_xliff");
  });
});

describe("CSV export and import", () => {
  it("one row per unit under a header; reads by column name and checks the locale", () => {
    const csv = toCsv([
      unit(),
      unit({ id: `session:${ID}:title`, state: "missing", target: null, source: "Hi" }),
    ]);
    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([
      "id",
      "source_locale",
      "target_locale",
      "state",
      "entity",
      "field",
      "kind",
      "max_length",
      "max_bytes",
      "glossary",
      "source",
      "target",
    ]);
    expect(rows[1]![10]).toBe(unit().source);
    expect(rows[2]![11]).toBe("");
    const back = parseCsvImport(csv, "fr");
    expect(back.units.map((u) => [u.id, u.source, u.target, u.error])).toEqual([
      [unit().id, unit().source, unit().target, undefined],
      [`session:${ID}:title`, "Hi", "", undefined],
    ]);
    expect(parseCsvImport(csv, "de").units.every((u) => u.error === "locale_mismatch")).toBe(true);
    expect(() => parseCsvImport("a,b\r\n1,2\r\n", "fr")).toThrow("invalid_csv");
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
