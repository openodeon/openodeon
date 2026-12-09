import { describe, expect, it } from "vitest";
import {
  blockRegistry,
  feeds,
  fieldMeta,
  fixturePromoEntries,
  fixturePromos,
  flattenSchema,
  isPreviewQuery,
  Promo,
  PromoEntry,
  promoItemSchema,
  promoRatioFits,
  promoSlotRefId,
  statRefIdFits,
  statsBodySchema,
  translatablePaths,
  typeName,
  unwrapSchema,
} from "../src/index.ts";
import { BUNDLED_FEEDS } from "../src/build.ts";

const PROMO = fixturePromos[0]!.id;
const ID = "3ed1a000-0000-4000-8000-000000000003";

describe("promos", () => {
  it("leave a list a block cuts to a few items without a slot", () => {
    expect(isPreviewQuery(undefined)).toBe(false);
    expect(isPreviewQuery({ source: "participants", sort: "position" } as never)).toBe(false);
    expect(isPreviewQuery({ limit: 6 })).toBe(true);
    expect(isPreviewQuery({ limit: 0 })).toBe(true);
    expect(isPreviewQuery({ filter: { when: "now" } })).toBe(true);
    expect(isPreviewQuery({ filter: { when: "next" } })).toBe(true);
    expect(isPreviewQuery({ filter: { when: "upcoming" } })).toBe(false);
    expect(isPreviewQuery({ filter: { when: "today" } })).toBe(false);
  });

  it("hold an image and a link per locale, the link a url, an entity or a form without a label", () => {
    expect(translatablePaths(Promo.schema)).toEqual(["imageId", "link"]);
    expect(fieldMeta(Promo.schema.shape.imageId)).toMatchObject({
      kind: "media",
      translatable: true,
    });
    expect(fieldMeta(Promo.schema.shape.link)?.linkKinds).toEqual(["url", "entity", "form"]);
    const promo = (link: object) =>
      Promo.schema.safeParse({ ...fixturePromos[0], link: { en: link } });
    expect(promo({ kind: "url", url: "https://a.example" }).success).toBe(true);
    expect(promo({ kind: "form", formId: ID }).success).toBe(true);
    expect(promo({ kind: "entity", entity: "place", id: ID }).success).toBe(true);
    const page = promo({ kind: "page", pageId: ID });
    expect(page.success).toBe(false);
    expect(page.error!.issues[0]).toMatchObject({ path: ["link", "en", "kind"] });
    expect(promo({ kind: "screen", screenId: "home" }).success).toBe(false);
    expect(promo({ kind: "url", url: "https://a.example", label: "Go" }).success).toBe(false);
    // An image is required: at least one locale.
    expect(Promo.schema.safeParse({ ...fixturePromos[0], imageId: {} }).success).toBe(false);
  });

  it("take an image from twice to five times as wide as it is high", () => {
    expect(promoRatioFits(1200, 360)).toBe(true);
    expect(promoRatioFits(1000, 500)).toBe(true);
    expect(promoRatioFits(1000, 200)).toBe(true);
    expect(promoRatioFits(1000, 501)).toBe(false);
    expect(promoRatioFits(1001, 200)).toBe(false);
    expect(promoRatioFits(undefined, 360)).toBe(false);
  });

  it("place an entry once per slot, weighed 1 to 100, with targets on a detail slot only", () => {
    const entry = (placements: object[]) =>
      PromoEntry.schema.safeParse({ ...fixturePromoEntries[0], placements });
    expect(entry([{ slot: "block" }]).success).toBe(true);
    expect(entry([{ slot: "session", weight: 100, targetIds: [ID] }]).success).toBe(true);
    expect(entry([]).success).toBe(true);
    expect(entry([{ slot: "block" }, { slot: "block", weight: 2 }]).success).toBe(false);
    expect(entry([{ slot: "block", weight: 0 }]).success).toBe(false);
    expect(entry([{ slot: "block", weight: 101 }]).success).toBe(false);
    expect(entry([{ slot: "block", weight: 1.5 }]).success).toBe(false);
    expect(entry([{ slot: "lineup", targetIds: [ID] }]).success).toBe(false);
    for (const slot of ["search", "favorites", "more"]) {
      expect(entry([{ slot, weight: 5 }]).success, slot).toBe(true);
      expect(entry([{ slot, targetIds: [ID] }]).success, slot).toBe(false);
    }
    expect(entry([{ slot: "place", targetIds: [ID, ID] }]).success).toBe(false);
    expect(entry([{ slot: "banner" }]).success).toBe(false);
    const dates = (startsAt: string, endsAt: string) =>
      PromoEntry.schema.safeParse({ ...fixturePromoEntries[0], startsAt, endsAt }).success;
    expect(dates("2027-07-01T10:00:00Z", "2027-07-02T10:00:00Z")).toBe(true);
    expect(dates("2027-07-02T10:00:00Z", "2027-07-01T10:00:00Z")).toBe(false);
  });

  it("are a feed of the edition, bundled, and its item names its link a LinkTarget", () => {
    expect(feeds.promos.upsert.safeParse).toBeDefined();
    expect(BUNDLED_FEEDS).toContain("promos");
    expect(typeName(promoItemSchema)).toBe("PromoItem");
    expect(typeName(unwrapSchema(flattenSchema(Promo.schema.shape.link)).inner)).toBe("LinkTarget");
    const item = {
      id: PROMO,
      image: { id: ID, url: "https://cdn.example/m", width: 1200, height: 360, alt: "A pint" },
      link: { kind: "url", url: "https://brasserie.example" },
      placements: [{ slot: "lineup", weight: 2 }],
      endsAt: "2027-07-04T22:00:00Z",
      updatedAt: "2027-06-01T10:00:00Z",
    };
    expect(feeds.promos.upsert.parse(item)).toEqual(item);
  });

  it("have a block on both surfaces", () => {
    const block = blockRegistry.get("promo@1")!;
    expect(block.surfaces).toEqual(["web", "app"]);
    const blocks = blockRegistry.pageBlocksSchema("app");
    expect(blocks.safeParse([{ id: "b", type: "promo@1", props: {} }]).success).toBe(true);
    expect(
      blocks.safeParse([{ id: "b", type: "promo@1", props: { promoIds: [PROMO] } }]).success,
    ).toBe(true);
    expect(
      blocks.safeParse([{ id: "b", type: "promo@1", props: { promoIds: [PROMO, PROMO] } }]).success,
    ).toBe(false);
  });

  it("are counted under promo and promo_slot, a slot's ref id being the promo's id and the slot", () => {
    expect(promoSlotRefId(PROMO.toUpperCase(), "lineup")).toBe(`${PROMO}:lineup`);
    expect(statRefIdFits("promo_slot", `${PROMO}:lineup`)).toBe(true);
    for (const slot of ["search", "favorites", "more"])
      expect(statRefIdFits("promo_slot", `${PROMO}:${slot}`), slot).toBe(true);
    expect(statRefIdFits("promo_slot", `${PROMO}:banner`)).toBe(false);
    expect(statRefIdFits("promo_slot", `${PROMO.toUpperCase()}:lineup`)).toBe(false);
    expect(statRefIdFits("promo_slot", PROMO)).toBe(false);
    expect(statRefIdFits("promo", `${PROMO}:lineup`)).toBe(false);
    expect(statRefIdFits("promo", PROMO)).toBe(true);
    const body = (k: string, id: string, m = "impression") =>
      statsBodySchema.safeParse({
        v: 1,
        hours: [{ hour: "2027-07-02T18", counts: [{ m, k, id, n: 3 }] }],
      }).success;
    expect(body("promo", PROMO)).toBe(true);
    expect(body("promo_slot", `${PROMO}:session`)).toBe(true);
    expect(body("promo_slot", `${PROMO}:session`, "click")).toBe(true);
    expect(body("promo_slot", "anything:at-all")).toBe(false);
    expect(body("promo_slot", PROMO)).toBe(false);
    expect(body("partner", `${PROMO}:session`)).toBe(false);
    expect(body("promo", PROMO, "view")).toBe(false);
  });
});
