// The More screen's promo: the admin's phone draws the More list around the frame, and
// `appMorePromo` draws its slot as the apps do, one promo or none, without targets.
import { describe, expect, it } from "vitest";
import { appMorePromo } from "../../src/app/index.ts";
import { dataWithPromos, NOW, promoDrawer, promoItem } from "../harness.ts";

const urls = { media: "/v1/media-files", assets: "/assets/" };

describe("the More screen's promo", () => {
  it("is one candidate of the more slot, its image at the list's width", () => {
    const more = promoItem(1, [{ slot: "more", weight: 1 }]);
    const data = dataWithPromos([more, promoItem(2, [{ slot: "block", weight: 1 }])]);
    const got = appMorePromo({ data, now: NOW, urls, promos: promoDrawer() });
    expect(got).toMatchObject({ promoId: more.id, width: 1200, height: 360, alt: "Promo 1" });
    expect(got?.image?.src).toMatch(/^\/v1\/media-files\/[^"]+\/sig1\/w720\.webp$/);
  });

  it("is none without a candidate or a drawer", () => {
    const placed = dataWithPromos([promoItem(1, [{ slot: "more", weight: 1 }])]);
    const drawer = promoDrawer();
    expect(
      appMorePromo({
        data: dataWithPromos([promoItem(1, [{ slot: "search", weight: 1 }])]),
        now: NOW,
        urls,
        promos: drawer,
      }),
    ).toBeNull();
    expect(appMorePromo({ data: placed, now: NOW, urls })).toBeNull();
  });
});
