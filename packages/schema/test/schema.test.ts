import { describe, expect, it } from "vitest";
import {
  fixtureActivities,
  presentSession,
  sessionItem,
  Collection,
  fixtureCollection,
  fixtureParticipants,
  fixtureTags,
  isPublic,
  validateCollectionItem,
  validateCollectionSchema,
  blockRegistry,
  canonicalJson,
  capabilitySet,
  capsHash,
  currentCapabilities,
  fixtureSessions,
  formatClientHeader,
  parseClientHeader,
  Session,
  sha256Hex,
} from "../src/index.ts";

describe("entities", () => {
  it("public state: published and not scheduled for later", () => {
    const now = Date.parse("2027-06-01T00:00:00Z");
    expect(isPublic({ status: "published" }, now)).toBe(true);
    expect(isPublic({ status: "draft" }, now)).toBe(false);
    expect(isPublic({ status: "published", publishedAt: "2027-06-01T00:00:00Z" }, now)).toBe(true);
    expect(isPublic({ status: "published", publishedAt: "2027-06-01T00:00:01Z" }, now)).toBe(false);
    expect(isPublic({}, now)).toBe(true);
  });
});

describe("what a session is called", () => {
  const p = (name: string, billing: "headliner" | "support", imageId?: string) => ({
    name,
    billing,
    ...(imageId ? { imageId } : {}),
  });

  it("is its first activity's title, else its headliners' names, else its label", () => {
    const activities = [{ title: "Short", imageId: "i-short" }, { title: "Feature" }];
    const participants = [p("Guest", "support", "i-guest"), p("Star", "headliner")];
    // A label is shown beside the title, and is the title only when nothing else names it.
    expect(presentSession({ label: "After dark", activities, participants }, "en")).toEqual({
      title: "Short",
      imageId: "i-short",
    });
    expect(presentSession({ activities, participants }, "en").title).toBe("Short");
    expect(presentSession({ activities: [], participants }, "en")).toEqual({ title: "Star" });
    expect(
      presentSession({ label: "Album launch", activities: [], participants }, "en").title,
    ).toBe("Star");
    expect(presentSession({ label: "Doors open", activities: [], participants: [] }, "en")).toEqual(
      { title: "Doors open" },
    );
    const two = [p("A", "headliner"), p("B", "support"), p("C", "headliner")];
    expect(presentSession({ activities: [], participants: two }, "en").title).toBe("A and C");
    expect(presentSession({ activities: [], participants: two }, "fr").title).toBe("A et C");
    expect(presentSession({ activities: [], participants: [] }, "en")).toEqual({ title: "" });
  });

  it("builds the feed item from what is public", () => {
    const [making, , choir] = fixtureActivities;
    const flatten = ({ label, links: _l, ...rest }: (typeof fixtureSessions)[number]) => ({
      ...rest,
      ...(label ? { label: label.en ?? label.fr! } : {}),
    });
    const flat = flatten(fixtureSessions[8]!);
    const [t1, t2] = fixtureTags.map((t) => t.id);
    const activities = [
      { id: choir!.id, title: "Midnight Choir", imageId: choir!.imageId, tagIds: [t1!] },
    ];
    const participants = [
      { id: fixtureParticipants[0]!.id, name: "Les Étoiles", tagIds: [t1!, t2!] },
    ];
    const item = sessionItem(flat, activities, participants, "en")!;
    expect(item.title).toBe("Midnight Choir");
    expect(item.label).toBe("Closing concert");
    // With nothing public to name, its label is its title.
    expect(sessionItem(flat, [], [], "en")!.title).toBe("Closing concert");
    expect(item.imageId).toBe(choir!.imageId);
    expect(item.tagIds).toEqual([t1, t2]);
    expect(Session.itemSchema.safeParse(item).success).toBe(true);
    const { label: _label, ...unlabelled } = flat;
    expect(sessionItem(unlabelled, [], [], "en")).toBeNull();
    const s2 = flatten(fixtureSessions[1]!);
    expect(sessionItem(s2, [], [], "en")).toBeNull();
    const only = sessionItem(s2, [{ id: making!.id, title: "Making of" }], [], "en")!;
    expect(only.activityIds).toEqual([making!.id]);
    expect(only).not.toHaveProperty("participants");
    expect(only).not.toHaveProperty("tagIds");
  });
});

