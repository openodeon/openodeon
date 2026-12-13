import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Activity,
  ActivityEntry,
  activityItem,
  activityItemSchema,
  ActivityType,
  creditsSchema,
  fixtureActivities,
  fixtureActivityEntries,
  fixtureActivityTypes,
  presentSession,
  sessionHeadliners,
  sessionItem,
  validateActivityTypeSchema,
  collectionPropertyOrder,
  Article,
  Collection,
  CollectionItem,
  customFeedKey,
  customFeedName,
  entities,
  EventMap,
  Faq,
  fixtureMapFeatures,
  fixtureMaps,
  MapFeature,
  isFeedCollection,
  feeds,
  feedSchemaFor,
  fixtureArticles,
  fixtureCollection,
  fixtureCollectionItems,
  fixtureFaqs,
  fixtureLineup,
  fixturePartnerEntries,
  fixturePromoEntries,
  fixturePromos,
  fixturePlaceEntries,
  fixtureMedia,
  fixturePages,
  fixtureParticipants,
  fixturePartners,
  fixturePlaces,
  fixtureTags,
  fixtureTicketTypes,
  fixtureCategories,
  fixtureSeasons,
  fixtureVenueSessions,
  flattenCollectionItem,
  isPublic,
  LineupEntry,
  Media,
  Page,
  Participant,
  participantItem,
  participantItemSchema,
  Partner,
  PartnerEntry,
  Promo,
  PromoEntry,
  partnerItem,
  partnerItemSchema,
  Place,
  PlaceEntry,
  placeItem,
  placeItemSchema,
  Tag,
  TicketType,
  TEXT_MAX_BYTES,
  textProblem,
  Category,
  Season,
  validateCollectionItem,
  validateCollectionSchema,
  blockRegistry,
  defOf,
  canonicalJson,
  capabilitySet,
  capsHash,
  contractJsonSchema,
  currentCapabilities,
  dataQuerySchema,
  defineBlock,
  Edition,
  Event,
  eventLocalesSchema,
  field,
  fieldMeta,
  unwrapSchema,
  fixtureEdition,
  fixtureEvent,
  fixtureForm,
  fixtureLayoutSnapshot,
  fixtureSite,
  fixtureApp,
  Form,
  Site,
  App,
  fixtureSessions,
  formatClientHeader,
  layoutSnapshotSchema,
  localeTag,
  msg,
  parseClientHeader,
  PROTOCOL,
  scheduleBlock,
  Session,
  sessionsFeedSchema,
  sha256Hex,
  snapshotName,
  translatable,
} from "../src/index.ts";

