/**
 * Responsive images: the same few widths of the whole image wherever it shows, cropped in CSS,
 * with the image's colour behind it.
 */
import { SITE_VARIANT_WIDTHS, VARIANT_SIZES, type MediaItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { iconUrl, imageStyle, mediaImage, mediaUrl, thumbhashColor } from "../src/media.ts";

const media = {
  id: "m",
  url: "https://api.test/v1/media-files/org/m/sig",
  contentType: "image/jpeg",
  width: 4000,
  height: 3000,
  // A gradient of every colour, whose average is a grey.
  thumbhash: "HggKLJpwdndwd3d3d3aQgAn4hw==",
} as MediaItem;
const small = { ...media, id: "s", width: 1000, height: 500, thumbhash: undefined } as MediaItem;
const cutout = {
  ...media,
  id: "c",
  thumbhash: "mqeFFQ5JQ3VAh3dnd3NQOvV7f3WIeIiIeA==",
} as MediaItem;
const logo = { ...small, id: "l", width: 600, height: 300 } as MediaItem;
const items: Record<string, MediaItem> = { m: media, s: small, c: cutout, l: logo };
const ctx = {
  data: { get: (_: string, id: string) => items[id] },
  urls: { media: "/_/media" },
} as unknown as Parameters<typeof mediaImage>[0];

const candidates = (set: string) =>
  set.split(", ").map((c) => {
    const [url, w] = c.split(" ");
    return [url!.split("/").at(-1)!, Number(w!.slice(0, -1))] as const;
  });

describe("mediaImage", () => {
  it("offers the same widths of the whole image, whatever is asked of it", () => {
    for (const w of SITE_VARIANT_WIDTHS) expect(VARIANT_SIZES).toContain(w);
    const plain = mediaImage(ctx, "m", { width: 300 })!;
    expect(candidates(plain.srcset!)).toEqual(SITE_VARIANT_WIDTHS.map((w) => [`w${w}.webp`, w]));
    expect(plain.src).toBe("/_/media/org/m/sig/w640.webp");
    expect(plain).toMatchObject({ width: 640, height: 480 });
    // The same variants as AVIF, for the `<source>` before the `<img>`.
    expect(plain.avif).toBe(plain.srcset!.replaceAll(".webp", ".avif"));
    // A row's thumbnail, a card and a page's header name the same files.
    const urls = (set: string) => candidates(set).map(([name]) => name);
    for (const options of [{ ratio: 1, width: 96, sizes: "3rem" }, { ratio: 16 / 9 }, {}]) {
      expect(urls(mediaImage(ctx, "m", options)!.srcset!)).toEqual(urls(plain.srcset!));
    }
    // Up to the first width that holds the whole image, which is the image at its own size: a
    // wider one would be the same pixels again, and a narrower one alone would blur it.
    const narrow = mediaImage(ctx, "s")!;
    expect(candidates(narrow.srcset!)).toEqual([
      ["w288.webp", 288],
      ["w640.webp", 640],
      ["w960.webp", 960],
      ["w1280.webp", 1000],
    ]);
    expect(narrow).toMatchObject({ src: "/_/media/org/m/sig/w960.webp", width: 960, height: 480 });
    const logo = mediaImage(ctx, "l", { width: 448 })!;
    expect(candidates(logo.srcset!)).toEqual([
      ["w288.webp", 288],
      ["w640.webp", 600],
    ]);
    expect(logo).toMatchObject({ src: "/_/media/org/m/sig/w640.webp", width: 600, height: 300 });
  });

  it("crops in CSS, and says how wide a box each file fills", () => {
    // A box as tall as it is wide shows three quarters of a 4:3 image's width.
    const square = mediaImage(ctx, "m", { ratio: 1, width: 96, sizes: "6rem" })!;
    expect(candidates(square.srcset!).map(([, w]) => w)).toEqual([216, 480, 720, 960, 1440, 1920]);
    expect(square).toMatchObject({
      src: "/_/media/org/m/sig/w288.webp",
      width: 216,
      height: 216,
      ratio: 1,
      sizes: "6rem",
    });
    // A box wider than the image is: the whole width shows, and the file's width is the box's.
    const wide = mediaImage(ctx, "m", { ratio: 16 / 9, width: 600 })!;
    expect(candidates(wide.srcset!).map(([, w]) => w)).toEqual([...SITE_VARIANT_WIDTHS]);
    expect(wide).toMatchObject({ src: "/_/media/org/m/sig/w640.webp", width: 640, height: 360 });
    expect(imageStyle(wide)).toBe("--crop:1.7778;background-color:#7d7977");
    expect(imageStyle(mediaImage(ctx, "s")!)).toBeUndefined();
  });

  it("reads the colour behind an image from its ThumbHash", () => {
    expect(mediaImage(ctx, "m")!.color).toBe("#7d7977");
    expect(mediaImage(ctx, "s")!.color).toBeUndefined();
    // Transparency would show the colour for good.
    expect(mediaImage(ctx, "c")!.color).toBeUndefined();
    expect(thumbhashColor("not base64!")).toBeNull();
    expect(thumbhashColor("AAA=")).toBeNull();
  });

  it("reads resized images from the media host a page is given, and the rest from its own", () => {
    const cdn = {
      ...ctx,
      urls: { media: "/_/media", images: "https://media.example/v1/media-files" },
    } as typeof ctx;
    const image = mediaImage(cdn, "m", { width: 320 })!;
    expect(image.src).toBe("https://media.example/v1/media-files/org/m/sig/w640.webp");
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
});
