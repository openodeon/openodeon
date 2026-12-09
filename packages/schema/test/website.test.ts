import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  blockRegistry,
  contrastRatio,
  contractJsonSchema,
  defaultTheme,
  defineBlock,
  detailPageClashes,
  feeds,
  field,
  fieldMeta,
  fixtureEdition,
  fixtureForm,
  fixturePages,
  fixtureParticipants,
  fixturePlaces,
  fixtureSite,
  fixtureSiteSnapshot,
  flattenSchema,
  Form,
  FORM_CONDITION_TYPES,
  FORM_FIELD_TYPES,
  FORM_LAYOUT_TYPES,
  FORM_PLACEHOLDER_TYPES,
  formFieldSchema,
  formPrivateEntities,
  FormSettings,
  FormSubmission,
  formEmailKey,
  hasAlwaysAskedEmail,
  isFormEmail,
  isFormAnswerType,
  HEX_COLOR,
  layoutSnapshotSchema,
  linkTargetItemSchema,
  linkTargetOf,
  linkTargetSchema,
  LIST_ITEMS_MAX,
  MIN_TEXT_CONTRAST,
  msg,
  named,
  Page,
  PAGE_BLOCKS_MAX,
  parseMarkdownLinkRef,
  Participant,
  Place,
  PushNotification,
  relativeLuminance,
  scheduleBlock,
  sectionBlock,
  Site,
  siteVersionBodySchema,
  slug,
  snapshotName,
  themeContrastIssues,
  themeSchema,
  translatable,
  translatablePaths,
  typeName,
  type StoredBlock,
} from "../src/index.ts";

const PAGE = "9a9e0000-0000-4000-8000-000000000001";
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

  it("lists the translatable paths", () => {
    expect(translatablePaths(schema)).toEqual(["title", "link.label", "items.*.caption"]);
    expect(translatablePaths(z.object({ a: z.string() }))).toEqual([]);
  });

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

  it("returns a schema without translatable values as it is, and the same result each time", () => {
    const plain = z.object({ a: z.string(), b: z.array(z.object({ c: z.int() })) });
    expect(flattenSchema(plain)).toBe(plain);
    expect(flattenSchema(schema)).toBe(flattenSchema(schema));
  });

  it("a flat name replaces the type name in the flattened form", () => {
    expect(typeName(formFieldSchema)).toBe("FormField");
    expect(typeName(flattenSchema(formFieldSchema))).toBe("FormFieldItem");
  });
});

describe("link targets", () => {
  it("hold exactly the fields of their kind", () => {
    const ok = [
      { kind: "page", pageId: PAGE },
      { kind: "screen", screenId: "programme" },
      { kind: "entity", entity: "participant", id: PAGE, label: { en: "Her page" } },
      { kind: "form", formId: fixtureForm.id },
      { kind: "url", url: "https://festival.example/x" },
      { kind: "email", email: "hello@festival.example" },
      { kind: "phone", phone: "+33 (0)1 23.45-67" },
    ];
    for (const l of ok) expect(linkTargetSchema.parse(l)).toEqual(l);
    const bad = [
      { kind: "page" },
      { kind: "page", pageId: PAGE, url: "https://a.example" },
      { kind: "screen" },
      { kind: "screen", screenId: "not a screen id" },
      { kind: "screen", screenId: "programme", pageId: PAGE },
      { kind: "entity", entity: "participant" },
      { kind: "entity", entity: "faq", id: PAGE },
      { kind: "form" },
      { kind: "form", formId: "contact" },
      { kind: "form", formId: fixtureForm.id, id: fixtureForm.id },
      { kind: "url", url: "/programme" },
      { kind: "url", url: "javascript:alert(1)" },
      { kind: "email", email: "nope" },
      { kind: "phone", phone: "call me" },
      { kind: "path", path: "/x" },
      { kind: "url", url: "https://a.example", label: "Go" },
    ];
    for (const l of bad)
      expect(linkTargetSchema.safeParse(l).success, JSON.stringify(l)).toBe(false);
  });

  it("the website refuses a link to a screen of the app", () => {
    const screen = { kind: "screen", screenId: "programme" };
    const button = (link: unknown) => [{ id: "go", type: "button@1", props: { link } }];
    const blocks = blockRegistry.pageBlocksSchema();
    expect(blocks.safeParse(button({ kind: "page", pageId: PAGE })).success).toBe(true);
    expect(blocks.safeParse(button(screen)).success).toBe(false);
    const site = (changes: Record<string, unknown>) =>
      Site.schema.safeParse({ ...fixtureSite, ...changes }).success;
    expect(site({})).toBe(true);
    expect(site({ headerButton: screen })).toBe(false);
    expect(site({ privacyLink: screen })).toBe(false);
    expect(site({ navigation: [{ id: "a", link: screen, children: [] }] })).toBe(false);
    expect(site({ navigation: [{ id: "a", children: [{ id: "b", link: screen }] }] })).toBe(false);
    expect(site({ footer: { links: [{ id: "a", link: screen }] } })).toBe(false);
  });

  it("to a form, are taken on the website and in the app", () => {
    const form = { kind: "form", formId: fixtureForm.id };
    const button = [{ id: "go", type: "button@1", props: { link: form } }];
    expect(blockRegistry.pageBlocksSchema().safeParse(button).success).toBe(true);
    expect(blockRegistry.pageBlocksSchema("app").safeParse(button).success).toBe(true);
    expect(Site.schema.safeParse({ ...fixtureSite, headerButton: form }).success).toBe(true);
  });

  it("of a field that takes fewer kinds, refuse the others and keep their name", () => {
    const promo = linkTargetOf(["url", "entity", "form"]);
    expect(typeName(promo)).toBe("LinkTarget");
    expect(promo.safeParse({ kind: "form", formId: fixtureForm.id }).success).toBe(true);
    expect(promo.safeParse({ kind: "url", url: "https://a.example" }).success).toBe(true);
    const page = promo.safeParse({ kind: "page", pageId: PAGE });
    expect(page.success).toBe(false);
    expect(page.error!.issues[0]).toMatchObject({ path: ["kind"], message: "link_target_kind" });
    // A notification's link takes every kind but `form`.
    const link = PushNotification.schema.shape.link;
    expect(fieldMeta(link)?.linkKinds).not.toContain("form");
    expect(link.safeParse({ kind: "form", formId: fixtureForm.id }).success).toBe(false);
    expect(link.safeParse({ kind: "screen", screenId: "programme" }).success).toBe(true);
  });

  it("flattened, carry a plain label and the same rule", () => {
    const l = { kind: "url", url: "https://a.example", label: "Go" };
    expect(linkTargetItemSchema.parse(l)).toEqual(l);
    expect(linkTargetItemSchema.safeParse({ kind: "url", label: "Go" }).success).toBe(false);
    expect(linkTargetItemSchema.safeParse({ ...l, label: { en: "Go" } }).success).toBe(false);
    expect(typeName(linkTargetItemSchema)).toBe("LinkTarget");
  });

  it("markdown destinations name content by scheme and id", () => {
    expect(parseMarkdownLinkRef(`page:${PAGE}`)).toEqual({ scheme: "page", id: PAGE });
    expect(parseMarkdownLinkRef(`Session:${PAGE.toUpperCase()}`)).toEqual({
      scheme: "session",
      id: PAGE,
    });
    for (const scheme of ["participant", "place", "article"]) {
      expect(parseMarkdownLinkRef(`${scheme}:${PAGE}`)?.scheme).toBe(scheme);
    }
    for (const other of [`media:${PAGE}`, `faq:${PAGE}`, "page:nope", "https://a.example", ""]) {
      expect(parseMarkdownLinkRef(other)).toBeNull();
    }
  });
});

