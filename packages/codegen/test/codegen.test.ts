import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { blockRegistry, capsHash, named, PROTOCOL } from "@openodeon/schema";
import { generateAll, PATHS } from "../src/generate.ts";
import { TypeCollector } from "../src/ir.ts";
import { emitKotlin, kotlinCase } from "../src/kotlin.ts";
import { buildModel } from "../src/model.ts";
import { emitRust, rustVariant, snake } from "../src/rust.ts";
import { emitSwift, swiftCase } from "../src/swift.ts";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

describe("generated output", async () => {
  const files = await generateAll(repoRoot);

  it("JSON Schema carries the block catalog and field metadata, and allows unknown keys", () => {
    const js = JSON.parse(files[`${PATHS.schema}/schema.json`]!);
    expect(js.protocol).toEqual({ current: PROTOCOL.current });
    expect(js.capsHash).toBe(capsHash(blockRegistry.types()));
    expect(js.blocks.map((b: { type: string }) => b.type)).toEqual(blockRegistry.types());
    const section = js.blocks.find((b: { type: string }) => b.type === "section@1");
    expect(section).toMatchObject({ fallback: "unwrap", children: true, translatable: [] });
    // Each block is written once under $defs, in its wire and its stored form.
    expect(
      js.$defs.LayoutSnapshot.properties.pages.items.properties.blocks.items.oneOf,
    ).toContainEqual({ $ref: "#/$defs/HeroBlock" });
    expect(js.$defs.Page.properties.blocks.items.oneOf).toContainEqual({
      $ref: "#/$defs/StoredHeroBlock",
    });
    expect(js.$defs.HeroBlock.properties.props.properties.heading.type).toBe("string");
    expect(js.$defs.StoredHeroBlock.properties.props.properties.heading.type).toBe("object");
    const title = js.$defs.Activity.properties.title;
    expect(title.type).toBe("object");
    expect(title["x-field"]).toMatchObject({
      translatable: true,
      label: { id: "field.common.title.label", message: "Title" },
    });
    expect(js.$defs.SessionItem.properties.title.type).toBe("string");
    expect(files[`${PATHS.schema}/schema.json`]).not.toContain('"additionalProperties": false');
  });

  it("IR json lists every declaration", () => {
    const ir = JSON.parse(files[`${PATHS.schema}/ir.json`]!);
    const names = ir.types.map((t: { name: string }) => t.name);
    for (const n of [
      "Session",
      "SessionItem",
      "SessionBilling",
      "Activity",
      "ActivityItem",
      "ActivityTypeItem",
      "ActivitiesFeed",
      "ActivityTypesFeed",
      "DataQuery",
      "ScheduleProps",
      "LayoutSnapshot",
      "SnapshotEvent",
      "SessionUpsert",
      "SessionsFeed",
      "Participant",
      "ParticipantItem",
      "LineupEntry",
      "PlaceItem",
      "CategoryItem",
      "TagItem",
      "PartnerItem",
      "ArticleItem",
      "FaqItem",
      "PageItem",
      "MediaItem",
      "CustomCollection",
      "CollectionItem",
      "CustomItem",
      "Link",
      "Detail",
      "PublicationStatus",
      "ParticipantsFeed",
      "CustomItemsFeed",
      "Moment",
      "HeroProps",
      "ImageBlockItem",
      "TicketsBlockItem",
      "TicketAvailability",
      "LinkTarget",
      "LinkTargetKind",
      "Theme",
      "ThemeColors",
      "NavItem",
      "SnapshotSite",
      "SnapshotPage",
      "SnapshotNavigation",
      "Redirect",
      "Form",
      "FormField",
      "FormItem",
      "FormFieldItem",
      "FormsFeed",
    ]) {
      expect(names).toContain(n);
    }
    // Stored-only and private types are not generated for apps.
    for (const n of ["Site", "SiteVersionBody", "StoredBlock", "FormSettings", "FormSubmission"]) {
      expect(names).not.toContain(n);
    }
    const tickets = ir.blocks.find((b: { type: string }) => b.type === "tickets@1");
    expect(tickets.translatable).toContain("items.*.priceNote");
    expect(tickets).toMatchObject({ children: false, propsStruct: "TicketsProps" });
  });
});