describe("custom collections", () => {
  const schema = fixtureCollection.jsonSchema;
  const issues = (s: unknown) => {
    const r = validateCollectionSchema(s);
    return r.ok ? [] : r.issues.map((i) => `${i.path} ${i.code}`);
  };
  const obj = (properties: object, extra: object = {}) => ({
    type: "object",
    properties,
    ...extra,
  });

  it("refuses everything outside it", () => {
    expect(issues({ type: "array", items: { type: "string" } })).toEqual(["/type root_not_object"]);
    expect(issues(obj({ a: { $ref: "#/x" } }))).toEqual(["/properties/a/type unsupported_type"]);
    expect(issues(obj({ a: { type: ["string", "null"] } }))).toEqual([
      "/properties/a/type unsupported_type",
    ]);
    expect(issues(obj({ a: { type: "string", pattern: "x" } }))).toEqual([
      "/properties/a/pattern unsupported_keyword",
    ]);
    expect(issues(obj({}, { allOf: [] }))).toEqual(["/allOf unsupported_keyword"]);
    expect(issues(obj({ a: { type: "string", format: "email" } }))).toEqual([
      "/properties/a/format unsupported_format",
    ]);
    expect(issues(obj({ a: { type: "string", "x-odeon-ref": "person" } }))).toEqual([
      "/properties/a/x-odeon-ref unsupported_ref",
    ]);
    expect(issues(obj({ a: { type: "number", "x-odeon-translatable": true } }))).toEqual([
      "/properties/a/x-odeon-translatable unsupported_keyword",
    ]);
    expect(
      issues(obj({ a: obj({ b: { type: "string", "x-odeon-translatable": true } }) })),
    ).toEqual(["/properties/a/properties/b/x-odeon-translatable invalid"]);
    expect(
      issues(obj({ a: { type: "string", "x-odeon-translatable": true, enum: ["x"] } })),
    ).toEqual(["/properties/a/x-odeon-translatable conflicting_keywords"]);
    expect(issues(obj({ a: { type: "string" } }, { required: ["b"] }))).toEqual([
      "/required invalid",
    ]);
    expect(issues(obj({}, { additionalProperties: true }))).toEqual([
      "/additionalProperties invalid",
    ]);
    expect(issues(obj({}, { $schema: "http://json-schema.org/draft-07/schema#" }))).toEqual([
      "/$schema unsupported_dialect",
    ]);
    expect(
      Collection.schema.safeParse({ ...fixtureCollection, jsonSchema: { type: "string" } }).success,
    ).toBe(false);
  });

  it("validates items", () => {
    const check = (data: unknown) => {
      const r = validateCollectionItem(schema, data);
      return r.ok ? [] : r.issues.map((i) => `${i.path} ${i.code}`);
    };
    expect(check({ name: "x" })).toEqual([]);
    expect(check({})).toEqual(["/name required"]);
    expect(check({ name: "x", extra: 1 })).toEqual(["/extra additional_property"]);
    expect(check({ name: "x", menu: "plain" })).toEqual(["/menu translatable"]);
    expect(check({ name: "x", menu: {} })).toEqual(["/menu translatable"]);
    expect(check({ name: "x", menu: { en: "a".repeat(501) } })).toEqual(["/menu/en max_length"]);
    expect(check({ name: "x", menu: { en: "data:,x" } })).toEqual(["/menu/en data_uri"]);
    expect(check({ name: "x", placeId: "main" })).toEqual(["/placeId ref"]);
    expect(check({ name: "x", priceFrom: -1, vegetarian: "yes" })).toEqual([
      "/priceFrom minimum",
      "/vegetarian type",
    ]);
    expect(check({ name: "x", cuisines: ["pizza"] })).toEqual(["/cuisines/0 enum"]);
    expect(
      validateCollectionItem(
        { type: "object", properties: { d: { type: "string", format: "date" } } },
        { d: "10/07/2027" },
      ),
    ).toEqual({
      ok: false,
      issues: [{ path: "/d", code: "format" }],
    });
    expect(validateCollectionItem({ type: "nope" }, {})).toEqual({
      ok: false,
      issues: [{ path: "", code: "invalid_schema" }],
    });
  });
});

describe("wire formats", () => {
  it("capability sets and hash", () => {
    expect(capabilitySet(["b@1", "a@2", "b@1", "a@1"])).toEqual(["a@1", "a@2", "b@1"]);
    expect(capsHash([])).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(capsHash(["schedule@1"])).toBe(sha256Hex("schedule@1"));
    expect(capsHash(["schedule@1", "hero@1", "hero@1"])).toBe(sha256Hex("hero@1\nschedule@1"));
    expect(currentCapabilities()).toEqual(blockRegistry.types());
    expect(currentCapabilities()).toContain("schedule@1");
    expect(() => capabilitySet(["nope"])).toThrow();
  });

  it("client header round trip and lenient parse", () => {
    const hash = capsHash(currentCapabilities());
    const info = { platform: "ios", appVersion: "1.4.2", build: 57, proto: 1, capsHash: hash };
    const header = formatClientHeader(info);
    expect(header).toBe(`ios/1.4.2 (build 57; proto 1; caps ${hash})`);
    expect(parseClientHeader(header)).toEqual(info);
    // The shell's release, when the binary names it.
    const shelled = formatClientHeader({ ...info, shellVersion: "0.3.0" });
    expect(shelled).toBe(`ios/1.4.2 (build 57; proto 1; caps ${hash}; shell 0.3.0)`);
    expect(parseClientHeader(shelled)).toEqual({ ...info, shellVersion: "0.3.0" });
    expect(parseClientHeader("ios/1.0 (shell a b; shell 0.1.0)").shellVersion).toBe("0.1.0");
    expect(
      parseClientHeader(`android/2.0.0 (proto 1; build 9; future thing; caps ${hash}; x y z)`),
    ).toEqual({
      platform: "android",
      appVersion: "2.0.0",
      build: 9,
      proto: 1,
      capsHash: hash,
    });
    expect(parseClientHeader("ios/1.0")).toEqual({ platform: "ios", appVersion: "1.0" });
    expect(parseClientHeader("ios/1.0 (build -1; proto zero; caps XYZ)")).toEqual({
      platform: "ios",
      appVersion: "1.0",
    });
    for (const bad of [undefined, null, 42, "", "garbage", "(((", "/ (build 1)"]) {
      expect(() => parseClientHeader(bad)).not.toThrow();
    }
    expect(parseClientHeader("garbage")).toEqual({});
  });

  it("canonical JSON sorts keys and drops undefined", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "é"], c: undefined, A: { z: 1, y: 2 } })).toBe(
      '{"A":{"y":2,"z":1},"a":[true,null,"é"],"b":1}',
    );
  });
});