describe("contrast", () => {
  it("is 21 for black on white and 1 for identical colours", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ff4d6d", "#ff4d6d")).toBe(1);
  });

  it("matches known WCAG values", () => {
    // Reference values from the WebAIM contrast checker.
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#0000ff", "#ffffff")).toBeCloseTo(8.59, 2);
    expect(contrastRatio("#ff0000", "#000000")).toBeCloseTo(5.25, 2);
  });

  it("is case-insensitive and rejects non-hex input", () => {
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
    expect(() => contrastRatio("white", "#000000")).toThrow();
    expect(() => relativeLuminance("#fff")).toThrow();
  });

  it("luminance runs from 0 to 1", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
  });

  it("HEX_COLOR accepts six hex digits in either case and nothing else", () => {
    expect(HEX_COLOR.test("#abcdef")).toBe(true);
    expect(HEX_COLOR.test("#ABCDEF")).toBe(true);
    expect(HEX_COLOR.test("#abc")).toBe(false);
    expect(HEX_COLOR.test("abcdef")).toBe(false);
    expect(HEX_COLOR.test("#abcdeg")).toBe(false);
  });

  it("white on the pink accent misses the text minimum, dark on it passes", () => {
    expect(contrastRatio("#ffffff", "#ff4d6d")).toBeLessThan(MIN_TEXT_CONTRAST);
    expect(contrastRatio("#0b0b0f", "#ff4d6d")).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});

describe("theme", () => {
  it("defaults to the design's own values", () => {
    expect(themeSchema.parse(defaultTheme())).toEqual({ colors: {}, fonts: {}, motion: "full" });
  });

  it("takes colours, fonts, a radius and a motion level", () => {
    const theme = {
      colors: { primary: "#FF2FA0", onPrimary: "#000000" },
      fonts: { body: "inter" },
      radius: "large",
      motion: "off",
    };
    expect(themeSchema.parse(theme)).toEqual(theme);
  });

  it("refuses anything that could escape a stylesheet", () => {
    const base = defaultTheme();
    expect(
      themeSchema.safeParse({ ...base, colors: { primary: "red;}body{display:none" } }).success,
    ).toBe(false);
    expect(themeSchema.safeParse({ ...base, fonts: { body: "Comic Sans" } }).success).toBe(false);
    expect(themeSchema.safeParse({ ...base, radius: "huge" }).success).toBe(false);
    expect(themeSchema.safeParse({ colors: {}, fonts: {} }).success).toBe(false);
  });

  const dark = {
    background: "#0a0a0a",
    surface: "#171717",
    surfaceRaised: "#262626",
    text: "#fafafa",
    muted: "#a3a3a3",
    primary: "#ff3d8b",
    onPrimary: "#0a0a0a",
    accent: "#ffd23f",
    onAccent: "#0a0a0a",
  };

  it("passes readable colours", () => {
    expect(themeContrastIssues(dark)).toEqual([]);
    expect(themeContrastIssues(fixtureSite.theme.colors)).toEqual([]);
  });

  it("names each pair under 4.5:1, an absent colour taking the design's own", () => {
    const issues = themeContrastIssues({ muted: "#333333" }, dark);
    expect(issues.map(({ text, on }) => `${text}/${on}`)).toEqual([
      "muted/background",
      "muted/surface",
    ]);
    expect(issues[0]!.ratio).toBeLessThan(2);
  });

  it("skips pairs it cannot resolve", () => {
    expect(themeContrastIssues({ text: "#777777" })).toEqual([]);
  });
});