describe("IR", () => {
  it("rejects unsupported zod types", () => {
    const t = new TypeCollector();
    expect(() => t.root(named("Bad", z.object({ when: z.date() })))).toThrow(
      /unsupported zod type "date"/,
    );
  });

  it("rejects two shapes under one name", () => {
    const t = new TypeCollector();
    t.root(named("Thing", z.object({ a: z.string() })));
    expect(() => t.root(named("Thing", z.object({ b: z.string() })))).toThrow(/collision/);
  });

  it("maps unknown to a JSON value", () => {
    const t = new TypeCollector();
    t.root(named("Free", z.object({ data: z.record(z.string(), z.unknown()) })));
    const d = t.get("Free");
    expect(d.kind === "struct" && d.fields[0]!.type).toEqual({ k: "map", of: { k: "json" } });
  });

  it("maps translatable fields to string maps and flattened items to strings", () => {
    const { types } = buildModel();
    const field = (struct: string, name: string) => {
      const d = types.get(struct);
      if (d.kind !== "struct") throw new Error("not a struct");
      return d.fields.find((f) => f.name === name)!;
    };
    expect(field("Edition", "name")).toMatchObject({
      type: { k: "map", of: { k: "string" } },
      optional: false,
    });
    expect(field("Activity", "description").optional).toBe(true);
    expect(field("SessionItem", "title")).toMatchObject({ type: { k: "string" }, optional: false });
    expect(field("Session", "label").optional).toBe(true);
    expect(field("SessionItem", "label")).toMatchObject({ type: { k: "string" }, optional: true });
    expect(field("SessionItem", "links").type).toEqual({
      k: "array",
      of: { k: "named", name: "Link" },
    });
    expect(field("CustomItem", "data").type).toEqual({ k: "map", of: { k: "json" } });
    expect(field("Screen", "blocks").type).toEqual({ k: "blocks" });
    expect(field("SnapshotPage", "blocks").type).toEqual({ k: "blocks" });
    // Block props are the flattened ones, with nested structs; a page's stored blocks are JSON.
    expect(field("HeroProps", "heading")).toMatchObject({ type: { k: "string" }, optional: true });
    expect(field("HeroProps", "link").type).toEqual({ k: "named", name: "LinkTarget" });
    expect(field("LinkTarget", "label").type).toEqual({ k: "string" });
    expect(field("ImageProps", "items").type).toEqual({
      k: "array",
      of: { k: "named", name: "ImageBlockItem" },
    });
    expect(field("ImageBlockItem", "caption")).toMatchObject({ type: { k: "string" } });
    expect(field("TicketsBlockItem", "price").type).toEqual({ k: "double" });
    expect(field("Page", "blocks")).toMatchObject({
      type: { k: "array", of: { k: "json" } },
      optional: true,
    });
    expect(types.get("PageItem").kind === "struct" && field("PageItem", "blocks")).toBeUndefined();
    expect(field("FormField", "label").type).toEqual({ k: "map", of: { k: "string" } });
    expect(field("FormFieldItem", "label").type).toEqual({ k: "string" });
    expect(field("ParticipantItem", "slug")).toMatchObject({
      type: { k: "string" },
      optional: true,
    });
    expect(field("SnapshotEvent", "startsOn").optional).toBe(true);
    expect(field("LayoutSnapshot", "site")).toMatchObject({
      type: { k: "named", name: "SnapshotSite" },
      optional: true,
    });
  });
});

