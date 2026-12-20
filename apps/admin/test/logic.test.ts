// The checks before saving, the field descriptions, time zones, patches and the schema builder.
import { createI18n } from "@openodeon/i18n";
import {
  creditsSchema,
  LineupEntry,
  Place,
  Session,
  validateActivityTypeSchema,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { draftsOf, schemaOf } from "../src/collections/builder.tsx";
import { endFrom, nextSession, sessionsByActivity } from "../src/activities/model.ts";
import type { Resource } from "../src/content/resources.ts";
import { describeEntity, describeJsonSchema } from "../src/forms/describe.ts";
import { clean, isEmpty, mergePatch, slugify } from "../src/forms/patch.ts";
import { fromZonedInput, toZonedInput } from "../src/forms/time.ts";
import { validateEntity, validateItemData } from "../src/forms/validate.ts";

const t = createI18n("admin", "en").t;
const uuid = "00000000-0000-4000-8000-000000000001";

describe("field descriptions", () => {
  it("reads kinds, translatability, references and limits from the zod schema", () => {
    const s = Object.fromEntries(describeEntity(Session.schema).map((f) => [f.name, f]));
    expect(s.label).toMatchObject({
      kind: "text",
      translatable: true,
      required: false,
      maxBytes: 65536,
    });
    expect(s.activityIds).toMatchObject({ kind: "relation", ref: "activity", multiple: true });
    expect(s.participants).toMatchObject({ kind: "list", multiple: true });
    expect(s.participants!.item!.fields!.map((f) => f.name)).toEqual(["participantId", "billing"]);
    expect(s.placeId).toMatchObject({ kind: "relation", ref: "place", multiple: false });
    const l = Object.fromEntries(describeEntity(LineupEntry.schema).map((f) => [f.name, f]));
    expect(l.rank).toMatchObject({ kind: "number", integer: true, min: 1 });
    const p = Object.fromEntries(describeEntity(Place.schema).map((f) => [f.name, f]));
    expect(p.latitude).toMatchObject({ min: -90, max: 90 });
  });

  it("describes a custom collection's JSON Schema", () => {
    const fields = describeJsonSchema({
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", title: "Name", "x-odeon-translatable": true },
        stand: { type: "string", "x-odeon-ref": "place" },
        site: { type: "string", format: "uri" },
        level: { type: "string", enum: ["a", "b"] },
        size: { type: "integer", minimum: 1 },
        open: { type: "boolean" },
        tags: { type: "array", items: { type: "string" } },
        genres: { type: "array", items: { type: "string", enum: ["a", "b"] }, uniqueItems: true },
        crew: creditsSchema("Crew", true),
      },
      "x-odeon-order": ["name", "stand", "site", "level", "size", "open", "tags", "genres", "crew"],
    });
    expect(fields.map((f) => [f.name, f.kind, f.translatable, f.required])).toEqual([
      ["name", "markdown", true, true],
      ["stand", "relation", false, false],
      ["site", "text", false, false],
      ["level", "enum", false, false],
      ["size", "number", false, false],
      ["open", "boolean", false, false],
      ["tags", "list", false, false],
      ["genres", "list", false, false],
      ["crew", "json", true, false],
    ]);
    expect(fields.find((f) => f.name === "genres")).toMatchObject({ widget: "choices" });
    expect(fields.find((f) => f.name === "crew")).toMatchObject({ widget: "credits" });
    // Without x-odeon-order, by name.
    expect(
      describeJsonSchema({
        type: "object",
        properties: { b: { type: "string" }, a: { type: "string" } },
      }).map((f) => f.name),
    ).toEqual(["a", "b"]);
  });
});