describe("block definitions", () => {
  const all = blockRegistry.all();
  const fixtures = all.flatMap((d) => d.fixtures.map((f) => ({ d, f })));

  it("every translatable prop is optional", () => {
    for (const d of all) {
      for (const path of d.translatable) {
        let schema: z.ZodType = d.props;
        const parts = path.split(".");
        for (const [i, part] of parts.entries()) {
          let def = (schema as z.ZodType)._zod.def as unknown as {
            type: string;
            innerType: z.ZodType;
            element: z.ZodType;
            shape: Record<string, z.ZodType>;
          };
          while (def.type === "optional") def = def.innerType._zod.def as unknown as typeof def;
          schema = part === "*" ? def.element : def.shape[part]!;
          if (i === parts.length - 1) {
            expect(schema._zod.def.type, `${d.type} ${path}`).toBe("optional");
          }
        }
      }
    }
  });

  it("every block has at least two fixtures, with unique ids, covering its variants", () => {
    const ids = fixtures.flatMap(({ f }) =>
      [f.block, ...(f.block.children ?? [])].map((b) => b.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of all) {
      expect(d.fixtures.length, d.type).toBeGreaterThanOrEqual(2);
      const used = new Set(d.fixtures.map((f) => f.block.variant ?? d.defaultVariant));
      expect([...used].sort(), d.type).toEqual([...d.variants].sort());
      if (d.translatable.length) {
        expect(
          d.fixtures.some((f) => JSON.stringify(f.block.props).includes('"fr":')),
          d.type,
        ).toBe(true);
      }
    }
  });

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

  it("the first three schedule fixtures are the ones the decoder cases read", () => {
    expect(scheduleBlock.fixtures.slice(0, 3).map((f) => f.block)).toEqual([
      {
        id: "fx-schedule-by-day",
        type: "schedule@1",
        props: { query: { source: "sessions", sort: "start" }, groupBy: "day" },
      },
      {
        id: "fx-schedule-one-day-by-place",
        type: "schedule@1",
        props: {
          query: { source: "sessions", filter: { day: "2027-07-10" }, sort: "start" },
          groupBy: "place",
        },
      },
      {
        id: "fx-schedule-up-next",
        type: "schedule@1",
        props: { query: { source: "sessions", filter: { when: "next" }, sort: "start", limit: 3 } },
      },
    ]);
  });

  it("a query prop accepts one source, named in its metadata", () => {
    const sources: Record<string, string> = {
      activities: "activities",
      lineup: "participants",
      schedule: "sessions",
      places: "places",
      news: "articles",
      faq: "faqs",
      sponsors: "partners",
      collection: "custom",
    };
    for (const [name, source] of Object.entries(sources)) {
      const d = blockRegistry.latest(name)!;
      const query = d.props.shape.query as z.ZodType;
      expect(fieldMeta(query)).toMatchObject({ kind: "query", sources: [source] });
      const own = source === "custom" ? { source, collection: "food-trucks" } : { source };
      expect(query.safeParse(own).success).toBe(true);
      const other = source === "sessions" ? "participants" : "sessions";
      expect(query.safeParse({ source: other }).success, name).toBe(false);
      expect(d.flatProps.safeParse({ query: { source: other } }).success, name).toBe(false);
      expect(d.fixtures[0]!.block.props.query).toMatchObject({ source });
    }
    expect(Object.keys(sources)).toHaveLength(all.filter((d) => "query" in d.props.shape).length);
  });

  it("list props hold objects with unique ids, at most 100", () => {
    const items = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `i${i}`, imageId: PAGE }));
    const image = (list: object[]) => ({ id: "b", type: "image@1", props: { items: list } });
    expect(stored.safeParse(image(items(LIST_ITEMS_MAX))).success).toBe(true);
    expect(stored.safeParse(image(items(LIST_ITEMS_MAX + 1))).success).toBe(false);
    expect(stored.safeParse(image([...items(1), ...items(1)])).success).toBe(false);
    expect(stored.safeParse(image([{ id: "bad id", imageId: PAGE }])).success).toBe(false);
    expect(wire.safeParse(image([...items(1), ...items(1)])).success).toBe(false);
    for (const d of all) {
      const meta = "items" in d.props.shape ? fieldMeta(d.props.shape.items as z.ZodType) : null;
      if (meta) expect(meta).toMatchObject({ kind: "list", itemKind: "object" });
    }
  });

  it("props rules: countdown, video, embed, tickets", () => {
    const block = (type: string, props: object) => stored.safeParse({ id: "b", type, props });
    expect(block("countdown@1", { to: "editionStart" }).success).toBe(true);
    expect(block("countdown@1", { to: "custom", at: "2027-01-01T00:00:00Z" }).success).toBe(true);
    expect(block("countdown@1", { to: "custom" }).success).toBe(false);
    expect(block("countdown@1", { to: "editionStart", at: "2027-01-01T00:00:00Z" }).success).toBe(
      false,
    );
    expect(block("video@1", { url: "http://insecure.example/v" }).success).toBe(false);
    expect(block("embed@1", { url: "https://a.example", height: 0 }).success).toBe(false);
    expect(block("tickets@1", { items: [], currency: "eur" }).success).toBe(false);
    expect(block("tickets@1", { items: [{ id: "a", price: -1 }] }).success).toBe(false);
    expect(block("button@1", {}).success).toBe(false);
    expect(block("hero@1", { heading: "plain" }).success).toBe(false);
    expect(block("hero@1", { heading: {} }).success).toBe(false);
  });

  it("placement keys sit beside props: variant and moments", () => {
    const b = { id: "b", type: "hero@1", props: {} };
    expect(stored.safeParse({ ...b, moments: ["before", "after"] }).success).toBe(true);
    expect(stored.safeParse({ ...b, moments: ["soon"] }).success).toBe(false);
    expect(stored.safeParse({ ...b, variant: "grid" }).success).toBe(false);
    expect(stored.safeParse({ ...b, id: "no spaces" }).success).toBe(false);
    expect(stored.safeParse({ ...b, id: "x".repeat(65) }).success).toBe(false);
    expect(stored.safeParse({ ...b, type: "hero@2" }).success).toBe(false);
    // A block is on its page or its screen: neither form holds a surface of its own.
    for (const schema of [stored, wire]) {
      expect(schema.parse({ ...b, moments: ["during"], surfaces: ["web"] })).toEqual({
        ...b,
        moments: ["during"],
      });
    }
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

  it("a page holds at most 200 blocks with unique ids, children included", () => {
    const blocks = Page.schema.shape.blocks;
    const text = (id: string): StoredBlock => ({ id, type: "richText@1", props: {} });
    const many = (n: number) => Array.from({ length: n }, (_, i) => text(`b${i}`));
    expect(blocks.safeParse(undefined).success).toBe(true);
    expect(blocks.safeParse(many(PAGE_BLOCKS_MAX)).success).toBe(true);
    expect(blocks.safeParse(many(PAGE_BLOCKS_MAX + 1)).success).toBe(false);
    const section: StoredBlock = { id: "s", type: "section@1", props: {}, children: many(100) };
    expect(
      blocks.safeParse([section, ...many(99).map((b) => ({ ...b, id: `x${b.id}` }))]).success,
    ).toBe(true);
    expect(
      blocks.safeParse([section, ...many(100).map((b) => ({ ...b, id: `x${b.id}` }))]).success,
    ).toBe(false);
    expect(blocks.safeParse([text("a"), text("a")]).success).toBe(false);
    expect(blocks.safeParse([{ ...section, children: [text("s")] }]).success).toBe(false);
    expect(fieldMeta(blocks)).toMatchObject({ kind: "blocks" });
  });
});