describe("emitters", () => {
  const model = buildModel();

  it("swift", () => {
    const swift = emitSwift(model);
    expect(Object.keys(swift).sort()).toEqual(
      ["Blocks", "Entities", "Feed", "Insights", "Protocol", "Query", "Snapshot", "Support"].map(
        (f) => `${f}.swift`,
      ),
    );
    expect(swift["Entities.swift"]).toContain("case unknown(String)");
    expect(swift["Entities.swift"]).toContain("public var title: [String: String]");
    expect(swift["Blocks.swift"]).toContain("case schedule(ScheduleBlock)");
    expect(swift["Blocks.swift"]).toContain("case richText(RichTextBlock)");
    expect(swift["Blocks.swift"]).toContain("public var moments: [Moment]?");
    expect(swift["Blocks.swift"]).toContain("public var children: [Block]");
    expect(swift["Blocks.swift"]!.match(/public var children: \[Block\]/g)).toHaveLength(1);
    expect(swift["Snapshot.swift"]).toContain("public var pages: [SnapshotPage]?");
    expect(swift["Snapshot.swift"]).toContain("[LenientBlock].self");
    expect(swift["Support.swift"]).toContain("public enum JSONValue: Codable, Sendable, Hashable");
    expect(swift["Entities.swift"]).toContain("public var data: [String: JSONValue]");
    expect(swiftCase("schedule@1")).toBe("schedule1");
    expect(swiftCase("default")).toBe("`default`");
  });

  it("kotlin", () => {
    const kt = emitKotlin(model);
    expect(kt["Entities.kt"]).toContain(
      "public data class Unknown(val value: String) : SessionBilling(value)",
    );
    expect(kt["Query.kt"]).toContain('@SerialName("when") val `when`: QueryWhen? = null');
    expect(kt["Snapshot.kt"]).toContain("@Serializable(with = LenientBlockListSerializer::class)");
    expect(kt["Entities.kt"]).toContain('@SerialName("data") val data: Map<String, JsonElement>,');
    expect(kt["Entities.kt"]).toContain("import kotlinx.serialization.json.JsonElement");
    expect(kt["Blocks.kt"]).toContain('@SerialName("moments") val moments: List<Moment>? = null,');
    expect(kt["Blocks.kt"]).toContain(
      '@SerialName("children") @Serializable(with = LenientBlockListSerializer::class) val children: List<Block> = emptyList(),',
    );
    expect(kt["Snapshot.kt"]).toContain('@SerialName("theme") val theme: Theme? = null,');
    expect(kotlinCase("upcoming")).toBe("Upcoming");
  });

  it("rust", () => {
    const rs = emitRust(model);
    expect(Object.keys(rs).sort()).toEqual(
      ["blocks", "entities", "feed", "insights", "mod", "protocol", "query", "snapshot"].map(
        (f) => `${f}.rs`,
      ),
    );
    expect(rs["entities.rs"]).toContain(
      '#[serde(rename = "startsAt", default, skip_serializing_if = "Option::is_none")]',
    );
    expect(rs["entities.rs"]).toContain("Unknown(String),");
    expect(rs["snapshot.rs"]).toContain('deserialize_with = "deserialize_blocks"');
    expect(rs["protocol.rs"]).toContain("fallback: BlockFallback::Hide,");
    expect(rs["protocol.rs"]).toContain("fallback: BlockFallback::Unwrap,");
    expect(rs["protocol.rs"]).toContain('translatable: &["heading", "items.*.caption"],');
    expect(rs["blocks.rs"]).toContain("pub moments: Option<Vec<Moment>>,");
    expect(rs["blocks.rs"]).toContain(
      '    #[serde(default, deserialize_with = "deserialize_blocks")]\n    pub children: Vec<Block>,',
    );
    expect(rs["blocks.rs"]).toContain("Section(SectionBlock),");
    expect(rs["snapshot.rs"]).toContain("pub site: Option<SnapshotSite>,");
    // An array past 60 columns goes one item per line, and a long `use` is filled over lines.
    expect(rs["protocol.rs"]).toContain('        translatable: &[\n            "heading",\n');
    expect(rs["feed.rs"]).toContain("use super::entities::{\n    ActivityParticipant,");
    expect(rs["entities.rs"]).toContain("pub data: BTreeMap<String, serde_json::Value>,");
    // Attribute arguments past 70 columns go one per line, as rustfmt prints them.
    expect(rs["entities.rs"]).toContain('    #[serde(\n        rename = "publishedAt",\n');
    expect(snake("startsAt")).toBe("starts_at");
    expect(snake("type")).toBe("r#type");
    expect(rustVariant("performance")).toBe("Performance");
  });

  it("a named discriminated union becomes a tagged union with an unknown case", () => {
    const geometry = model.types.get("MapGeometry");
    expect(geometry).toMatchObject({
      kind: "union",
      file: "Entities",
      tag: "type",
      variants: [
        { tag: "Point", struct: "MapPoint" },
        { tag: "LineString", struct: "MapLineString" },
        { tag: "Polygon", struct: "MapPolygon" },
      ],
    });
    // The tag is not a field of a variant's struct.
    expect(model.types.get("MapPoint")).toMatchObject({
      kind: "struct",
      fields: [{ name: "coordinates", type: { k: "array", of: { k: "double" } } }],
    });
    const swift = emitSwift(model)["Entities.swift"]!;
    expect(swift).toContain("    case lineString(MapLineString)\n");
    expect(swift).toContain("        default: self = .unknown(try JSONValue(from: decoder))");
    const kt = emitKotlin(model)["Entities.kt"]!;
    expect(kt).toContain("public sealed interface MapGeometry {");
    expect(kt).toContain("            else -> MapGeometry.Unknown(obj)");
    const rs = emitRust(model)["entities.rs"]!;
    expect(rs).toContain("    Unknown(serde_json::Value),\n}");
    expect(rs).toContain("            _ => Ok(Self::Unknown(value)),");
    // Only named discriminated unions are supported.
    const c = new TypeCollector();
    const anonymous = z.discriminatedUnion("k", [
      named("A", z.object({ k: z.literal("a") })),
      named("B", z.object({ k: z.literal("b") })),
    ]);
    expect(() => c.root(named("Holder", z.object({ u: anonymous })))).toThrow(/named/);
    const plain = named("Plain", z.union([z.string(), z.number()]));
    expect(() => c.root(named("Holder2", z.object({ u: plain })))).toThrow(/discriminator/);
  });
});