const srcDir = fileURLToPath(new URL("../src", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sourceFiles(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
}

/** Day of an instant in an IANA time zone. */
function dayIn(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

describe("i18n descriptors", () => {
  const calls = sourceFiles(srcDir).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/\bmsg\(([\s\S]*?)\)/g)].map((m) => ({
      file: f,
      args: m[1]!.trim(),
    })),
  );
  const literal = /^"([^"\\]+)",\s*"((?:[^"\\]|\\.)+)",?$/;

  it("every msg() id follows the convention", () => {
    const ids = new Map<string, string>();
    for (const c of calls) {
      if (c.file.endsWith("i18n.ts")) continue;
      // A call without two string literals fails `pnpm i18n:check`.
      const m = literal.exec(c.args);
      if (!m) continue;
      const [, id, message] = m;
      // The last form names a setting of the built-in design (`design.ts`), shown by the admin.
      expect(id).toMatch(
        /^(field\.[a-zA-Z]+\.[a-zA-Z]+\.(label|help)|enum\.[A-Z][A-Za-z]+\.[a-z][A-Za-z0-9]*|block\.[a-z][A-Za-z0-9]*\.label|admin\.site\.design\.[a-z][A-Za-z0-9]*)$/,
      );
      if (ids.has(id!)) expect(ids.get(id!), id).toBe(message);
      ids.set(id!, message!);
    }
    expect(ids.size).toBeGreaterThan(20);
  });

  it("enum option labels cover every enum value, with ids named after the enum", () => {
    const js = JSON.stringify(contractJsonSchema());
    const fields: {
      enum?: string[];
      "x-field"?: { options?: { value: string; label: { id: string } }[] };
    }[] = [];
    JSON.parse(js, (_k, v) => {
      if (v && typeof v === "object" && v["x-field"]?.kind === "enum") fields.push(v);
      return v;
    });
    expect(fields.length).toBeGreaterThan(0);
    for (const f of fields) {
      const values =
        f.enum ?? (f as { anyOf?: { enum?: string[] }[] }).anyOf?.find((a) => a.enum)?.enum;
      const options = f["x-field"]!.options!;
      expect(options.map((o) => o.value)).toEqual(values);
      for (const o of options)
        expect(o.label.id).toMatch(new RegExp(`^enum\\.[A-Za-z]+\\.${o.value}$`));
    }
  });

  it("field metadata holds descriptors, not strings", () => {
    const meta = fieldMeta(Session.schema.shape.label)!;
    expect(meta.label).toEqual({ id: "field.session.label.label", message: "Label" });
    expect(meta.translatable).toBe(true);
    expect(scheduleBlock.label).toEqual(msg("block.schedule.label", "Schedule"));
  });
});

describe("locales", () => {
  it("accepts any well-formed BCP 47 tag", () => {
    for (const t of [
      "fr",
      "pt-BR",
      "zh-Hant",
      "zh-Hant-TW",
      "en-XA",
      "sr-Latn-RS",
      "x-klingon",
      "es-419",
    ]) {
      expect(localeTag.safeParse(t).success, t).toBe(true);
    }
    for (const t of ["", "en_US", "-fr", "fr-", "toolongtag", "fr--CA"]) {
      expect(localeTag.safeParse(t).success, t).toBe(false);
    }
  });

  it("requires the default locale to be enabled", () => {
    expect(
      eventLocalesSchema.safeParse({ defaultLocale: "en", enabledLocales: ["en", "fr"] }).success,
    ).toBe(true);
    expect(
      eventLocalesSchema.safeParse({ defaultLocale: "de", enabledLocales: ["en", "fr"] }).success,
    ).toBe(false);
    expect(eventLocalesSchema.safeParse({ defaultLocale: "en", enabledLocales: [] }).success).toBe(
      false,
    );
  });

  it("marks only translatable fields and flattens them in items", () => {
    const translatableFields = Object.entries(Session.schema.shape)
      .filter(([, s]) => fieldMeta(s as z.ZodType)?.translatable)
      .map(([k]) => k);
    expect(translatableFields).toEqual(["label", "links"]);
    expect(Session.schema.shape.label.safeParse({ fr: "Concert" }).success).toBe(true);
    expect(Session.schema.shape.label.safeParse({}).success).toBe(false);
    expect(Session.schema.shape.label.safeParse("Concert").success).toBe(false);
    const item = Session.itemSchema.shape as Record<string, z.ZodType>;
    expect(item.title!.safeParse("Concert").success).toBe(true);
    expect(item.label!.safeParse(undefined).success).toBe(true);
    expect(fieldMeta(item.label!)?.translatable).toBeUndefined();
    expect(fieldMeta(item.title!)?.label.id).toBe("field.session.title.label");
  });

  it("field() keeps translatable from the schema", () => {
    const s = field(translatable(z.string()).optional(), {
      kind: "text",
      label: msg("field.x.y.label", "Y"),
    });
    expect(fieldMeta(s)?.translatable).toBe(true);
  });
});

describe("entities", () => {
  it("fixtures are valid", () => {
    const sets: [{ schema: z.ZodType }, unknown[]][] = [
      [Event, [fixtureEvent]],
      [Edition, [fixtureEdition]],
      [Session, [...fixtureSessions, ...fixtureVenueSessions]],
      [Participant, fixtureParticipants],
      [LineupEntry, fixtureLineup],
      [ActivityType, fixtureActivityTypes],
      [Activity, fixtureActivities],
      [ActivityEntry, fixtureActivityEntries],
      [Place, fixturePlaces],
      [PlaceEntry, fixturePlaceEntries],
      [Category, fixtureCategories],
      [Season, fixtureSeasons],
      [Tag, fixtureTags],
      [Partner, fixturePartners],
      [PartnerEntry, fixturePartnerEntries],
      [Promo, fixturePromos],
      [PromoEntry, fixturePromoEntries],
      [Article, fixtureArticles],
      [Faq, fixtureFaqs],
      [Page, fixturePages],
      [Media, fixtureMedia],
      [Form, [fixtureForm]],
      [EventMap, fixtureMaps],
      [MapFeature, fixtureMapFeatures],
      [Site, [fixtureSite]],
      [App, [fixtureApp]],
      [Collection, [fixtureCollection]],
      [TicketType, fixtureTicketTypes],
      [CollectionItem, fixtureCollectionItems],
    ];
    expect(sets.map(([e]) => e)).toEqual([...entities]);
    for (const [e, docs] of sets) {
      expect(docs.length).toBeGreaterThan(0);
      for (const d of docs) expect(e.schema.parse(d)).toEqual(d);
    }
    for (const item of fixtureCollectionItems) {
      expect(validateCollectionItem(fixtureCollection.jsonSchema, item.data)).toEqual({ ok: true });
    }
    for (const a of fixtureActivities) {
      const type = fixtureActivityTypes.find((t) => t.id === a.activityTypeId);
      if (a.data) expect(validateCollectionItem(type!.jsonSchema, a.data)).toEqual({ ok: true });
      for (const p of a.participants ?? []) {
        if (p.role) expect(type!.roles!.map((r) => r.key)).toContain(p.role);
      }
    }
  });

  it("fixtures cover drafts, scheduled items, places without coordinates and tags of several kinds", () => {
    const now = Date.parse("2027-05-01T00:00:00Z");
    const all = [
      ...fixtureSessions,
      ...fixtureLineup,
      ...fixturePlaceEntries,
      ...fixtureArticles,
      ...fixtureFaqs,
      ...fixtureCollectionItems,
    ];
    expect(all.some((d) => d.status === "draft")).toBe(true);
    expect(all.some((d) => d.status === "published" && !isPublic(d, now))).toBe(true);
    expect(fixturePlaces.some((p) => p.latitude === undefined)).toBe(true);
    expect(fixturePlaces.some((p) => p.latitude !== undefined)).toBe(true);
    expect(new Set(fixtureTags.map((t) => t.kind)).size).toBeGreaterThanOrEqual(3);
    const group = fixtureParticipants.find((p) => p.kind === "group")!;
    expect(fixtureParticipants.some((p) => p.memberOfId === group.id)).toBe(true);
    expect(fixtureSessions.some((s) => !s.startsAt && s.day)).toBe(true);
    expect(fixtureSessions.some((s) => !s.startsAt && !s.day)).toBe(true);
    expect(fixtureSessions.some((s) => !s.label && s.participants?.length)).toBe(true);
    expect(fixtureSessions.some((s) => !s.label && s.activityIds?.length)).toBe(true);
    expect(fixtureSessions.some((s) => s.label && s.activityIds && s.participants)).toBe(true);
    expect(fixtureActivityEntries.some((e) => e.status === "draft")).toBe(true);
  });

  it("Session times, day and what is on", () => {
    const base = {
      id: fixtureSessions[0]!.id,
      position: 0,
      status: "published",
      schemaVersion: 1,
    };
    const label = { en: "Doors" };
    const [a1, a2] = fixtureActivities;
    const p1 = fixtureParticipants[0]!.id;
    const ok = (d: object) => Session.schema.safeParse({ ...base, ...d }).success;
    expect(ok({ label })).toBe(true);
    expect(ok({ label, day: "2027-07-10" })).toBe(true);
    expect(ok({ label, startsAt: "2027-07-10T10:00:00Z" })).toBe(true);
    expect(ok({ label, endsAt: "2027-07-10T10:00:00Z" })).toBe(false);
    expect(ok({ label, startsAt: "2027-07-10T10:00:00Z", day: "2027-07-10" })).toBe(false);
    expect(ok({})).toBe(false);
    expect(ok({ participants: [], activityIds: [] })).toBe(false);
    expect(ok({ participants: [{ participantId: p1, billing: "headliner" }] })).toBe(true);
    expect(ok({ participants: [{ participantId: p1 }] })).toBe(false);
    expect(ok({ participants: [{ participantId: p1, billing: "opener" }] })).toBe(false);
    expect(
      ok({
        participants: [
          { participantId: p1, billing: "headliner" },
          { participantId: p1, billing: "support" },
        ],
      }),
    ).toBe(false);
    expect(ok({ activityIds: [a1!.id, a2!.id] })).toBe(true);
    expect(ok({ activityIds: [a1!.id, a1!.id] })).toBe(false);
    expect(
      ok({
        label,
        activityIds: [a1!.id],
        participants: [{ participantId: p1, billing: "support" }],
      }),
    ).toBe(true);
    expect(ok({ label, placeId: "place-main" })).toBe(false);
    const item = Session.itemSchema.shape as Record<string, z.ZodType>;
    expect(item.title!.safeParse(undefined).success).toBe(false);
    expect(item.startsAt!.safeParse(undefined).success).toBe(true);
  });

  it("Session doors, price, currency, postponement and age rules", () => {
    const base = {
      id: fixtureSessions[0]!.id,
      label: { en: "Show" },
      position: 0,
      status: "published",
      schemaVersion: 1,
    };
    const ok = (d: object) => Session.schema.safeParse({ ...base, ...d }).success;
    const startsAt = "2027-07-10T20:00:00Z";
    expect(ok({ startsAt, doorsAt: "2027-07-10T19:00:00Z" })).toBe(true);
    expect(ok({ startsAt, doorsAt: startsAt })).toBe(true);
    expect(ok({ startsAt, doorsAt: "2027-07-10T20:30:00Z" })).toBe(false);
    expect(ok({ day: "2027-07-10", doorsAt: "2027-07-10T19:00:00Z" })).toBe(false);
    expect(ok({ priceMin: 0 })).toBe(true);
    expect(ok({ priceMin: 25, currency: "EUR" })).toBe(true);
    expect(ok({ priceMin: 25, priceMax: 35, currency: "EUR" })).toBe(true);
    expect(ok({ priceMin: 25 })).toBe(false);
    expect(ok({ priceMin: 0, priceMax: 10 })).toBe(false);
    expect(ok({ priceMin: 35, priceMax: 25, currency: "EUR" })).toBe(false);
    expect(ok({ priceMax: 25, currency: "EUR" })).toBe(false);
    expect(ok({ currency: "EUR" })).toBe(false);
    expect(ok({ priceMin: 25, currency: "eur" })).toBe(false);
    expect(ok({ priceMin: -1, currency: "EUR" })).toBe(false);
    const at = "2027-07-01T10:00:00Z";
    expect(ok({ postponedAt: at })).toBe(true);
    expect(ok({ postponedAt: at, cancelledAt: at })).toBe(false);
    expect(ok({ availability: "fewLeft", onSaleAt: at })).toBe(true);
    expect(ok({ availability: "gone" })).toBe(false);
    expect(ok({ minimumAge: 18 })).toBe(true);
    expect(ok({ minimumAge: 22 })).toBe(false);
    expect(ok({ minimumAge: 17.5 })).toBe(false);
  });

  it("translatable text is at most 64 KB and holds no data: URI", () => {
    const title = Activity.schema.shape.title;
    expect(title.safeParse({ en: "a".repeat(TEXT_MAX_BYTES) }).success).toBe(true);
    expect(title.safeParse({ en: "a".repeat(TEXT_MAX_BYTES + 1) }).success).toBe(false);
    expect(title.safeParse({ en: "é".repeat(TEXT_MAX_BYTES / 2 + 1) }).success).toBe(false);
    expect(textProblem("![x](data:image/png;base64,AAAA)")).toBe("data_uri");
    expect(textProblem("see data:,hello")).toBe("data_uri");
    expect(textProblem("Big data: a talk")).toBeNull();
    const links = Session.schema.shape.links;
    expect(links.safeParse({ en: [{ kind: "video", url: "https://v.example/x" }] }).success).toBe(
      true,
    );
    expect(links.safeParse({ en: [{ kind: "video", url: "javascript:alert(1)" }] }).success).toBe(
      false,
    );
    expect(
      Participant.schema.shape.details.safeParse({
        en: [{ label: "x", value: "data:text/html,<b>x</b>" }],
      }).success,
    ).toBe(false);
  });

  it("public state: published and not scheduled for later", () => {
    const now = Date.parse("2027-06-01T00:00:00Z");
    expect(isPublic({ status: "published" }, now)).toBe(true);
    expect(isPublic({ status: "draft" }, now)).toBe(false);
    expect(isPublic({ status: "published", publishedAt: "2027-06-01T00:00:00Z" }, now)).toBe(true);
    expect(isPublic({ status: "published", publishedAt: "2027-06-01T00:00:01Z" }, now)).toBe(false);
    expect(isPublic({}, now)).toBe(true);
  });

  it("participant items merge the lineup entry", () => {
    const [p, , aurore] = fixtureParticipants;
    const entry = fixtureLineup[1]!;
    const { bio: _b, details: _d, slug: _s, ...rest } = aurore!;
    const flat = { ...rest, name: aurore!.name.en!, links: aurore!.links!.en };
    const item = participantItem(flat, entry);
    expect(participantItemSchema.parse(item)).toEqual(item);
    expect(item.tagIds).toEqual([...aurore!.tagIds!, ...entry.tagIds!]);
    expect(item).toMatchObject({ position: 2, rank: 2 });
    const noTags = participantItem(
      { id: p!.id, kind: p!.kind, name: "x", schemaVersion: 1 },
      fixtureLineup[2]!,
    );
    expect(noTags).not.toHaveProperty("tagIds");
    expect(noTags).not.toHaveProperty("rank");
  });

  it("place and partner items take their position from the entry, and a partner its entry's tags", () => {
    const stage = fixturePlaces[2]!;
    const { slug: _s, description: _d, links: _l, ...place } = stage;
    const placed = placeItem({ ...place, name: stage.name.en! }, { position: 7 });
    expect(placeItemSchema.parse(placed)).toEqual(placed);
    expect(placed.position).toBe(7);

    const [brewer] = fixturePartners;
    const flat = { ...brewer!, name: brewer!.name.en!, links: brewer!.links!.en };
    const tier = "7a900000-0000-4000-8000-000000000009";
    const item = partnerItem(flat, { position: 3, tagIds: [brewer!.tagIds![0]!, tier] });
    expect(partnerItemSchema.parse(item)).toEqual(item);
    expect(item).toMatchObject({ position: 3, tagIds: [...brewer!.tagIds!, tier] });
    const { tagIds: _t, ...untagged } = flat;
    expect(partnerItem(untagged, { position: 1 })).not.toHaveProperty("tagIds");
  });

  it("rejects bad times, ids and time zones", () => {
    const s = fixtureSessions[0]!;
    expect(Session.schema.safeParse({ ...s, startsAt: "2027-07-09T16:00:00+02:00" }).success).toBe(
      false,
    );
    expect(Session.schema.safeParse({ ...s, startsAt: "2027-07-09T16:00Z" }).success).toBe(false);
    expect(Session.schema.safeParse({ ...s, startsAt: "2027-07-09T14:00:00.250Z" }).success).toBe(
      true,
    );
    expect(Session.schema.safeParse({ ...s, endsAt: "2027-07-09T13:00:00Z" }).success).toBe(false);
    expect(Session.schema.safeParse({ ...s, id: "not-a-uuid" }).success).toBe(false);
    expect(Session.schema.safeParse({ ...s, availability: "party" }).success).toBe(false);
    expect(Edition.schema.safeParse({ ...fixtureEdition, timeZone: "Mars/Olympus" }).success).toBe(
      false,
    );
    expect(
      Edition.schema.safeParse({ ...fixtureEdition, timeZone: "America/Argentina/Buenos_Aires" })
        .success,
    ).toBe(true);
    expect(Edition.schema.safeParse({ ...fixtureEdition, endsOn: "2027-07-08" }).success).toBe(
      false,
    );
    // A venue's edition has neither date; one date alone is never valid.
    const { startsOn, endsOn, ...dateless } = fixtureEdition;
    expect(Edition.schema.safeParse(dateless).success).toBe(true);
    expect(Edition.schema.safeParse({ ...dateless, startsOn }).success).toBe(false);
    expect(Edition.schema.safeParse({ ...dateless, endsOn }).success).toBe(false);
    const { perpetual: _, ...withoutPerpetual } = fixtureEvent;
    expect(Event.schema.safeParse(withoutPerpetual).success).toBe(false);
    expect(Event.schema.safeParse({ ...fixtureEvent, perpetual: true }).success).toBe(true);
    expect(Event.schema.safeParse({ ...fixtureEvent, perpetual: "yes" }).success).toBe(false);
  });

  it("fixtures cover local midnight and both locales", () => {
    const tz = fixtureEdition.timeZone;
    const timed = fixtureSessions.filter((s) => s.startsAt && s.endsAt) as Required<
      Pick<(typeof fixtureSessions)[number], "startsAt" | "endsAt">
    >[];
    const days = new Set(timed.map((s) => dayIn(s.startsAt, tz)));
    expect([...days].sort()).toEqual(["2027-07-09", "2027-07-10", "2027-07-11"]);
    expect(timed.some((s) => dayIn(s.startsAt, tz) !== dayIn(s.endsAt, tz))).toBe(true);
    expect(timed.some((s) => dayIn(s.startsAt, tz) !== s.startsAt.slice(0, 10))).toBe(true);
    expect(fixtureActivities.some((a) => !("en" in a.title))).toBe(false);
    expect(fixtureActivities.some((a) => !("fr" in a.title))).toBe(true);
    expect(fixtureSessions.some((s) => s.label && !("fr" in s.label))).toBe(true);
    expect(new Set(fixtureSessions.map((s) => s.placeId)).size).toBeGreaterThanOrEqual(3);
  });
});

describe("activities", () => {
  const [talk] = fixtureActivityTypes;
  const [making] = fixtureActivities;
  const p1 = fixtureParticipants[0]!.id;

  it("a type has fields of the collection subset, without roles on a card", () => {
    expect(validateActivityTypeSchema(talk!.jsonSchema)).toEqual({ ok: true });
    const withRole = {
      type: "object",
      properties: { name: { type: "string", "x-odeon-role": "title" } },
    };
    expect(validateActivityTypeSchema(withRole)).toEqual({
      ok: false,
      issues: [{ path: "/properties/name/x-odeon-role", code: "unsupported_keyword" }],
    });
    expect(ActivityType.schema.safeParse({ ...talk, jsonSchema: withRole }).success).toBe(false);
    const { jsonSchema: _j, roles: _r, ...bare } = talk!;
    expect(ActivityType.schema.safeParse(bare).success).toBe(true);
    const twice = [...talk!.roles!, talk!.roles![0]!];
    expect(ActivityType.schema.safeParse({ ...talk, roles: twice }).success).toBe(false);
    expect(ActivityType.schema.safeParse({ ...talk, namePlural: undefined }).success).toBe(false);
  });

  it("the type item flattens role labels", () => {
    const item = ActivityType.itemSchema.parse({
      ...talk,
      name: "Talk",
      namePlural: "Talks",
      roles: [{ key: "speaker", label: "Speaker" }],
    });
    expect(item.roles).toEqual([{ key: "speaker", label: "Speaker" }]);
  });

  it("data and roles need a type; a participant is listed once per role", () => {
    const ok = (d: object) => Activity.schema.safeParse({ ...making, ...d }).success;
    expect(ok({ activityTypeId: undefined, participants: [{ participantId: p1 }] })).toBe(true);
    expect(ok({ activityTypeId: undefined, data: { level: "beginner" } })).toBe(false);
    expect(ok({ activityTypeId: undefined })).toBe(false);
    expect(
      ok({
        participants: [
          { participantId: p1, role: "speaker" },
          { participantId: p1, role: "moderator" },
        ],
      }),
    ).toBe(true);
    expect(
      ok({
        participants: [
          { participantId: p1, role: "speaker" },
          { participantId: p1, role: "speaker" },
        ],
      }),
    ).toBe(false);
    expect(ok({ minimumAge: 22 })).toBe(false);
    expect(ok({ durationMinutes: 0 })).toBe(false);
    expect(ok({ title: undefined })).toBe(false);
  });

  it("activity items merge the entry", () => {
    const choir = fixtureActivities[2]!;
    const entry = fixtureActivityEntries[2]!;
    const { title, slug: _s, description: _d, links: _l, ...rest } = choir;
    const flat = { ...rest, title: title.en! };
    const item = activityItem(flat, entry);
    expect(item.tagIds).toEqual([...choir.tagIds!, ...entry.tagIds!]);
    expect(item.position).toBe(entry.position);
    expect(activityItemSchema.parse(item)).toEqual(item);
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

  it("names every participant when none is a headliner", () => {
    const support = [p("A", "support", "i-a"), p("B", "support")];
    expect(sessionHeadliners(support)).toEqual(support);
    expect(presentSession({ activities: [], participants: support }, "en")).toEqual({
      title: "A and B",
      imageId: "i-a",
    });
  });

  it("takes the first headliner's picture when the first activity has none", () => {
    const participants = [p("Star", "headliner", "i-star")];
    expect(presentSession({ activities: [{ title: "X" }], participants }, "en")).toEqual({
      title: "X",
      imageId: "i-star",
    });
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
  it("validates multi-value choices and credits", () => {
    const schema = {
      type: "object",
      properties: {
        genres: {
          type: "array",
          items: { type: "string", enum: ["drama", "comedy"] },
          uniqueItems: true,
        },
        crew: creditsSchema("Crew"),
        cast: creditsSchema("Cast", true),
      },
    };
    expect(validateCollectionSchema(schema)).toEqual({ ok: true });
    const check = (data: unknown) => validateCollectionItem(schema, data);
    expect(check({ genres: ["drama", "comedy"] })).toEqual({ ok: true });
    expect(check({ genres: ["drama", "drama"] })).toEqual({
      ok: false,
      issues: [{ path: "/genres", code: "unique_items" }],
    });
    expect(check({ genres: ["horror"] })).toEqual({
      ok: false,
      issues: [{ path: "/genres/0", code: "enum" }],
    });
    expect(check({ crew: [{ role: "Director", names: ["Agnès Varda"] }] })).toEqual({ ok: true });
    expect(check({ crew: [{ role: "Director", names: [] }] })).toEqual({
      ok: false,
      issues: [{ path: "/crew/0/names", code: "min_items" }],
    });
    expect(check({ crew: [{ role: "Director", names: ["A"], extra: 1 }] }).ok).toBe(false);
    expect(check({ cast: { en: [{ role: "Lead", names: ["A"] }], fr: [] } })).toEqual({ ok: true });
    expect(check({ cast: [{ role: "Lead", names: ["A"] }] })).toEqual({
      ok: false,
      issues: [{ path: "/cast", code: "translatable" }],
    });
    expect(check({ cast: { en: [{ role: "Lead", names: ["data:text/html,x"] }] } })).toEqual({
      ok: false,
      issues: [{ path: "/cast/en", code: "data_uri" }],
    });
    const node = (n: object) =>
      validateCollectionSchema({ type: "object", properties: { crew: n } });
    expect(node({ ...creditsSchema(), items: { type: "string" } })).toEqual({
      ok: false,
      issues: [{ path: "/properties/crew/items", code: "credits_mismatch" }],
    });
    expect(
      node({ type: "array", items: { type: "string" }, "x-odeon-translatable": true }),
    ).toEqual({
      ok: false,
      issues: [{ path: "/properties/crew/x-odeon-translatable", code: "invalid" }],
    });
    expect(node({ type: "array", items: { type: "string" }, uniqueItems: "yes" })).toEqual({
      ok: false,
      issues: [{ path: "/properties/crew/uniqueItems", code: "invalid" }],
    });
    const nested = { type: "object", properties: { inner: creditsSchema() } };
    expect(node(nested)).toEqual({
      ok: false,
      issues: [{ path: "/properties/crew/properties/inner/x-odeon-credits", code: "invalid" }],
    });
  });

  it("flattens a translatable credits list to one locale", () => {
    const schema = { type: "object", properties: { cast: creditsSchema("Cast", true) } };
    const cast = { en: [{ role: "Lead", names: ["A"] }], fr: [{ role: "Rôle", names: ["A"] }] };
    expect(flattenCollectionItem(schema, { cast }, (v) => v.fr)).toEqual({ cast: cast.fr });
  });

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

  it("accepts the supported subset", () => {
    expect(validateCollectionSchema(schema)).toEqual({ ok: true });
    expect(
      issues(
        obj({
          a: { type: "array", items: { type: "string", "x-odeon-ref": "collection:food-trucks" } },
        }),
      ),
    ).toEqual([]);
    expect(
      issues(
        obj({
          a: {
            type: "object",
            properties: { b: { type: "integer", maximum: 3 } },
            required: ["b"],
          },
        }),
      ),
    ).toEqual([]);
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

  it("checks x-odeon-role: known, on a root string, once, with the keywords its role needs", () => {
    const role = (r: unknown, extra: object = {}) => ({
      type: "string",
      "x-odeon-role": r,
      ...extra,
    });
    expect(
      issues(
        obj({
          name: role("title", { "x-odeon-translatable": true }),
          tagline: role("subtitle"),
          about: role("text", { "x-odeon-translatable": true }),
          logo: role("image", { "x-odeon-ref": "media" }),
          website: role("link", { format: "uri" }),
        }),
      ),
    ).toEqual([]);
    expect(issues(obj({ a: role("caption") }))).toEqual([
      "/properties/a/x-odeon-role unsupported_role",
    ]);
    expect(issues(obj({ a: role(1) }))).toEqual(["/properties/a/x-odeon-role unsupported_role"]);
    expect(issues(obj({ a: { type: "integer", "x-odeon-role": "title" } }))).toEqual([
      "/properties/a/x-odeon-role unsupported_keyword",
    ]);
    expect(issues(obj({ a: obj({ b: role("title") }) }))).toEqual([
      "/properties/a/properties/b/x-odeon-role invalid",
    ]);
    expect(issues(obj({ a: { type: "array", items: role("title") } }))).toEqual([
      "/properties/a/items/x-odeon-role invalid",
    ]);
    expect(issues(obj({ a: role("title"), b: role("title") }))).toEqual([
      "/properties/b/x-odeon-role duplicate_role",
    ]);
    expect(issues(obj({ a: role("title", { format: "date" }) }))).toEqual([
      "/properties/a/x-odeon-role conflicting_keywords",
    ]);
    expect(issues(obj({ a: role("text", { enum: ["x"] }) }))).toEqual([
      "/properties/a/x-odeon-role conflicting_keywords",
    ]);
    expect(issues(obj({ a: role("subtitle", { "x-odeon-ref": "place" }) }))).toEqual([
      "/properties/a/x-odeon-role conflicting_keywords",
    ]);
    expect(issues(obj({ a: role("image") }))).toEqual(["/properties/a/x-odeon-role role_mismatch"]);
    expect(issues(obj({ a: role("image", { "x-odeon-ref": "place" }) }))).toEqual([
      "/properties/a/x-odeon-role role_mismatch",
    ]);
    expect(issues(obj({ a: role("link") }))).toEqual(["/properties/a/x-odeon-role role_mismatch"]);
  });

  it("orders properties with x-odeon-order, else by name", () => {
    const props = { b: { type: "string" }, a: { type: "string" }, c: { type: "integer" } };
    expect(issues(obj(props, { "x-odeon-order": ["c", "a", "b"] }))).toEqual([]);
    expect(issues(obj(props, { "x-odeon-order": ["c"] }))).toEqual([]);
    expect(issues(obj(props, { "x-odeon-order": ["c", "c"] }))).toEqual(["/x-odeon-order invalid"]);
    expect(issues(obj(props, { "x-odeon-order": ["d"] }))).toEqual(["/x-odeon-order invalid"]);
    expect(issues(obj(props, { "x-odeon-order": "c" }))).toEqual(["/x-odeon-order invalid"]);
    expect(issues(obj({ a: { type: "string", "x-odeon-order": [] } }))).toEqual([
      "/properties/a/x-odeon-order unsupported_keyword",
    ]);
    expect(collectionPropertyOrder(obj(props))).toEqual(["a", "b", "c"]);
    expect(collectionPropertyOrder(obj(props, { "x-odeon-order": ["c", "b", "a"] }))).toEqual([
      "c",
      "b",
      "a",
    ]);
    expect(collectionPropertyOrder(obj(props, { "x-odeon-order": ["c"] }))).toEqual([
      "c",
      "a",
      "b",
    ]);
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

  it("flattens items to one locale with a resolved pick", () => {
    const data = fixtureCollectionItems[0]!.data;
    const pick = (v: Record<string, unknown>) => v.fr ?? v.en;
    expect(flattenCollectionItem(schema, data, pick)).toEqual({
      ...data,
      menu: "Crêpes sucrées et salées.",
    });
    expect(flattenCollectionItem(schema, data, () => undefined)).not.toHaveProperty("menu");
  });

  it("names custom feeds", () => {
    expect(customFeedName("food-trucks")).toBe("collection:food-trucks");
    expect(customFeedKey("collection:food-trucks")).toBe("food-trucks");
    expect(customFeedKey("sessions")).toBeNull();
    expect(isFeedCollection("sessions")).toBe(true);
    expect(isFeedCollection("collection:food-trucks")).toBe(false);
    expect(isFeedCollection("people")).toBe(false);
    expect(feedSchemaFor("collection:food-trucks")).toBe(feeds.custom.response);
    expect(feedSchemaFor("nope")).toBeNull();
  });
});

describe("blocks", () => {
  it("DataQuery bounds and enums", () => {
    expect(dataQuerySchema.safeParse({ source: "sessions", limit: 500 }).success).toBe(true);
    expect(dataQuerySchema.safeParse({ source: "sessions", limit: 501 }).success).toBe(false);
    expect(dataQuerySchema.safeParse({ source: "sessions", limit: -1 }).success).toBe(false);
    expect(dataQuerySchema.safeParse({ source: "people" }).success).toBe(false);
    expect(
      dataQuerySchema.safeParse({ source: "sessions", filter: { day: "10/07/2027" } }).success,
    ).toBe(false);
    expect(
      dataQuerySchema.safeParse({ source: "sessions", filter: { when: "today" }, sort: "title" })
        .success,
    ).toBe(true);
  });

  it("validates definitions", () => {
    const props = z.object({});
    const base = {
      label: msg("block.x.label", "X"),
      surfaces: ["web"] as const,
      props,
      variants: ["a"] as const,
    };
    expect(() => defineBlock({ ...base, type: "Bad@1", fallback: "hide", fixtures: [] })).toThrow();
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

  it("layout snapshot fixture is valid and named by its content", () => {
    const parsed = layoutSnapshotSchema.parse(fixtureLayoutSnapshot);
    // Every schedule fixture, placement keys included.
    const home = parsed.screens.find((s) => s.id === "home")!;
    for (const f of scheduleBlock.fixtures) {
      expect(home.blocks.map((b) => b.id)).toContain(f.block.id);
    }
    expect(home.blocks.some((b) => b.moments?.length)).toBe(true);
    expect(home.blocks.some((b) => b.children)).toBe(false);
    expect(parsed.screens[0]!.blocks.map((b) => b.id)).toEqual(["schedule-upcoming"]);
    const name = snapshotName(fixtureLayoutSnapshot);
    expect(name).toMatch(/^[0-9a-f]{64}$/);
    expect(name).toBe(sha256Hex(canonicalJson(fixtureLayoutSnapshot)));
    const reordered = Object.fromEntries(Object.entries(fixtureLayoutSnapshot).reverse());
    expect(snapshotName(reordered as typeof fixtureLayoutSnapshot)).toBe(name);
    const unknownBlock = {
      ...fixtureLayoutSnapshot,
      screens: [{ id: "s", title: "S", blocks: [{ id: "x", type: "lineup@9", props: {} }] }],
    };
    expect(layoutSnapshotSchema.safeParse(unknownBlock).success).toBe(false);
  });

  it("snapshots carry the event with dayStartsAt, and block variants the block has", () => {
    const { dayStartsAt: _d, ...noDayStart } = fixtureLayoutSnapshot.event;
    expect(
      layoutSnapshotSchema.safeParse({ ...fixtureLayoutSnapshot, event: noDayStart }).success,
    ).toBe(false);
    const { event: _event, ...rest } = fixtureLayoutSnapshot;
    expect(layoutSnapshotSchema.safeParse(rest).success).toBe(false);
    const withVariant = (variant: string) => ({
      ...fixtureLayoutSnapshot,
      screens: [
        { id: "s", title: "S", blocks: [{ ...scheduleBlock.fixtures[0]!.block, variant }] },
      ],
    });
    expect(layoutSnapshotSchema.safeParse(withVariant("list")).success).toBe(true);
    expect(layoutSnapshotSchema.safeParse(withVariant("grid")).success).toBe(false);
  });

  it("feed response carries flattened items", () => {
    const s = fixtureSessions[1]!;
    const feed = {
      proto: PROTOCOL.current,
      collection: "sessions",
      cursor: "c1",
      epoch: 0,
      full: true,
      more: false,
      upserts: [
        {
          ...s,
          title: "Les coulisses du festival",
          updatedAt: "2027-07-01T09:00:00.123456Z",
        },
      ],
      tombstones: [{ id: fixtureSessions[0]!.id, deletedAt: "2027-07-01T10:00:00Z" }],
    };
    expect(sessionsFeedSchema.parse(feed)).toEqual(feed);
    expect(sessionsFeedSchema.safeParse({ ...feed, upserts: [s] }).success).toBe(false);
    const { updatedAt: _u, ...noTime } = feed.upserts[0]!;
    expect(sessionsFeedSchema.safeParse({ ...feed, upserts: [noTime] }).success).toBe(false);
    const { epoch: _e, ...noEpoch } = feed;
    expect(sessionsFeedSchema.safeParse(noEpoch).success).toBe(false);
  });
});

describe("media fields", () => {
  /** Every media field under a schema, by its path. */
  function mediaFields(
    schema: z.ZodType,
    path: string,
    out: Map<string, z.ZodType>,
    seen: Set<unknown>,
  ) {
    if (fieldMeta(schema)?.kind === "media") out.set(path, schema);
    const { inner } = unwrapSchema(schema);
    if (seen.has(inner)) return;
    seen.add(inner);
    const d = defOf(inner);
    if (d.type === "object")
      for (const [k, s] of Object.entries(d.shape as Record<string, z.ZodType>))
        mediaFields(s, `${path}.${k}`, out, seen);
    else if (d.type === "array") mediaFields(d.element, `${path}[]`, out, seen);
    else if (d.type === "record") mediaFields(d.valueType, path, out, seen);
    else if (d.type === "pipe") mediaFields(d.in, path, out, seen);
    else if (d.type === "union")
      for (const o of d.options as z.ZodType[]) mediaFields(o, path, out, seen);
  }

  it("each says which size of image to pick", () => {
    const found = new Map<string, z.ZodType>();
    for (const e of entities) mediaFields(e.schema, e.name, found, new Set());
    for (const b of blockRegistry.all()) mediaFields(b.props, b.type, found, new Set());
    // Entities with an image, a block with one, a block with a list of them, a nested map value.
    for (const path of ["Participant.imageId", "hero@1.imageId", "image@1.items[].imageId"])
      expect([...found.keys()]).toContain(path);
    const silent = [...found]
      .filter(([, s]) => {
        const meta = fieldMeta(s)!;
        // A theme's font file is no image.
        if (meta.accept?.every((type) => type.startsWith("font/"))) return false;
        // A promo's help gives its size with its safe zone and the ratios taken.
        return !meta.image && !meta.help?.message.includes("1200 × 360");
      })
      .map(([path]) => path);
    expect(silent).toEqual([]);
  });
});