describe("pages, site and versions", () => {
  it("a page item carries no blocks", () => {
    expect(Object.keys(Page.itemSchema.shape)).not.toContain("blocks");
    expect(Object.keys(feeds.pages.upsert.shape)).not.toContain("blocks");
  });

  it("page slugs: two reserved words, and `slug` refuses `_` and dots", () => {
    for (const bad of ["_", "a.b", "robots.txt", "a_b", "A", "-a", ""]) {
      expect(slug.safeParse(bad).success, bad).toBe(false);
    }
    expect(
      Page.schema.safeParse({ ...fixturePages[0], slug: { en: "site.webmanifest" } }).success,
    ).toBe(false);
  });

  it("participants and places have an optional translatable slug, served in items", () => {
    expect(
      fixtureParticipants.some((p) => p.slug) && fixtureParticipants.some((p) => !p.slug),
    ).toBe(true);
    expect(fixturePlaces.some((p) => p.slug)).toBe(true);
    for (const e of [Participant, Place]) {
      expect(fieldMeta(e.schema.shape.slug)).toMatchObject({ kind: "slug", translatable: true });
      expect(e.schemaVersion).toBe(1);
    }
    expect(feeds.participants.upsert.shape.slug.safeParse("les-etoiles").success).toBe(true);
    expect(feeds.places.upsert.shape.slug.safeParse(undefined).success).toBe(true);
    expect(feeds.places.upsert.shape.slug.safeParse({ fr: "x" }).success).toBe(false);
  });

  it("the site document holds translations at any depth", () => {
    expect(translatablePaths(Site.schema)).toEqual([
      "title",
      "seoTitle",
      "seoDescription",
      "navigation.*.label",
      "navigation.*.link.label",
      "navigation.*.children.*.link.label",
      "footer.text",
      "footer.links.*.link.label",
      "headerButton.label",
      "consentText",
      "privacyLink.label",
    ]);
    expect(Site.schemaVersion).toBe(1);
  });

  it("site limits and rules", () => {
    const site = (patch: object) => Site.schema.safeParse({ ...fixtureSite, ...patch }).success;
    const nav = (id: string) => ({ id, children: [] });
    expect(site({})).toBe(true);
    expect(site({ navigation: Array.from({ length: 20 }, (_, i) => nav(`n${i}`)) })).toBe(true);
    expect(site({ navigation: Array.from({ length: 21 }, (_, i) => nav(`n${i}`)) })).toBe(false);
    expect(site({ navigation: [nav("a"), nav("a")] })).toBe(false);
    expect(site({ detailPages: {} })).toBe(true);
    expect(site({ detailPages: { participants: "nope" } })).toBe(false);
    const page = "11111111-1111-4111-8111-111111111111";
    expect(site({ detailPages: { collections: { "food-trucks": page } } })).toBe(true);
    expect(site({ detailPages: { collections: { "Food Trucks": page } } })).toBe(false);
    expect(site({ detailPages: { collections: { "food-trucks": "nope" } } })).toBe(false);
    expect(site({ design: { id: "default", settings: { a: 1, b: "x", c: true } } })).toBe(true);
    expect(site({ design: { id: "default", settings: { a: [1] } } })).toBe(false);
    expect(site({ design: { id: "Not A Slug", settings: {} } })).toBe(false);
    expect(site({ title: {} })).toBe(false);
    const redirect = (from: string, to: string) => site({ redirects: [{ from, to }] });
    expect(redirect("/infos", "/practical-info")).toBe(true);
    expect(redirect("/blog/*", "https://blog.example/*")).toBe(true);
    expect(redirect("infos", "/x")).toBe(false);
    expect(redirect("/a b", "/x")).toBe(false);
    expect(redirect("/a?b=1", "/x")).toBe(false);
    expect(redirect("/a", "http://insecure.example/")).toBe(false);
    expect(redirect("/a", "javascript:alert(1)")).toBe(false);
    expect(
      site({ redirects: Array.from({ length: 2001 }, () => ({ from: "/a", to: "/b" })) }),
    ).toBe(false);
  });

  it("puts the detail pages of one type at most under a page", () => {
    const a = "11111111-1111-4111-8111-111111111111";
    const b = "22222222-2222-4222-8222-222222222222";
    const issues = (detailPages: object) =>
      Site.schema
        .safeParse({ ...fixtureSite, detailPages })
        .error?.issues.map((i) => i.path.join(".")) ?? [];
    expect(issues({ participants: a, places: b })).toEqual([]);
    expect(issues({ participants: a, collections: { "food-trucks": b } })).toEqual([]);
    // The later type is the one reported: the earlier one holds the page.
    expect(issues({ participants: a, activities: a })).toEqual(["detailPages.activities"]);
    expect(issues({ activities: a, articles: b, places: b })).toEqual(["detailPages.articles"]);
    expect(issues({ articles: a, collections: { stands: b, "food-trucks": a } })).toEqual([
      "detailPages.collections.food-trucks",
    ]);
    // Each collection is a type of its own.
    expect(issues({ collections: { stands: a, "food-trucks": a } })).toEqual([
      "detailPages.collections.stands",
    ]);
    expect(detailPageClashes({ participants: a, places: a, collections: { stands: a } })).toEqual([
      { path: ["places"], holder: ["participants"] },
      { path: ["collections", "stands"], holder: ["participants"] },
    ]);
  });

  it("a version body freezes the site, the pages with blocks and the site catalog overrides", () => {
    const body = {
      schemaVersion: 1,
      site: fixtureSite,
      pages: fixturePages,
      strings: { site: { fr: { "site.nav.menu": "Menu" } } },
    };
    expect(siteVersionBodySchema.parse(body)).toEqual(body);
    expect(siteVersionBodySchema.safeParse({ ...body, strings: {} }).success).toBe(false);
    const broken = {
      ...fixturePages[1]!,
      blocks: [{ id: "x", type: "richText@1", props: { body: "flat" } }],
    };
    expect(siteVersionBodySchema.safeParse({ ...body, pages: [broken] }).success).toBe(false);
  });
});