describe("checks before saving", () => {
  const fields = describeEntity(Session.schema);
  const base = { id: uuid, schemaVersion: 1, position: 0, status: "draft" };

  it("applies the entity's cross-field rules", () => {
    const e = validateEntity(Session.schema, "Session", fields, { ...base });
    expect(t(e.activityIds!.message)).toBe(
      "Name what is on: an activity, a participant or a label.",
    );
    expect(e.activityIds!.with).toEqual(["participants", "label"]);
    const e2 = validateEntity(Session.schema, "Session", fields, {
      ...base,
      label: { en: "x" },
      startsAt: "2027-07-10T20:00:00Z",
      endsAt: "2027-07-10T19:00:00Z",
    });
    expect(t(e2.endsAt!.message)).toBe("The end needs a start and cannot be before it.");
  });

  it("says what is wrong with a session's doors, price and state", () => {
    const e = validateEntity(Session.schema, "Session", fields, {
      ...base,
      label: { en: "x" },
      startsAt: "2027-07-10T20:00:00Z",
      doorsAt: "2027-07-10T21:00:00Z",
      priceMin: 30,
      priceMax: 20,
      cancelledAt: "2027-07-01T00:00:00Z",
      postponedAt: "2027-07-01T00:00:00Z",
    });
    expect(t(e.doorsAt!.message)).toBe("The doors need a start time and cannot open after it.");
    expect(t(e.priceMax!.message)).toBe(
      "The highest price needs a lowest price and cannot be below it.",
    );
    expect(t(e.currency!.message)).toBe(
      "A price needs a currency, unless it is free; a currency needs a price.",
    );
    expect(t(e.postponedAt!.message)).toBe("A session is either cancelled or postponed, not both.");
  });

  it("reports the 64 KB limit and data: URIs with their locale", () => {
    const long = validateEntity(Session.schema, "Session", fields, {
      ...base,
      label: { en: "ok", fr: "x".repeat(70_000) },
    });
    expect(long.label).toMatchObject({ locale: "fr" });
    expect(t(long.label!.message)).toContain("64 KB");
    const data = validateEntity(Session.schema, "Session", fields, {
      ...base,
      label: { en: "see data:image/png;base64,AAAA" },
    });
    expect(t(data.label!.message)).toContain("data:");
  });

  it("checks custom collection items against their schema", () => {
    const schema = {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", "x-odeon-translatable": true, maxLength: 5 },
        n: { type: "integer", maximum: 3 },
      },
    };
    const fields = describeJsonSchema(schema);
    expect(Object.keys(validateItemData(schema, fields, { name: { en: "abc" }, n: 2 }))).toEqual(
      [],
    );
    const e = validateItemData(schema, fields, { name: { fr: "abcdefg" }, n: 4 });
    expect(e.name).toMatchObject({ locale: "fr" });
    expect(t(e.name!.message, e.name!.values)).toBe("At most 5 characters.");
    expect(t(e.n!.message, e.n!.values)).toBe("At most 3.");
    expect(t(validateItemData(schema, fields, {}).name!.message)).toBe(
      "Fill in at least one language.",
    );
  });
});

describe("merge patches", () => {
  it("sends changed fields, translatable maps whole, and null for cleared ones", () => {
    expect(
      mergePatch(
        { title: { en: "a" }, placeId: "p", day: "2027-01-01" },
        { title: { en: "a", fr: "b" }, day: "2027-01-01" },
        ["title", "placeId", "day"],
      ),
    ).toEqual({ title: { en: "a", fr: "b" }, placeId: null });
  });

  it("makes a slug of a title", () => {
    expect(slugify("  Où dormir à Benicàssim ?  ")).toBe("ou-dormir-a-benicassim");
    expect(slugify("مرحبا 🎉")).toBe("");
    expect(slugify("a".repeat(79) + " b c")).toBe("a".repeat(79));
  });

  it("counts text of nothing but spaces as blank", () => {
    expect(isEmpty("   ")).toBe(true);
    expect(isEmpty({ en: "  ", fr: "" })).toBe(true);
    expect(isEmpty({ lat: 0 })).toBe(false);
    expect(clean({ name: { en: "  " }, title: { en: "a", fr: " " }, kind: "x" })).toEqual({
      title: { en: "a" },
      kind: "x",
    });
    // Clearing a name to spaces is a cleared field, not a new value.
    expect(mergePatch({ name: { en: "a" } }, { name: { en: " " } }, ["name"])).toEqual({
      name: null,
    });
  });
});

describe("edition time zone", () => {
  it("converts wall time and UTC both ways, across daylight saving", () => {
    expect(fromZonedInput("2027-07-10T21:00", "Europe/Paris")).toBe("2027-07-10T19:00:00Z");
    expect(fromZonedInput("2027-01-10T21:00", "Europe/Paris")).toBe("2027-01-10T20:00:00Z");
    expect(toZonedInput("2027-07-10T19:00:00Z", "Europe/Paris")).toBe("2027-07-10T21:00");
    expect(toZonedInput("2027-07-10T19:00:00Z", "America/New_York")).toBe("2027-07-10T15:00");
    // 02:30 does not exist on 2027-03-28 in Paris; it moves forward.
    expect(fromZonedInput("2027-03-28T02:30", "Europe/Paris")).toBe("2027-03-28T01:30:00Z");
  });
});

