// The self-test of scripts/contract/breaking.ts: each case edits a copy of ir.json or schema.json in
// this directory and says what the check must report against the unedited one. A case without
// `fails` must report nothing breaking; one without `warns` must warn about nothing.

type Doc = any;

export interface Case {
  name: string;
  edit: (doc: Doc) => void;
  /** Text one failure holds. */
  fails?: string;
  /** The failure is a "could not compare". */
  undecidable?: boolean;
  /** Text one warning holds. */
  warns?: string;
}

const type = (d: Doc, name: string) => d.types.find((t: Doc) => t.name === name);
const field = (d: Doc, t: string, f: string) => type(d, t).fields.find((x: Doc) => x.name === f);
const drop = (list: Doc[], pred: (x: Doc) => boolean) => list.splice(list.findIndex(pred), 1);
const block = (d: Doc, t: string) => d.blocks.find((b: Doc) => b.type === t);

export const irCases: Case[] = [
  // Breaking: what a binary of the release could not decode or would lose.
  {
    name: "a feed removed",
    edit: (d) => drop(d.types, (t) => t.name === "PlacesFeed"),
    fails: "type PlacesFeed (Feed): removed",
  },
  {
    name: "a type renamed",
    edit: (d) => (type(d, "MapPoint").name = "GeoPoint"),
    fails: "type MapPoint (Entities): removed or renamed",
  },
  {
    name: "a block type removed",
    edit: (d) => drop(d.blocks, (b) => b.type === "lineup@1"),
    fails: "block lineup@1: removed",
  },
  {
    name: "a required field removed",
    edit: (d) => drop(type(d, "PlaceUpsert").fields, (f) => f.name === "name"),
    fails: "PlaceUpsert.name: removed, and binaries of the release require it",
  },
  {
    name: "an optional field removed",
    edit: (d) => drop(type(d, "PlaceUpsert").fields, (f) => f.name === "tags"),
    fails: "PlaceUpsert.tags: removed",
  },
  {
    name: "a field renamed",
    edit: (d) => (field(d, "PlaceUpsert", "name").name = "title"),
    fails: "PlaceUpsert.name: removed",
  },
  {
    name: "a required field becomes optional",
    edit: (d) => (field(d, "PlaceUpsert", "name").optional = true),
    fails: "PlaceUpsert.name: became optional",
  },
  {
    name: "int to double",
    edit: (d) => (field(d, "LineupProps", "columns").type = { k: "double" }),
    fails: "LineupProps.columns: type changed from int to double",
  },
  {
    name: "a scalar to a list",
    edit: (d) => (field(d, "LineupProps", "heading").type = { k: "array", of: { k: "string" } }),
    fails: "LineupProps.heading: type changed from string to list of string",
  },
  {
    name: "a list's item type changed",
    edit: (d) => (field(d, "PlaceUpsert", "tags").type = { k: "array", of: { k: "int" } }),
    fails: "PlaceUpsert.tags: type changed from list of string to list of int",
  },
  {
    name: "a map's value type changed",
    edit: (d) => (field(d, "PlaceUpsert", "labels").type = { k: "map", of: { k: "bool" } }),
    fails: "PlaceUpsert.labels: type changed",
  },
  {
    name: "a named type swapped",
    edit: (d) => (field(d, "DataQuery", "filter").type = { k: "named", name: "OtherFilter" }),
    fails: "DataQuery.filter: type changed from DataQueryFilter to OtherFilter",
  },
  {
    name: "a typed field becomes any JSON",
    edit: (d) => (field(d, "LineupProps", "heading").type = { k: "json" }),
    fails: "LineupProps.heading: type changed from string to json",
  },
  {
    name: "a block's children flag changed",
    edit: (d) => (block(d, "section@1").children = false),
    fails: "block section@1: `children` changed",
  },
  {
    name: "a block's default variant changed",
    edit: (d) => (block(d, "lineup@1").defaultVariant = "list"),
    fails: "block lineup@1: default variant changed from grid to list",
  },
  {
    name: "a block's props type swapped",
    edit: (d) => (block(d, "lineup@1").propsStruct = "SectionProps"),
    fails: "block lineup@1: props type changed",
  },
  {
    name: "a block leaves the app surface",
    edit: (d) => (block(d, "lineup@1").surfaces = ["web"]),
    fails: "block lineup@1: no longer on the app surface",
  },
  {
    name: "an enum becomes a struct",
    edit: (d) => Object.assign(type(d, "QuerySource"), { kind: "struct", fields: [] }),
    fails: "type QuerySource: changed from enum to struct",
  },
  {
    name: "a union becomes a struct",
    edit: (d) => Object.assign(type(d, "MapGeometry"), { kind: "struct", fields: [] }),
    fails: "type MapGeometry: changed from union to struct",
  },
  {
    name: "a union's tag field changed",
    edit: (d) => (type(d, "MapGeometry").tag = "kind"),
    fails: "type MapGeometry: tag field changed",
  },
  {
    name: "a union tag's struct swapped",
    edit: (d) => (type(d, "MapGeometry").variants[0].struct = "SectionProps"),
    fails: "type MapGeometry: tag `Point` changed from MapPoint to SectionProps",
  },
  {
    name: "the protocol changed",
    edit: (d) => (d.protocol.current = 2),
    fails: "protocol changed from 1 to 2",
  },
  {
    name: "sent by apps: a required field added",
    edit: (d) =>
      type(d, "StatsCount").fields.push({ name: "k", type: { k: "string" }, optional: false }),
    fails: "StatsCount.k: added as required",
  },
  {
    name: "sent by apps: an optional field becomes required",
    edit: (d) => (field(d, "StatsCount", "d").optional = false),
    fails: "StatsCount.d: became required",
  },
  {
    name: "sent by apps: an enum value removed",
    edit: (d) => (type(d, "StatMetric").values = ["view"]),
    fails: "type StatMetric: value `click` removed",
  },
  {
    name: "sent by apps: double to int",
    edit: (d) => (field(d, "StatsCount", "w").type = { k: "int" }),
    fails: "StatsCount.w: type changed from double to int",
  },

  // Allowed: what a binary of the release decodes as before.
  {
    name: "an optional field added",
    edit: (d) =>
      type(d, "PlaceUpsert").fields.push({ name: "x", type: { k: "string" }, optional: true }),
  },
  {
    name: "a required field added",
    edit: (d) =>
      type(d, "PlaceUpsert").fields.push({ name: "x", type: { k: "int" }, optional: false }),
  },
  {
    name: "an optional field becomes required",
    edit: (d) => (field(d, "PlaceUpsert", "tags").optional = false),
  },
  {
    name: "double to int",
    edit: (d) => (field(d, "LineupProps", "ratio").type = { k: "int" }),
  },
  {
    name: "any JSON becomes typed",
    edit: (d) => (field(d, "LineupProps", "extra").type = { k: "array", of: { k: "string" } }),
  },
  {
    name: "a union tag removed",
    edit: (d) => type(d, "MapGeometry").variants.pop(),
  },
  {
    name: "a block type added",
    edit: (d) =>
      d.blocks.push({ ...block(d, "lineup@1"), type: "lineup@2", propsStruct: "LineupProps" }),
  },
  {
    name: "a feed and its types added",
    edit: (d) => d.types.push({ ...type(d, "PlacesFeed"), name: "TagsFeed" }),
  },
  {
    name: "an enum value removed",
    edit: (d) => (type(d, "QuerySource").values = ["sessions"]),
  },
  {
    name: "a block variant removed",
    edit: (d) => (block(d, "lineup@1").variants = ["grid"]),
  },
  {
    name: "sent by apps: a field removed",
    edit: (d) => drop(type(d, "StatsCount").fields, (f) => f.name === "d"),
  },
  {
    name: "sent by apps: an optional field added",
    edit: (d) =>
      type(d, "StatsCount").fields.push({ name: "k", type: { k: "string" }, optional: true }),
  },
  {
    name: "sent by apps: a union tag added, without a warning",
    edit: (d) => type(d, "StatTarget").variants.push({ tag: "page", struct: "StatsCount" }),
  },
  {
    name: "sent by apps: a union tag removed",
    edit: (d) => (type(d, "StatTarget").variants = []),
    fails: "type StatTarget: tag `screen` removed",
  },
  {
    name: "sent by apps: an enum value added, without a warning",
    edit: (d) => type(d, "StatMetric").values.push("share"),
  },

  // Warnings: decoded, but an old binary may show something else.
  {
    name: "a block variant added",
    edit: (d) => block(d, "lineup@1").variants.push("carousel"),
    warns: "block lineup@1: variant `carousel` added",
  },
  {
    name: "a query filter added",
    edit: (d) =>
      type(d, "DataQueryFilter").fields.push({
        name: "placeId",
        type: { k: "string" },
        optional: true,
      }),
    warns: "DataQueryFilter.placeId: filter added",
  },
  {
    name: "an enum value added",
    edit: (d) => type(d, "QuerySource").values.push("articles"),
    warns: "type QuerySource: value `articles` added",
  },
  {
    name: "a union tag added",
    edit: (d) => type(d, "MapGeometry").variants.push({ tag: "Polygon", struct: "MapPoint" }),
    warns: "type MapGeometry: tag `Polygon` added",
  },
];