describe("snapshot additions", () => {
  it("the web fixture is valid, named by its content, and holds the site", () => {
    expect(layoutSnapshotSchema.parse(fixtureSiteSnapshot)).toEqual(fixtureSiteSnapshot);
    expect(snapshotName(fixtureSiteSnapshot)).toMatch(/^[0-9a-f]{64}$/);
    expect(fixtureSiteSnapshot.screens).toEqual([]);
    expect(fixtureSiteSnapshot.event).toMatchObject({
      startsOn: fixtureEdition.startsOn,
      endsOn: fixtureEdition.endsOn,
    });
    expect(fixtureSiteSnapshot.site).toMatchObject({
      version: 3,
      title: "Festival démo",
      seo: { description: "Trois jours de musique au bord du lac." },
      headerButton: { kind: "url", label: "Billets" },
    });
    expect(fixtureSiteSnapshot.navigation!.header[1]).toMatchObject({
      label: "Plus",
      children: [{ id: "legal" }, { id: "main-stage", link: { label: "Grande scène" } }],
    });
    expect(fixtureSiteSnapshot.navigation!.footer.text).toBe("Fait avec *openodeon*.");
    expect(fixtureSiteSnapshot.theme).toEqual(fixtureSite.theme);
    expect(fixtureSiteSnapshot.pages!.map((p) => [p.slug, p.slugs])).toEqual([
      ["infos-pratiques", { en: "practical-info", fr: "infos-pratiques" }],
      ["legal", { en: "legal", fr: "legal" }],
    ]);
  });

  it("refuses stored props, an unknown block and a bad date in a web snapshot", () => {
    const page = fixtureSiteSnapshot.pages![1]!;
    const withBlocks = (blocks: unknown[]) => ({
      ...fixtureSiteSnapshot,
      pages: [{ ...page, blocks }],
    });
    const text = (props: object) => ({ id: "t", type: "richText@1", props });
    expect(layoutSnapshotSchema.safeParse(withBlocks([text({ body: "Hi" })])).success).toBe(true);
    expect(layoutSnapshotSchema.safeParse(withBlocks([text({ body: { en: "Hi" } })])).success).toBe(
      false,
    );
    expect(
      layoutSnapshotSchema.safeParse(withBlocks([{ id: "x", type: "lineup@9", props: {} }]))
        .success,
    ).toBe(false);
    expect(
      layoutSnapshotSchema.safeParse({
        ...fixtureSiteSnapshot,
        event: { ...fixtureSiteSnapshot.event, startsOn: "9 July" },
      }).success,
    ).toBe(false);
  });

  it("the JSON Schema carries the stored props, the site and the snapshot additions", () => {
    const js = contractJsonSchema();
    const hero = js.blocks.find((b) => b.type === "hero@1")!;
    const props = (
      hero.props as { properties: Record<string, { type: string; "x-field": object }> }
    ).properties;
    expect(props.heading!.type).toBe("object");
    expect(props.heading!["x-field"]).toMatchObject({ translatable: true });
    expect(props.link!["x-field"]).toMatchObject({ kind: "link" });
    const defs = js.$defs as Record<string, { properties: Record<string, unknown> }>;
    expect(Object.keys(defs)).toEqual(
      expect.arrayContaining(["Site", "SiteVersionBody", "Form", "FormItem", "FormsFeed"]),
    );
    expect(Object.keys(defs)).not.toContain("SiteItem");
    expect(Object.keys(defs)).not.toContain("FormSettings");
    expect(Object.keys(defs.LayoutSnapshot!.properties)).toEqual(
      expect.arrayContaining(["site", "navigation", "theme", "pages"]),
    );
    expect(Object.keys(defs.PageItem!.properties)).not.toContain("blocks");
    expect(Object.keys(defs.Page!.properties)).toContain("blocks");
  });
});