describe("schema builder", () => {
  it("round-trips a schema through field drafts", () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        name: { type: "string", title: "Name", "x-odeon-translatable": true, maxLength: 200 },
        who: { type: "array", items: { type: "string", "x-odeon-ref": "participant" } },
        nested: { type: "object", properties: { a: { type: "string" } } },
      },
      required: ["name"],
      "x-odeon-order": ["name", "who", "nested"],
      additionalProperties: false,
    };
    expect(schemaOf(draftsOf(schema), schema)).toEqual(schema);
    // Moving a field changes the order the schema keeps.
    const drafts = draftsOf(schema);
    expect(schemaOf([drafts[2]!, drafts[0]!, drafts[1]!], schema)["x-odeon-order"]).toEqual([
      "nested",
      "name",
      "who",
    ]);
  });

  it("keeps a field's role, and drops it when the field's type does not take it", () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        name: { type: "string", title: "Name", "x-odeon-role": "title" },
        logo: {
          type: "string",
          "x-odeon-ref": "media",
          "x-odeon-role": "image",
        },
        site: { type: "string", format: "uri", "x-odeon-role": "link" },
      },
      "x-odeon-order": ["name", "logo", "site"],
      additionalProperties: false,
    };
    const drafts = draftsOf(schema);
    expect(drafts.map((d) => d.role)).toEqual(["title", "image", "link"]);
    expect(schemaOf(drafts, schema)).toEqual(schema);
    // A web address made a date, a picture made to point at a place: neither keeps its role.
    const changed = [
      drafts[0]!,
      { ...drafts[1]!, ref: "place" },
      { ...drafts[2]!, kind: "date" as const },
    ];
    const props = schemaOf(changed, schema).properties as Record<string, Record<string, unknown>>;
    expect(props.name!["x-odeon-role"]).toBe("title");
    expect(props.logo!["x-odeon-role"]).toBeUndefined();
    expect(props.site!["x-odeon-role"]).toBeUndefined();
  });
});

describe("the fields builder", () => {
  it("writes several choices and credits, and reads them back", () => {
    const schema = {
      type: "object",
      properties: {
        countries: {
          type: "array",
          items: { type: "string", enum: ["FR", "NO"] },
          uniqueItems: true,
        },
        credits: creditsSchema(undefined, true),
      },
      "x-odeon-order": ["countries", "credits"],
    };
    const drafts = draftsOf(schema);
    expect(drafts.map((d) => [d.name, d.kind, d.translatable])).toEqual([
      ["countries", "choices", false],
      ["credits", "credits", true],
    ]);
    expect(drafts[0]!.options).toBe("FR\nNO");
    const out = schemaOf(drafts);
    expect((out.properties as Record<string, unknown>).countries).toEqual(
      schema.properties.countries,
    );
    expect((out.properties as Record<string, unknown>).credits).toEqual(schema.properties.credits);
    expect(validateActivityTypeSchema(out).ok).toBe(true);
  });
});

describe("an activity's sessions", () => {
  const s = (id: string, fields: Record<string, unknown>) =>
    ({ id, createdAt: id, updatedAt: id, ...fields }) as Resource;
  const list = [
    s("c", { activityIds: ["a"], startsAt: "2027-07-11T20:00:00Z" }),
    s("a", { activityIds: ["a", "b"], startsAt: "2027-07-09T20:00:00Z" }),
    s("b", { activityIds: ["a"] }),
    s("d", { activityIds: ["b"], day: "2027-07-10" }),
  ];

  it("groups the edition's sessions by activity, in time order, undated last", () => {
    const by = sessionsByActivity(list);
    expect(by.get("a")!.map((x) => x.id)).toEqual(["a", "c", "b"]);
    expect(by.get("b")!.map((x) => x.id)).toEqual(["a", "d"]);
  });

  it("names the next session, else one without a day", () => {
    const by = sessionsByActivity(list);
    expect(nextSession(by.get("a")!, Date.parse("2027-07-10T00:00:00Z"))!.id).toBe("c");
    expect(nextSession(by.get("a")!, Date.parse("2027-08-01T00:00:00Z"))!.id).toBe("b");
    expect(nextSession(by.get("b")!, Date.parse("2027-08-01T00:00:00Z"))).toBeNull();
  });

  it("ends a session the activity's length after its start", () => {
    expect(endFrom("2027-07-09T20:00:00Z", 45)).toBe("2027-07-09T20:45:00Z");
  });
});
