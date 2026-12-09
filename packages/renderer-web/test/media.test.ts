/** Responsive images ask only for widths on the shared ladder (`VARIANT_SIZES`). */
import { VARIANT_SIZES, type MediaItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { iconUrl, mediaImage, mediaUrl } from "../src/media.ts";

const media = {
  id: "m",
  url: "https://api.test/v1/media-files/org/m/sig",
  contentType: "image/jpeg",
  width: 4000,
  height: 3000,
} as MediaItem;
const ctx = {
  data: { get: (_: string, id: string) => (id === "m" ? media : undefined) },
  urls: { media: "/_/media" },
} as unknown as Parameters<typeof mediaImage>[0];

describe("mediaImage", () => {
  it("rounds each width up to the ladder, once each", () => {
    const image = mediaImage(ctx, "m", { widths: [300, 320, 500, 5000], width: 300 })!;
    const widths = image.srcset!.split(", ").map((s) => Number(s.split(" ")[1]!.slice(0, -1)));
    expect(widths).toEqual([320, 512, 3840]);
    for (const w of widths) expect(VARIANT_SIZES).toContain(w);
    expect(image.src).toBe("/_/media/org/m/sig/w320.webp");
    // The same variants as AVIF, for the `<source>` before the `<img>`.
    expect(image.avif).toBe(image.srcset!.replaceAll(".webp", ".avif"));
    expect(image.srcset).toContain("/_/media/org/m/sig/w512.webp 512w");
  });

  it("reads resized images from the media host a page is given, and the rest from its own", () => {
    const cdn = {
      ...ctx,
      urls: { media: "/_/media", images: "https://media.example/v1/media-files" },
    } as typeof ctx;
    const image = mediaImage(cdn, "m", { widths: [320, 640], width: 320 })!;
    expect(image.src).toBe("https://media.example/v1/media-files/org/m/sig/w320.webp");
    for (const set of [image.srcset!, image.avif!]) {
      for (const candidate of set.split(", ")) {
        expect(candidate).toMatch(
          /^https:\/\/media\.example\/v1\/media-files\/org\/m\/sig\/w\d+\./,
        );
      }
    }
    // The original, a social image and an icon stay on the page's own host.
    expect(mediaUrl(cdn, media)).toBe("/_/media/org/m/sig");
    expect(iconUrl(cdn, "m", 32)).toBe("/_/media/org/m/sig/w32-h32-cover.png");
  });

  it("leaves out a crop whose height is off the ladder", () => {
    const image = mediaImage(ctx, "m", { widths: [640, 1152], ratio: 3 })!;
    expect(image.srcset).toBeUndefined();
    expect(image.src).toBe("/_/media/org/m/sig/w1152-h384-cover.webp");
    expect(image.avif).toBe("/_/media/org/m/sig/w1152-h384-cover.avif");
  });
});