describe("forms", () => {
  const form = (patch: object) => Form.schema.safeParse({ ...fixtureForm, ...patch }).success;
  const f = (patch: object) => ({ key: "a", type: "text", label: { en: "A" }, ...patch });
  const option = (value: string) => ({ value, label: { en: value } });

  it("the fixture is valid, and its item is flat", () => {
    expect(Form.schema.parse(fixtureForm)).toEqual(fixtureForm);
    expect(translatablePaths(Form.schema)).toEqual([
      "title",
      "intro",
      "fields.*.label",
      "fields.*.help",
      "fields.*.placeholder",
      "fields.*.options.*.label",
      "submitLabel",
      "successMessage",
      "successButtonLabel",
      "closedMessage",
      "consentText",
    ]);
    const item = {
      ...fixtureForm,
      fields: [
        {
          key: "name",
          type: "text",
          label: "Votre nom",
          help: "Comme sur votre billet",
          placeholder: "Ada",
          required: true,
        },
        {
          key: "topic",
          type: "select",
          display: "radio",
          label: "Sujet",
          options: [{ value: "tickets", label: "Billetterie" }],
        },
        {
          key: "tickets",
          type: "number",
          label: "Billets",
          min: 1,
          max: 10,
          showIf: { field: "topic", in: ["tickets"] },
        },
      ],
      submitLabel: "Envoyer",
      successMessage: "Merci",
      successButtonLabel: "Retour",
      closedMessage: "Fermé",
      consentText: "J'accepte",
    };
    expect(Form.itemSchema.parse(item)).toEqual(item);
    expect(Form.itemSchema.safeParse(fixtureForm).success).toBe(false);
    // The flattened shape keeps the checks of a field and of the list.
    const flat = (fields: unknown[]) => Form.itemSchema.safeParse({ ...item, fields }).success;
    expect(flat([{ key: "a", type: "text", label: "A", options: [] }])).toBe(false);
    expect(flat([{ key: "a", type: "info", label: "A", placeholder: "x" }])).toBe(false);
    expect(flat([{ key: "a", type: "text", label: "A", showIf: { field: "b", in: ["x"] } }])).toBe(
      false,
    );
    expect(feeds.forms.response.shape.collection.safeParse("forms").success).toBe(true);
    expect(fieldMeta(Form.schema.shape.fields)).toMatchObject({ kind: "formFields" });
  });

  it("fields: keys, types, options and limits", () => {
    expect(form({ fields: [] })).toBe(true);
    expect(form({ fields: [f({})] })).toBe(true);
    for (const key of ["A", "_hp", "1a", "a-b", "a".repeat(41), ""]) {
      expect(form({ fields: [f({ key })] }), key).toBe(false);
    }
    expect(form({ fields: [f({ key: "a_1" })] })).toBe(true);
    expect(form({ fields: [f({}), f({})] })).toBe(false);
    for (const type of FORM_FIELD_TYPES) {
      const options = type === "select" || type === "multiselect" ? [option("a")] : undefined;
      expect(form({ fields: [f({ type, options })] }), type).toBe(true);
    }
    expect(form({ fields: [f({ type: "file" })] })).toBe(false);
    expect(form({ fields: [f({ label: { en: "x".repeat(121) } })] })).toBe(false);
    expect(form({ fields: [f({ label: {} })] })).toBe(false);
    expect(form({ fields: Array.from({ length: 40 }, (_, i) => f({ key: `k${i}` })) })).toBe(true);
    expect(form({ fields: Array.from({ length: 41 }, (_, i) => f({ key: `k${i}` })) })).toBe(false);
    for (const type of ["select", "multiselect"]) {
      const select = (options: unknown) => form({ fields: [f({ type, options })] });
      expect(select([option("a")])).toBe(true);
      expect(select(undefined)).toBe(false);
      expect(select([])).toBe(false);
      expect(select([option("a"), option("a")])).toBe(false);
      expect(select(Array.from({ length: 51 }, (_, i) => option(`o${i}`)))).toBe(false);
    }
    for (const type of FORM_FIELD_TYPES.filter((t) => t !== "select" && t !== "multiselect")) {
      expect(form({ fields: [f({ type, options: [option("a")] })] }), type).toBe(false);
    }
  });

  it("fields: help, placeholder, display, bounds and required are on their types only", () => {
    const one = (patch: object) => form({ fields: [f(patch)] });
    const select = { type: "select", options: [option("a")] };
    // Help is on every type, an info's paragraph included.
    for (const type of FORM_FIELD_TYPES) {
      const options = type === "select" || type === "multiselect" ? [option("a")] : undefined;
      expect(one({ type, options, help: { en: "x".repeat(500) } }), type).toBe(true);
      const typed = (FORM_PLACEHOLDER_TYPES as readonly string[]).includes(type);
      expect(one({ type, options, placeholder: { en: "x".repeat(120) } }), type).toBe(typed);
      expect(one({ type, options, required: true }), type).toBe(isFormAnswerType(type));
      expect(one({ type, options, display: "radio" }), type).toBe(type === "select");
      expect(one({ type, options, min: 1 }), type).toBe(type === "number");
      expect(one({ type, options, max: 1 }), type).toBe(type === "number");
    }
    expect(FORM_PLACEHOLDER_TYPES).toEqual(["text", "email", "textarea", "phone", "number"]);
    expect(FORM_LAYOUT_TYPES).toEqual(["info", "step"]);
    expect(one({ help: { en: "x".repeat(501) } })).toBe(false);
    expect(one({ help: {} })).toBe(false);
    expect(one({ placeholder: { en: "x".repeat(121) } })).toBe(false);
    expect(one({ ...select, display: "dropdown" })).toBe(true);
    expect(one({ ...select, display: "list" })).toBe(false);
    const number = (patch: object) => one({ type: "number", ...patch });
    expect(number({ min: -2.5, max: 2.5 })).toBe(true);
    expect(number({ min: 3, max: 3 })).toBe(true);
    expect(number({ min: 4, max: 3 })).toBe(false);
    expect(number({ min: Infinity })).toBe(false);
    expect(number({ max: "3" })).toBe(false);
  });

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

  it("fields: a showIf lists only answers the field it names can give", () => {
    const after = (first: object, values: string[]) =>
      form({ fields: [f({ key: "t", ...first }), f({ showIf: { field: "t", in: values } })] });
    for (const type of ["select", "multiselect"]) {
      const choice = { type, options: [option("bar"), option("stage")] };
      expect(after(choice, ["bar"]), type).toBe(true);
      expect(after(choice, ["stage", "bar"]), type).toBe(true);
      // A misspelt value would hide the element for good.
      expect(after(choice, ["Bar"]), type).toBe(false);
      expect(after(choice, ["bar", "door"]), type).toBe(false);
      expect(after(choice, ["yes"]), type).toBe(false);
    }
    expect(after({ type: "checkbox" }, ["yes"])).toBe(true);
    expect(after({ type: "checkbox" }, ["no"])).toBe(true);
    expect(after({ type: "checkbox" }, ["yes", "no"])).toBe(true);
    expect(after({ type: "checkbox" }, ["maybe"])).toBe(false);
    expect(after({ type: "checkbox" }, ["yes", "true"])).toBe(false);
    // The item of a feed is held to the same.
    const flat = (values: string[]) =>
      Form.itemSchema.safeParse({
        id: fixtureForm.id,
        key: "a",
        name: "A",
        fields: [
          { key: "t", type: "checkbox", label: "T" },
          { key: "a", type: "text", label: "A", showIf: { field: "t", in: values } },
        ],
        status: "published",
        schemaVersion: 1,
      }).success;
    expect(flat(["yes"])).toBe(true);
    expect(flat(["maybe"])).toBe(false);
  });

  it("onePerEmail needs an email field every post answers", () => {
    const one = (fields: unknown[]) => form({ onePerEmail: true, fields });
    const email = (patch: object = {}) =>
      f({ key: "mail", type: "email", required: true, ...patch });
    const box = f({ key: "box", type: "checkbox" });
    const step = (patch: object = {}) => f({ key: "s", type: "step", ...patch });
    const hidden = { field: "box", in: ["yes"] };
    expect(one([email()])).toBe(true);
    expect(one([f({}), email()])).toBe(true);
    expect(one([box, step(), email()])).toBe(true);
    // No email field, one that may stay empty, one that may be hidden, by itself or with its step.
    expect(one([])).toBe(false);
    expect(one([f({ required: true })])).toBe(false);
    expect(one([email({ required: undefined })])).toBe(false);
    expect(one([email({ required: false })])).toBe(false);
    expect(one([box, email({ showIf: hidden })])).toBe(false);
    expect(one([box, step({ showIf: hidden }), email()])).toBe(false);
    // One that always shows is enough, whatever the others.
    expect(one([box, email({ showIf: hidden }), email({ key: "other" })])).toBe(true);
    expect(one([email(), box, step({ showIf: hidden }), email({ key: "other" })])).toBe(true);
    expect(one([box, step({ showIf: hidden }), f({}), step({ key: "s2" }), email()])).toBe(true);
    // Without onePerEmail a form needs none.
    expect(form({ onePerEmail: false, fields: [] })).toBe(true);
    expect(form({ onePerEmail: undefined, fields: [] })).toBe(true);
    expect(hasAlwaysAskedEmail(fixtureForm.fields)).toBe(true);
  });

  it("an item may hold the button's address without its label", () => {
    // The stored form has both or neither. Its item in a locale the label has no text for
    // holds the address alone, so the rule is the stored form's and no item's.
    const item = {
      id: fixtureForm.id,
      key: "a",
      name: "A",
      fields: [],
      successButtonUrl: "/tickets",
      status: "published",
      schemaVersion: 1,
    };
    expect(Form.itemSchema.safeParse(item).success).toBe(true);
    expect(Form.schema.safeParse({ ...fixtureForm, successButtonLabel: undefined }).success).toBe(
      false,
    );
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

  it("after sending and closing: the button, the redirect, the date and the limit", () => {
    const bare = { successButtonLabel: undefined, successButtonUrl: undefined };
    expect(form(bare)).toBe(true);
    // The button's label and its address go together.
    expect(form({ ...bare, successButtonLabel: { en: "Back" } })).toBe(false);
    expect(form({ ...bare, successButtonUrl: "/tickets" })).toBe(false);
    const button = (successButtonUrl: unknown) => form({ successButtonUrl });
    for (const url of ["/", "/tickets?a=1#b", "https://festival.example/a"]) {
      expect(button(url), url).toBe(true);
    }
    for (const url of [
      "",
      "tickets",
      "//evil.example",
      "/a b",
      "/\\evil.example",
      "http://festival.example",
      "javascript:alert(1)",
      "mailto:a@b.example",
      "https://",
    ]) {
      expect(button(url), url).toBe(false);
    }
    expect(form({ successButtonLabel: { en: "x".repeat(121) } })).toBe(false);
    expect(form({ redirectUrl: "https://festival.example/thanks" })).toBe(true);
    for (const url of ["/thanks", "http://festival.example", "festival.example", ""]) {
      expect(form({ redirectUrl: url }), url).toBe(false);
    }
    expect(form({ closesAt: "2027-07-01T10:00:00Z" })).toBe(true);
    expect(form({ closesAt: "2027-07-01" })).toBe(false);
    expect(form({ maxSubmissions: 1 })).toBe(true);
    expect(form({ maxSubmissions: 0 })).toBe(false);
    expect(form({ maxSubmissions: 1.5 })).toBe(false);
    expect(form({ onePerEmail: true })).toBe(true);
    expect(form({ onePerEmail: "yes" })).toBe(false);
    expect(form({ closedMessage: { en: "x".repeat(500) } })).toBe(true);
    expect(form({ closedMessage: { en: "x".repeat(501) } })).toBe(false);
    // The message after sending is markdown, up to 2000 characters.
    expect(fieldMeta(Form.schema.shape.successMessage)).toMatchObject({ kind: "markdown" });
    expect(form({ successMessage: { en: "x".repeat(2000) } })).toBe(true);
    expect(form({ successMessage: { en: "x".repeat(2001) } })).toBe(false);
  });

  it("texts are at most 500 characters and the key is a slug", () => {
    expect(form({ submitLabel: { en: "x".repeat(500) } })).toBe(true);
    expect(form({ consentText: { en: "x".repeat(501) } })).toBe(false);
    expect(form({ key: "Contact Us" })).toBe(false);
    expect(form({ name: "" })).toBe(false);
  });

  it("settings and submissions are private: no translatable field", () => {
    for (const e of formPrivateEntities) expect(translatablePaths(e.schema)).toEqual([]);
    const settings = {
      id: PAGE,
      formId: fixtureForm.id,
      notifyEmails: ["Team@Festival.example "],
      mailLocale: "fr",
      schemaVersion: 1,
    };
    expect(FormSettings.schema.parse(settings).notifyEmails).toEqual(["team@festival.example"]);
    expect(
      FormSettings.schema.safeParse({
        ...settings,
        notifyEmails: Array.from({ length: 11 }, (_, i) => `a${i}@b.example`),
      }).success,
    ).toBe(false);
    const submission = {
      id: PAGE,
      formId: fixtureForm.id,
      data: { name: "Ada", newsletter: true },
      emails: ["ada@example.org"],
      consent: true,
      consentText: "I accept",
      locale: "en",
      source: "app",
      ipPrefix: "203.0.113.0/24",
      userAgent: "Mozilla/5.0",
      schemaVersion: 1,
    };
    expect(FormSubmission.schema.parse(submission)).toEqual(submission);
    expect(FormSubmission.schema.safeParse({ ...submission, data: { a: 1 } }).success).toBe(false);
    expect(
      FormSubmission.schema.safeParse({ ...submission, userAgent: "x".repeat(301) }).success,
    ).toBe(false);
    // An answer is text, a checkbox's boolean or a multiselect's list of texts.
    const sub = (patch: object) => FormSubmission.schema.safeParse({ ...submission, ...patch });
    expect(sub({ data: { days: ["friday", "sunday"], none: [] } }).success).toBe(true);
    expect(sub({ data: { days: ["friday", 2] } }).success).toBe(false);
    expect(sub({ data: { days: { a: "b" } } }).success).toBe(false);
    // What staff write: a note and tags.
    expect(sub({ note: "Called back", tags: ["vip", "press"] }).success).toBe(true);
    expect(sub({ note: "x".repeat(2000) }).success).toBe(true);
    expect(sub({ note: "x".repeat(2001) }).success).toBe(false);
    expect(sub({ note: "" }).success).toBe(false);
    // A note is stored trimmed, and one of whitespace alone is no note.
    expect(sub({ note: "  Called back \n" }).data?.note).toBe("Called back");
    expect(sub({ note: " \n\t " }).success).toBe(false);
    // `emails` holds each address as its key, whatever its script.
    expect(sub({ emails: ["jörg@müller.de", "a..b@x.com"] }).success).toBe(true);
    expect(sub({ emails: ["Ada@Example.org"] }).success).toBe(false);
    expect(sub({ emails: ["not an address"] }).success).toBe(false);
    expect(sub({ tags: [" vip "] }).data?.tags).toEqual(["vip"]);
    expect(sub({ tags: Array.from({ length: 10 }, (_, i) => `t${i}`) }).success).toBe(true);
    expect(sub({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }).success).toBe(false);
    expect(sub({ tags: ["a", "a"] }).success).toBe(false);
    expect(sub({ tags: [""] }).success).toBe(false);
    expect(sub({ tags: ["x".repeat(40)] }).success).toBe(true);
    expect(sub({ tags: ["x".repeat(41)] }).success).toBe(false);
  });
});
