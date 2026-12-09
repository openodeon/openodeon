/**
 * The picker's table of blocks: every block the registry can add has its own
 * group, icon and description, and every variant its name and its glyph. A block added to the
 * schema without them would show as "A block this version does not know."
 *
 * And the forms' layouts (`block-forms.ts`): they name fields and styles their block has, show
 * every field in some style, and leave out the ones a style does not draw.
 */
import { blockRegistry } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  blockForm,
  changedTogether,
  LAID_OUT,
  layoutProblems,
} from "../../../src/editor/block-forms.ts";
import {
  blockFields,
  catalogBlocks,
  hasBlockInfo,
  hasVariantIcon,
  hasVariantLabel,
} from "../../../src/editor/catalog.ts";

describe("the block catalog", () => {
  it("lists every block of the registry", () => {
    const names = new Set(blockRegistry.all().map((d) => d.name));
    expect(new Set(catalogBlocks().map((d) => d.name))).toEqual(names);
  });

  it("describes every block it lists", () => {
    const missing = catalogBlocks()
      .filter((d) => !hasBlockInfo(d.type))
      .map((d) => d.type);
    expect(missing).toEqual([]);
  });

  it("names every variant of the blocks it lists", () => {
    const missing = catalogBlocks().flatMap((d) =>
      d.variants.filter((v) => !hasVariantLabel(v)).map((v) => `${d.type}: ${v}`),
    );
    expect(missing).toEqual([]);
  });

  it("draws every variant of the blocks it lists", () => {
    const missing = catalogBlocks().flatMap((d) =>
      d.variants.filter((v) => !hasVariantIcon(v)).map((v) => `${d.type}: ${v}`),
    );
    expect(missing).toEqual([]);
  });
});

describe("the layouts of the blocks' forms", () => {
  const names = (type: string, variant: string, props: Record<string, unknown> = {}) =>
    blockForm(blockRegistry.get(type)!, variant, props).flatMap((s) => s.fields.map((f) => f.name));

  it("name blocks, fields and styles that exist", () => {
    const known = new Set(catalogBlocks().map((d) => d.name));
    expect(LAID_OUT.filter((n) => !known.has(n))).toEqual([]);
    expect(catalogBlocks().flatMap(layoutProblems)).toEqual([]);
  });

  it("show every field of a block in one of its styles, once", () => {
    for (const d of catalogBlocks()) {
      const all = blockFields(d).map((f) => f.name);
      const shown = new Set<string>();
      for (const v of d.variants) {
        // A countdown to a date and a tag filter: the values that show a field of their own.
        const fields = names(d.type, v, { to: "custom", filterByTagKind: "genre" });
        expect(new Set(fields).size, `${d.type} ${v}`).toBe(fields.length);
        for (const f of fields) shown.add(f);
      }
      expect([...shown].sort(), d.type).toEqual([...all].sort());
    }
  });

  it("leave out what a style does not draw", () => {
    expect(names("hero@1", "minimal")).toEqual(["eyebrow", "heading", "logoId", "text", "link"]);
    expect(names("hero@1", "poster")).toEqual([
      "imageId",
      "eyebrow",
      "heading",
      "logoId",
      "text",
      "link",
    ]);
    expect(names("hero@1", "video")).toContain("videoId");
    expect(names("tickets@1", "shop")).toEqual(["heading", "text", "shop"]);
    expect(names("tickets@1", "button")).toEqual(["heading", "text", "link"]);
    expect(names("schedule@1", "timetable")).not.toContain("groupBy");
    expect(names("schedule@1", "agenda")).toContain("pageSize");
    expect(names("schedule@1", "calendar")).not.toContain("pageSize");
    expect(names("sponsors@1", "strip")).not.toContain("tierKind");
  });

  it("offer a schedule's season filter only for a venue", () => {
    const def = blockRegistry.get("schedule@1")!;
    const fields = (venue: boolean) =>
      blockForm(def, "agenda", {}, venue).flatMap((s) => s.fields.map((f) => f.name));
    expect(fields(true)).toContain("filterBySeason");
    expect(fields(false)).not.toContain("filterBySeason");
  });

  it("give a countdown its date exactly when it counts down to one", () => {
    const def = blockRegistry.get("countdown@1")!;
    const defaults = { instant: "2027-07-09T00:00:00Z" };
    expect(names("countdown@1", "blocks", { to: "editionStart" })).not.toContain("at");
    expect(names("countdown@1", "blocks", { to: "custom" })).toContain("at");
    const toDate = changedTogether(def, "to", "custom", { to: "editionStart" }, defaults);
    expect(toDate).toEqual({ at: defaults.instant });
    expect(def.props.safeParse({ to: "custom", ...toDate }).success).toBe(true);
    const kept = { to: "custom", at: "2027-03-01T17:00:00Z" };
    expect(changedTogether(def, "to", "custom", kept, defaults)).toEqual({ at: kept.at });
    expect(changedTogether(def, "to", "editionStart", kept, defaults)).toEqual({ at: undefined });
    expect(changedTogether(def, "heading", { en: "Soon" }, kept, defaults)).toEqual({});
  });
});
