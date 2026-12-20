import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  blockRegistry,
  contrastRatio,
  defaultTheme,
  defineBlock,
  field,
  fieldMeta,
  fixtureForm,
  fixtureSiteSnapshot,
  flattenSchema,
  Form,
  FORM_CONDITION_TYPES,
  FORM_FIELD_TYPES,
  formEmailKey,
  isFormEmail,
  linkTargetSchema,
  msg,
  named,
  sectionBlock,
  themeSchema,
  translatable,
  typeName,
} from "../src/index.ts";

const stored = blockRegistry.storedBlockSchema();
const wire = blockRegistry.blockSchema();

describe("flattening at any depth", () => {
  const item = named(
    "ThingItem",
    z.object({
      id: z.string(),
      caption: field(translatable(z.string()).optional(), {
        kind: "text",
        label: msg("field.thing.caption.label", "Caption"),
      }),
    }),
  );
  const schema = z
    .object({
      title: translatable(z.string()),
      plain: z.int(),
      link: linkTargetSchema.optional(),
      items: z.array(item).max(2),
    })
    .refine((v) => v.plain > 0, { path: ["plain"] });

  it("turns every translatable value into its value, and keeps names, metadata and checks", () => {
    const flat = flattenSchema(schema);
    const ok = {
      title: "T",
      plain: 1,
      link: { kind: "url", url: "https://a.example", label: "Go" },
      items: [{ id: "a", caption: "C" }, { id: "b" }],
    };
    expect(flat.parse(ok)).toEqual(ok);
    expect(flat.safeParse({ ...ok, title: { en: "T" } }).success).toBe(false);
    expect(flat.safeParse({ ...ok, plain: 0 }).success).toBe(false);
    expect(flat.safeParse({ ...ok, items: [ok.items[0], ok.items[0], ok.items[0]] }).success).toBe(
      false,
    );
    expect(flat.safeParse({ ...ok, link: { kind: "url", label: "Go" } }).success).toBe(false);
    const flatItem = (flat as z.ZodObject).shape.items.element as z.ZodObject;
    expect(typeName(flatItem)).toBe("ThingItem");
    expect(fieldMeta(flatItem.shape.caption!)).toEqual({
      kind: "text",
      label: { id: "field.thing.caption.label", message: "Caption" },
    });
  });
});

describe("contrast", () => {
  it("matches known WCAG values", () => {
    // Reference values from the WebAIM contrast checker.
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#0000ff", "#ffffff")).toBeCloseTo(8.59, 2);
    expect(contrastRatio("#ff0000", "#000000")).toBeCloseTo(5.25, 2);
  });
});

describe("theme", () => {
  it("refuses anything that could escape a stylesheet", () => {
    const base = defaultTheme();
    expect(
      themeSchema.safeParse({ ...base, colors: { primary: "red;}body{display:none" } }).success,
    ).toBe(false);
    expect(themeSchema.safeParse({ ...base, fonts: { body: "Comic Sans" } }).success).toBe(false);
    expect(themeSchema.safeParse({ ...base, radius: "huge" }).success).toBe(false);
    expect(themeSchema.safeParse({ colors: {}, fonts: {} }).success).toBe(false);
  });
});

describe("block definitions", () => {
  const all = blockRegistry.all();
  const fixtures = all.flatMap((d) => d.fixtures.map((f) => ({ d, f })));

  it("fixtures are valid stored blocks, and valid wire blocks once flattened", () => {
    for (const { d, f } of fixtures) {
      expect(f.block.type).toBe(d.type);
      expect(stored.parse(f.block), f.block.id).toEqual(f.block);
    }
    const flat = fixtureSiteSnapshot.pages![0]!.blocks;
    expect(flat).toHaveLength(fixtures.length);
    for (const b of flat) expect(wire.parse(b)).toEqual(b);
    expect(JSON.stringify(flat)).not.toMatch(/"(en|fr)":/);
    // French first, then the default locale; a value neither has is left out.
    const hero = flat.find((b) => b.id === "fx-hero-image")!;
    expect(hero.props).toMatchObject({ heading: "Festival démo", link: { label: "Billetterie" } });
    expect(flat.find((b) => b.id === "fx-hero-poster")!.props).toMatchObject({
      heading: "Line-up out now",
    });
    const grid = flat.find((b) => b.id === "fx-image-grid")!.props as { items: object[] };
    expect(grid.items).toEqual([
      { id: "a", imageId: "3ed1a000-0000-4000-8000-000000000001" },
      { id: "b", imageId: "3ed1a000-0000-4000-8000-000000000002", caption: "Sunset set" },
    ]);
  });

  it("only a section holds children, one level deep", () => {
    const text = { id: "t", type: "richText@1", props: {} };
    const section = (children: unknown[]) => ({ id: "s", type: "section@1", props: {}, children });
    for (const schema of [stored, wire]) {
      expect(schema.safeParse(section([text])).success).toBe(true);
      expect(schema.safeParse(section([{ ...section([]), id: "s2" }])).success).toBe(false);
      expect(schema.safeParse(section([{ id: "x", type: "nope@1", props: {} }])).success).toBe(
        false,
      );
      // Another block's `children` is not part of it.
      expect(schema.parse({ ...text, children: [text] })).toEqual(text);
    }
    expect(sectionBlock.children).toBe(true);
    expect(() =>
      defineBlock({
        type: "x@1",
        label: msg("block.x.label", "X"),
        surfaces: ["web"],
        variants: ["a"],
        props: z.object({}),
        fallback: "unwrap",
        fixtures: [],
      }),
    ).toThrow(/children/);
  });
});

