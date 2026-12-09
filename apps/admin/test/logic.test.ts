// The checks before saving, the field descriptions, time zones, patches and error messages.
import { createI18n } from "@openodeon/i18n";
import {
  creditsSchema,
  LineupEntry,
  Place,
  presentSession,
  Session,
  validateActivityTypeSchema,
} from "@openodeon/schema";
import { OdeonApiError } from "@openodeon/sdk";
import { describe, expect, it } from "vitest";
import { AuthError } from "../src/api/client.ts";
import { draftsOf, schemaOf } from "../src/collections/builder.tsx";
import { endFrom, nextSession, sessionsByActivity } from "../src/activities/model.ts";
import { sessionAside, sessionTitle } from "../src/content/context.tsx";
import type { Resource } from "../src/content/resources.ts";
import { describeEntity, describeJsonSchema } from "../src/forms/describe.ts";
import { publishPermission, writePermission } from "../src/auth/permissions.ts";
import { clean, isEmpty, mergePatch, slugify } from "../src/forms/patch.ts";
import { fromZonedInput, toZonedInput } from "../src/forms/time.ts";
import { validateEntity, validateItemData } from "../src/forms/validate.ts";
import { errorMessage, KNOWN_ERROR_CODES } from "../src/i18n/errors.ts";
import { navItemOfPath, navItems } from "../src/shell/nav.ts";
import { resourceByKey, resourceTabs } from "../src/content/resources.ts";
import { daysOf, LISTED_DAYS_MAX } from "../src/editor/widgets/query.tsx";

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

  it("pages are written and published with site:write, other content with its own", () => {
    expect(writePermission("pages")).toBe("site:write");
    expect(publishPermission("pages")).toBe("site:write");
    expect(writePermission("articles")).toBe("content:write");
    expect(publishPermission("articles")).toBe("content:publish");
    expect(writePermission("media")).toBe("media:write");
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

describe("error messages", () => {
  it("translates every code the admin knows and falls back to the code", () => {
    for (const code of KNOWN_ERROR_CODES.api) {
      const err = new OdeonApiError({
        status: 400,
        body: { error: { code } },
        method: "GET",
        url: "/",
      });
      expect(errorMessage(t, err), code).not.toMatch(/^Something went wrong \(/);
    }
    for (const code of KNOWN_ERROR_CODES.auth)
      expect(errorMessage(t, new AuthError(400, code)), code).not.toMatch(
        /^Something went wrong \(/,
      );
    const unknown = new OdeonApiError({
      status: 400,
      body: { error: { code: "brand_new" } },
      method: "GET",
      url: "/",
    });
    expect(errorMessage(t, unknown)).toBe("Something went wrong (brand_new).");
    const forbidden = new OdeonApiError({
      status: 403,
      body: { error: { code: "forbidden", permission: "content:publish" } },
      method: "GET",
      url: "/",
    });
    expect(errorMessage(t, forbidden)).toBe(
      "Your role does not allow this (it needs content:publish).",
    );
    const disabled = (product: string) =>
      new OdeonApiError({
        status: 403,
        body: { error: { code: "product_disabled", product } },
        method: "PUT",
        url: "/",
      });
    expect(errorMessage(t, disabled("app"))).toBe(
      "This event's plan does not include the app, so it cannot be changed, built or published.",
    );
    expect(errorMessage(t, disabled("site"))).toMatch(/does not include the website/);
  });
});

describe("navigation", () => {
  it("has no entry for categories: their list is a tab of the sessions screen", () => {
    const p = { org: "o", event: "e", edition: "ed" };
    expect(navItems().map((i) => i.id)).not.toContain("content:categories");
    for (const path of ["/o/o/e/e/ed/ed/c/categories", "/o/o/e/e/ed/ed/c/categories/some-id"])
      expect(navItemOfPath(path, p)?.id).toBe("content:sessions");
  });

  it("shows the seasons as a tab of the sessions screen to a venue only", () => {
    const sessions = resourceByKey("sessions")!;
    expect(resourceTabs(sessions, true).map((r) => r.key)).toEqual([
      "sessions",
      "categories",
      "seasons",
    ]);
    expect(resourceTabs(sessions, false).map((r) => r.key)).toEqual(["sessions", "categories"]);
    expect(navItems().map((i) => i.id)).not.toContain("content:seasons");
  });

  it("lists a query's days up to 60, and leaves a longer edition to a date input", () => {
    expect(daysOf("2027-07-09", "2027-07-11")).toEqual(["2027-07-09", "2027-07-10", "2027-07-11"]);
    expect(daysOf("2027-01-01", "2027-03-01")).toHaveLength(LISTED_DAYS_MAX);
    expect(daysOf("2027-01-01", "2027-03-02")).toBeNull();
  });

  it("has one entry for what an edition holds and all of the event's: the second is a tab", () => {
    const p = { org: "o", event: "e", edition: "ed" };
    const ids = navItems().map((i) => i.id);
    for (const key of ["participants", "places", "partners"])
      expect(ids).not.toContain(`content:${key}`);
    const screens = {
      "content:lineup": ["lineup", "c/lineup/some-id", "c/participants", "c/participants/some-id"],
      "content:place-entries": ["places", "c/place-entries/some-id", "c/places", "c/places/new"],
      "content:partner-entries": ["partners", "c/partner-entries/some-id", "c/partners"],
    };
    for (const [id, paths] of Object.entries(screens))
      for (const path of paths)
        expect(navItemOfPath(`/o/o/e/e/ed/ed/${path}`, p)?.id, path).toBe(id);
  });
});

describe("a session's title and what its row says beside it", () => {
  const r = (id: string, fields: Record<string, unknown>) =>
    [id, { id, createdAt: "", updatedAt: "", ...fields } as Resource] as const;
  const activities = new Map([
    r("a1", { title: { en: "Paper Boats" } }),
    r("a2", { title: { en: "Tide Table" } }),
  ]);
  const people = new Map([
    r("p1", { name: { en: "Mara Vint" } }),
    r("p2", { name: { en: "Odalie" } }),
  ]);
  const list = (names: string[]) => new Intl.ListFormat("en").format(names);
  const sessions = [
    {
      activityIds: ["a1", "a2"],
      participants: [{ participantId: "p2", billing: "support" }],
      label: { en: "Shorts 1" },
    },
    {
      participants: [
        { participantId: "p1", billing: "headliner" },
        { participantId: "p2", billing: "support" },
      ],
      label: { en: "Album launch" },
    },
    { label: { en: "Doors open" } },
  ];

  it("derives the title with the schema's helper", () => {
    for (const s of sessions) {
      const expected = presentSession(
        {
          label: (s.label as { en: string }).en,
          activities: (s.activityIds ?? []).map((id) => ({
            title: (activities.get(id)!.title as { en: string }).en,
          })),
          participants: (s.participants ?? []).map((p) => ({
            name: (people.get(p.participantId)!.name as { en: string }).en,
            billing: p.billing as "headliner" | "support",
          })),
        },
        "en",
      ).title;
      expect(sessionTitle(s, activities, people, ["en"])).toBe(expected);
    }
  });

  it("says beside the title what the title does not, whatever it is derived from", () => {
    for (const s of sessions) {
      const title = sessionTitle(s, activities, people, ["en"]);
      const aside = sessionAside(s, title, activities, people, ["en"], list);
      // Nothing is said twice: not the title, and every name once, the title's or the row's.
      expect(aside.label).not.toBe(title);
      expect(aside.activities).not.toContain(title);
      const said = [title, aside.label ?? "", ...aside.activities, ...aside.withNames].join(" | ");
      for (const name of ["Paper Boats", "Tide Table", "Odalie", "Shorts 1"]) {
        const named = s.activityIds?.length || s.participants?.length || s.label;
        if (named && said.includes(name)) expect(said.split(name).length).toBe(2);
      }
    }
    // A label-only session says nothing beside its title.
    const only = sessions[2]!;
    const aside = sessionAside(
      only,
      sessionTitle(only, activities, people, ["en"]),
      activities,
      people,
      ["en"],
      list,
    );
    expect(aside).toEqual({ label: undefined, activities: [], withNames: [] });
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