const place = (d: Doc) => d.$defs.Place;
const prop = (d: Doc, p: string) => d.$defs.Place.properties[p];
const lineupProps = (d: Doc) => d.blocks[0].props;

export const schemaCases: Case[] = [
  // Breaking: a document the release accepted that the current schema rejects.
  {
    name: "a property becomes required",
    edit: (d) => place(d).required.push("kind"),
    fails: "Place.kind: became required",
  },
  {
    name: "a required property added",
    edit: (d) => {
      place(d).properties.code = { type: "string" };
      place(d).required.push("code");
    },
    fails: "Place.code: added as required",
  },
  {
    name: "a type narrowed",
    edit: (d) => (prop(d, "capacity").type = "integer"),
    fails: "Place.capacity: type narrowed from number to integer",
  },
  {
    name: "an enum value removed",
    edit: (d) => (prop(d, "kind").enum = ["stage"]),
    fails: 'Place.kind: enum value(s) removed: "room"',
  },
  {
    name: "a maximum lowered",
    edit: (d) => (lineupProps(d).properties.columns.maximum = 4),
    fails: "block lineup@1 props.columns: maximum lowered from 6 to 4",
  },
  {
    name: "a maxLength lowered",
    edit: (d) => (lineupProps(d).properties.heading.maxLength = 100),
    fails: "block lineup@1 props.heading: maxLength lowered",
  },
  {
    name: "a minimum raised",
    edit: (d) => (lineupProps(d).properties.columns.minimum = 2),
    fails: "block lineup@1 props.columns: minimum raised",
  },
  {
    name: "a bound added",
    edit: (d) => (prop(d, "capacity").minimum = 0),
    fails: "Place.capacity: minimum 0 added",
  },
  {
    name: "a pattern changed",
    edit: (d) => (prop(d, "slug").pattern = "^[a-z]{2,}$"),
    fails: "Place.slug: pattern changed",
  },
  {
    name: "a pattern added",
    edit: (d) => (prop(d, "id").pattern = "^[0-9a-f-]+$"),
    fails: "Place.id: pattern added",
  },
  {
    name: "a format added",
    edit: (d) => (prop(d, "slug").format = "uri"),
    fails: "Place.slug: format added",
  },
  {
    name: "additionalProperties becomes false",
    edit: (d) => (place(d).additionalProperties = false),
    fails: "Place: additional properties no longer allowed",
  },
  {
    name: "a record's values narrowed",
    edit: (d) => (prop(d, "name").additionalProperties.maxLength = 10),
    fails: "Place.name{*}: maxLength 10 added",
  },
  {
    name: "a list's items narrowed",
    edit: (d) => (prop(d, "tags").items.enum = ["a"]),
    fails: "Place.tags[]: enum added",
  },
  {
    name: "a definition removed",
    edit: (d) => delete d.$defs.StoredLineupBlock,
    fails: "StoredLineupBlock: definition removed",
  },
  {
    name: "a block removed",
    edit: (d) => d.blocks.pop(),
    fails: "block lineup@1: removed",
  },
  {
    name: "a stored block's variant removed",
    edit: (d) => (d.$defs.StoredLineupBlock.properties.variant.enum = ["grid"]),
    fails: "StoredLineupBlock.variant: enum value(s) removed",
  },
  {
    name: "a discriminated alternative removed",
    edit: (d) => prop(d, "geometry").oneOf.pop(),
    fails: "Place.geometry<LineString>: alternative removed",
  },
  {
    name: "a discriminated alternative narrowed",
    edit: (d) => (prop(d, "geometry").oneOf[0].properties.coordinates.maxItems = 1),
    fails: "Place.geometry<Point>.coordinates: maxItems lowered",
  },
  {
    name: "an anyOf alternative removed",
    edit: (d) => prop(d, "editionId").anyOf.pop(),
    fails: "Place.editionId<1>: no alternative of the current schema accepts it",
  },
  {
    name: "a keyword outside the compared subset",
    edit: (d) => (prop(d, "slug").not = { const: "admin" }),
    fails: "Place.slug: keyword `not` not compared",
    undecidable: true,
  },
  {
    name: "a oneOf without a discriminator changed",
    edit: (d) => (prop(d, "geometry").oneOf[1].properties.type = { type: "string" }),
    fails: "Place.geometry: oneOf changed, and its alternatives have no discriminating const",
    undecidable: true,
  },
  {
    name: "a $ref that does not resolve",
    edit: (d) => (prop(d, "blocks").items.oneOf = [{ $ref: "#/$defs/Missing" }]),
    fails: "$ref #/$defs/Missing not resolved",
    undecidable: true,
  },

  // Allowed: the current schema accepts at least as much.
  {
    name: "an optional property added",
    edit: (d) => (place(d).properties.code = { type: "string", pattern: "^[A-Z]+$" }),
  },
  {
    name: "a required property becomes optional",
    edit: (d) => (place(d).required = ["id"]),
  },
  {
    name: "an enum value added",
    edit: (d) => prop(d, "kind").enum.push("field"),
  },
  {
    name: "bounds loosened, a pattern and a format dropped",
    edit: (d) => {
      lineupProps(d).properties.columns.maximum = 12;
      delete lineupProps(d).properties.heading.maxLength;
      delete prop(d, "slug").pattern;
      delete prop(d, "id").format;
    },
  },
  {
    name: "integer widened to number",
    edit: (d) => (prop(d, "rank").type = "number"),
  },
  {
    name: "a type widened to a union of types",
    edit: (d) => (prop(d, "capacity").type = ["number", "null"]),
  },
  {
    name: "an anyOf alternative added",
    edit: (d) => prop(d, "editionId").anyOf.push({ type: "integer" }),
  },
  {
    name: "a block added to a discriminated oneOf",
    edit: (d) => {
      d.$defs.StoredMapBlock = {
        ...d.$defs.StoredLineupBlock,
        properties: {
          ...d.$defs.StoredLineupBlock.properties,
          type: { type: "string", const: "map@1" },
        },
      };
      prop(d, "blocks").items.oneOf.push({ $ref: "#/$defs/StoredMapBlock" });
    },
  },
  {
    name: "a definition and a block added",
    edit: (d) => {
      d.$defs.Tag = { type: "object" };
      d.blocks.push({ type: "map@1", props: { type: "object" } });
    },
  },
  {
    name: "annotations changed",
    edit: (d) => (prop(d, "slug").description = "The place's address part."),
  },
];