describe("forms", () => {
  const form = (patch: object) => Form.schema.safeParse({ ...fixtureForm, ...patch }).success;
  const f = (patch: object) => ({ key: "a", type: "text", label: { en: "A" }, ...patch });
  const option = (value: string) => ({ value, label: { en: value } });

  it("fields: a showIf names an earlier select, multiselect or checkbox", () => {
    const target = (type: string) =>
      f({
        key: "t",
        type,
        options: type === "select" || type === "multiselect" ? [option("a")] : undefined,
      });
    const showIf = { field: "t", in: ["a"] };
    for (const type of FORM_FIELD_TYPES) {
      const readable = (FORM_CONDITION_TYPES as readonly string[]).includes(type);
      const answer = { field: "t", in: [type === "checkbox" ? "yes" : "a"] };
      expect(form({ fields: [target(type), f({ showIf: answer })] }), type).toBe(readable);
      // Every type takes a condition, the layout elements too.
      const options = type === "select" || type === "multiselect" ? [option("a")] : undefined;
      const ticked = { field: "t", in: ["yes"] };
      expect(
        form({ fields: [target("checkbox"), f({ type, options, showIf: ticked })] }),
        type,
      ).toBe(true);
    }
    expect(FORM_CONDITION_TYPES).toEqual(["select", "multiselect", "checkbox"]);
    // Not a later field, not itself, not an unknown one.
    expect(form({ fields: [f({ showIf }), target("select")] })).toBe(false);
    expect(form({ fields: [f({ type: "checkbox", showIf: { field: "a", in: ["yes"] } })] })).toBe(
      false,
    );
    expect(form({ fields: [target("select"), f({ showIf: { field: "x", in: ["a"] } })] })).toBe(
      false,
    );
    const cond = (value: unknown) => form({ fields: [target("select"), f({ showIf: value })] });
    expect(cond({ field: "t", in: [] })).toBe(false);
    expect(cond({ field: "t", in: ["a", "a"] })).toBe(false);
    expect(cond({ field: "t", in: [""] })).toBe(false);
    expect(cond({ field: "t" })).toBe(false);
    const many = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);
    const wide = (n: number) =>
      form({
        fields: [
          f({ key: "t", type: "select", options: many(50).map(option) }),
          f({ showIf: { field: "t", in: many(n) } }),
        ],
      });
    expect(wide(50)).toBe(true);
    expect(wide(51)).toBe(false);
  });

  it("an email address is one rule: any script, nothing a mail header reads as a separator", () => {
    for (const ok of [
      "ada@example.org",
      "jörg@müller.de",
      "用户@例子.广告",
      "a@b.c",
      "a..b@x.com",
      "first.last+tag@sub.example.co.uk",
      "o'neil@example.ie",
    ]) {
      expect(isFormEmail(ok), ok).toBe(true);
    }
    for (const bad of [
      "",
      "ada",
      "ada@example",
      "@example.org",
      "ada@",
      "ada@@example.org",
      "a@b@c.de",
      "ada @example.org",
      "ada@exa mple.org",
      "ada@example.org\nBcc: x@y.z",
      "ada@.example.org",
      "ada@example..org",
      "ada@example.org.",
      "a,b@example.org",
      "a@example.org,b",
      "<ada@example.org>",
      '"ada"@example.org',
      "ada;x@example.org",
      "mailto:ada@example.org",
      `${"a".repeat(250)}@b.de`,
    ]) {
      expect(isFormEmail(bad), bad).toBe(false);
    }
    expect(isFormEmail(`${"a".repeat(249)}@b.de`)).toBe(true);
    // Two spellings of an address share a key: trimmed, composed, lowercased.
    expect(formEmailKey("  Ann@Example.COM ")).toBe("ann@example.com");
    expect(formEmailKey("JÖRG@MÜLLER.DE")).toBe("jörg@müller.de");
    expect(formEmailKey("jo\u0308rg@mu\u0308ller.de")).toBe("jörg@müller.de");
    expect(formEmailKey("not an address")).toBeNull();
  });
});
