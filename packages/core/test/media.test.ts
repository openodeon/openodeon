import { describe, expect, it } from "vitest";
import {
  mediaColumns,
  createKeyring,
  mediaUrlKeys,
  mediaUrls,
  parseVariant,
} from "../src/index.ts";

describe("variant grammar", () => {
  it("refuses heights, qualities and formats outside the ladder", () => {
    for (const bad of [
      "w0.webp",
      "w640-h361.webp",
      "w0640.webp",
      "w640-q81.webp",
      "w640-q100.webp",
      "w640.gif",
      "w640.jpg",
      "w640-cover.webp", // cover needs a height
      "w640-h360-cover", // the format is always written
      "h360",
      "",
      "w640/",
      "w640.webp.webp",
    ]) {
      expect(parseVariant(bad), bad).toBeNull();
    }
  });
});

describe("media URLs", () => {
  const keys = (current: string, previous: string[] = []) =>
    mediaUrlKeys(createKeyring(current, previous));
  const urls = mediaUrls("https://api.example.test/", keys("s".repeat(40)));
  const m = {
    orgId: "Org123",
    id: "0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b11",
    fileId: "d2d0a6c4-4b0e-4b0f-8f53-1a4f6c2b1e22",
  };

  it("signs the organization, the item and its file", () => {
    const url = urls.url(m);
    expect(url).toMatch(
      /^https:\/\/api\.example\.test\/v1\/media-files\/Org123\/0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b11\/[A-Za-z0-9_-]{26}$/,
    );
    const sig = url.split("/").at(-1)!;
    expect(urls.verify(m, sig)).toBe(true);
    // Another file (the item changed), organization or item: another signature.
    expect(urls.verify({ ...m, fileId: crypto.randomUUID() }, sig)).toBe(false);
    expect(urls.verify({ ...m, orgId: "Org124" }, sig)).toBe(false);
    expect(urls.verify({ ...m, id: crypto.randomUUID() }, sig)).toBe(false);
    expect(urls.verify(m, sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(urls.verify(m, "")).toBe(false);
  });

  it("signs with the current key and verifies with any key of the ring", () => {
    const old = urls.url(m).split("/").at(-1)!;
    const rotated = mediaUrls("https://api.example.test", keys("t".repeat(40), ["s".repeat(40)]));
    const fresh = rotated.url(m).split("/").at(-1)!;
    expect(fresh).not.toBe(old);
    // The key id leads the signature.
    expect(fresh.slice(0, 4)).toBe(keys("t".repeat(40))[0]!.id);
    expect(rotated.verify(m, old)).toBe(true);
    expect(rotated.verify(m, fresh)).toBe(true);
    // Once the old key leaves the ring, its URLs stop verifying.
    expect(mediaUrls("https://api.example.test", keys("t".repeat(40))).verify(m, old)).toBe(false);
  });
});

describe("media references", () => {
  it("covers every column the media_deleted trigger clears", () => {
    const cols = mediaColumns()
      .map((c) => `${c.table}.${c.column}`)
      .sort();
    expect(cols).toEqual(
      [
        "articles.cover_id",
        "articles.seo_image_id",
        "map_features.icon_id",
        "pages.seo_image_id",
        "participants.image_id",
        "partners.logo_id",
        "places.floor_plan_id",
        "places.image_id",
        "promos.image_id",
        "activities.image_id",
        "tags.icon_id",
      ].sort(),
    );
  });
});
