import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { App, blockRegistry, Site } from "@openodeon/schema";
import {
  blockMediaPaths,
  formatVariant,
  kindPaths,
  markdownColumns,
  mediaColumns,
  mediaRefTargets,
  createKeyring,
  mediaUrlKeys,
  mediaUrls,
  nestedMediaColumns,
  parseVariant,
  SITE_VARIANTS,
  resourceOperations,
  variantSize,
  VARIANT_SIZES,
  MEDIA_VARIANTS_PREFIX,
  mediaVariantsPrefix,
  variantStorageKey,
} from "../src/index.ts";

describe("variant grammar", () => {
  it("parses canonical variants", () => {
    expect(parseVariant("w640.webp")).toEqual({
      width: 640,
      fit: "contain",
      quality: 80,
      format: "webp",
    });
    expect(parseVariant("w640"), "the format is always written").toBeNull();
    expect(parseVariant("w640-h360-cover-q50.webp")).toEqual({
      width: 640,
      height: 360,
      fit: "cover",
      quality: 50,
      format: "webp",
    });
    expect(parseVariant("w64-h3840.avif")).toMatchObject({ width: 64, height: 3840 });
  });

  it("rounds a width off the ladder up to the next ladder width, or the largest", () => {
    expect(parseVariant("w641.png")).toEqual({
      width: 720,
      fit: "contain",
      quality: 80,
      format: "png",
    });
    expect(parseVariant("w600.png")).toMatchObject({ width: 640 });
    expect(parseVariant("w1.png")).toMatchObject({ width: 64 });
    expect(parseVariant("w5000.png")).toMatchObject({ width: 3840 });
    expect(parseVariant("w99999999999.png")).toMatchObject({ width: 3840 });
    expect(parseVariant("w300-h360-cover-q50.webp")).toEqual({
      width: 320,
      height: 360,
      fit: "cover",
      quality: 50,
      format: "webp",
    });
    expect(parseVariant("w32-h32-cover.png"), "a site variant keeps its size").toMatchObject({
      width: 32,
    });
    expect(parseVariant("w32-h32-cover.jpeg"), "a height off the ladder").toBeNull();
  });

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

  it("accepts the website's social image and icons, and nothing else off the ladder", () => {
    expect(parseVariant("w1200-h630-cover.jpeg")).toEqual({
      width: 1200,
      height: 630,
      fit: "cover",
      quality: 80,
      format: "jpeg",
    });
    for (const size of [32, 180, 192, 512]) {
      const spec = `w${size}-h${size}-cover.png`;
      expect(parseVariant(spec), spec).toEqual({
        width: size,
        height: size,
        fit: "cover",
        quality: 80,
        format: "png",
      });
    }
    for (const spec of SITE_VARIANTS) expect(formatVariant(parseVariant(spec)!)).toBe(spec);
    // 630, 32 and 180 exist in those variants only: as a width elsewhere they round up to the
    // ladder, and no other box, fit, quality or format has them as a height.
    expect(parseVariant("w630.webp")).toMatchObject({ width: 640 });
    expect(parseVariant("w32.webp")).toMatchObject({ width: 64 });
    expect(parseVariant("w180-h192-cover.png")).toMatchObject({ width: 192, height: 192 });
    expect(parseVariant("w630-h1200-cover.jpeg")).toMatchObject({ width: 640, height: 1200 });
    for (const bad of [
      "w1200-h630",
      "w1200-h630-cover",
      "w1200-h630-cover.png",
      "w1200-h630-cover.webp",
      "w1200-h630-cover-q95.jpeg",
      "w640-h630-cover.jpeg",
      "w32-h32.png",
      "w32-h32-cover",
      "w32-h32-cover.jpeg",
      "w32-h32-cover-q50.png",
      "w64-h32-cover.png",
      "w180-h180-cover.webp",
      "w032-h32-cover.png",
    ]) {
      expect(parseVariant(bad), bad).toBeNull();
    }
    expect(variantSize(2000, 1000, parseVariant("w1200-h630-cover.jpeg")!)).toEqual({
      width: 1200,
      height: 630,
    });
    // Never enlarged: a small icon source gives its largest centred square.
    expect(variantSize(100, 60, parseVariant("w180-h180-cover.png")!)).toEqual({
      width: 60,
      height: 60,
    });
  });

  it("accepts each variant under one spelling only", () => {
    expect(parseVariant("w0640.webp")).toBeNull();
    expect(parseVariant("w640-q80.webp")).toBeNull(); // the default quality is never written
    expect(parseVariant("w640-q50-h360.webp")).toBeNull(); // order is fixed
    expect(parseVariant("W640.webp")).toBeNull();
    expect(parseVariant("w640")).toBeNull(); // the format is always written
    for (const w of VARIANT_SIZES) {
      const spec = `w${w}-h${w}-cover-q95.png`;
      expect(formatVariant(parseVariant(spec)!)).toBe(spec);
    }
  });

  it("is the ladder CONTRACT.md documents", () => {
    const contract = readFileSync(
      join(import.meta.dirname, "..", "..", "..", "CONTRACT.md"),
      "utf8",
    );
    expect(contract).toContain(`ladder sizes (\`VARIANT_SIZES\`): ${VARIANT_SIZES.join(", ")}.`);
  });

  it("never enlarges", () => {
    // Fit inside the box, keeping proportions.
    expect(variantSize(4000, 3000, { width: 640, fit: "contain" })).toEqual({
      width: 640,
      height: 480,
    });
    expect(variantSize(4000, 3000, { width: 640, height: 256, fit: "contain" })).toEqual({
      width: 341,
      height: 256,
    });
    expect(variantSize(800, 600, { width: 3840, fit: "contain" })).toEqual({
      width: 800,
      height: 600,
    });
    // Cover: exactly the box, or the largest centred crop of its proportions.
    expect(variantSize(4000, 3000, { width: 640, height: 640, fit: "cover" })).toEqual({
      width: 640,
      height: 640,
    });
    expect(variantSize(800, 600, { width: 1024, height: 512, fit: "cover" })).toEqual({
      width: 800,
      height: 400,
    });
  });
});

describe("stored variants", () => {
  it("are kept under media-variants and the path of their URL", () => {
    const m = { orgId: "Org123", id: "0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b11" };
    expect(mediaVariantsPrefix("Org123")).toBe("media-variants/v1/media-files/Org123/");
    expect(variantStorageKey(m, "s1gn4tur3", "w640.webp")).toBe(
      "media-variants/v1/media-files/Org123/0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b11/s1gn4tur3/w640.webp",
    );
    // The key is the path of the variant's URL below the prefix.
    const urls = mediaUrls("https://api.example.test", mediaUrlKeys(createKeyring("s".repeat(40))));
    const address = { ...m, fileId: "d2d0a6c4-4b0e-4b0f-8f53-1a4f6c2b1e22" };
    const path = `${urls.path(address)}/w640.webp`;
    expect(variantStorageKey(m, path.split("/").at(-2)!, "w640.webp")).toBe(
      `${MEDIA_VARIANTS_PREFIX}${path}`,
    );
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

  it("depends on the secrets key", () => {
    const other = mediaUrls("https://api.example.test", keys("t".repeat(40)));
    expect(other.url(m)).not.toBe(urls.url(m));
    expect(urls.url(m)).toBe(mediaUrls("https://api.example.test", keys("s".repeat(40))).url(m));
    expect(other.verify(m, urls.url(m).split("/").at(-1)!)).toBe(false);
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

  it("finds media fields inside json columns: a map's overlays", () => {
    expect(nestedMediaColumns().map((c) => [`${c.table}.${c.column}`, c.paths])).toEqual([
      ["maps.overlays", ['$[*]."imageId"']],
    ]);
  });

  it("finds the markdown fields", () => {
    const cols = markdownColumns().map((c) => `${c.table}.${c.column}`);
    expect(cols).toEqual(
      expect.arrayContaining(["participants.bio", "articles.body", "faqs.answer"]),
    );
    expect(markdownColumns().every((c) => c.translatable)).toBe(true);
    // A private resource's markdown is never scanned for media.
    expect(cols.some((c) => c.startsWith("form_"))).toBe(false);
  });

  it("lists the paths of x-odeon-ref media values at any depth", () => {
    const schema = {
      type: "object",
      properties: {
        logo: { type: "string", "x-odeon-ref": "media" },
        place: { type: "string", "x-odeon-ref": "place" },
        gallery: { type: "array", items: { type: "string", "x-odeon-ref": "media" } },
        booth: {
          type: "object",
          properties: { 'pl"an': { type: "string", "x-odeon-ref": "media" } },
        },
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: { photo: { type: "string", "x-odeon-ref": "media" } },
          },
        },
      },
    };
    expect(mediaRefTargets(schema).map((t) => t.path)).toEqual([
      '$."logo"',
      '$."gallery"[*]',
      '$."booth"."pl\\"an"',
      '$."rows"[*]."photo"',
    ]);
    expect(mediaRefTargets(null)).toEqual([]);
    const titled = {
      type: "object",
      properties: {
        logo: { type: "string", title: "Logo", "x-odeon-ref": "media" },
        gallery: {
          type: "array",
          title: "Gallery",
          items: { type: "string", "x-odeon-ref": "media" },
        },
      },
    };
    expect(mediaRefTargets(titled)).toEqual([
      { path: '$."logo"', title: "Logo" },
      { path: '$."gallery"[*]', title: "Gallery" },
    ]);
  });
});

describe("media in the website's documents", () => {
  it("finds the media and markdown paths of the site document from its schema", () => {
    // The theme's own font files among them: a font in use is not unused media.
    expect(kindPaths(Site.schema, "media")).toEqual([
      '."logoId"',
      '."iconId"',
      '."seoImageId"',
      '."theme"."fonts"."displayFileId"',
      '."theme"."fonts"."bodyFileId"',
    ]);
    expect(kindPaths(App.schema, "media")).toEqual(
      expect.arrayContaining(['."theme"."fonts"."displayFileId"', '."theme"."fonts"."bodyFileId"']),
    );
    expect(kindPaths(Site.schema, "markdown")).toEqual(['."footer"."text"']);
  });

  it("finds every media prop of the block catalog, children included", () => {
    const paths = blockMediaPaths("$");
    expect(paths).toContain('$[*] ? (@.type == "hero@1").props."imageId"');
    expect(paths).toContain('$[*].children[*] ? (@.type == "image@1").props."items"[*]."imageId"');
    // Every block with a media prop is covered: a new one needs no change here.
    const withMedia = blockRegistry.all().filter((d) => kindPaths(d.props, "media").length);
    expect(withMedia.map((d) => d.type).sort()).toEqual(
      [...new Set(paths.map((p) => /"([a-zA-Z]+@\d+)"/.exec(p)![1]))].sort(),
    );
    expect(withMedia.length).toBeGreaterThanOrEqual(3);
  });
});

describe("media updates", () => {
  it("change alt text and credit, never the file", () => {
    const media = resourceOperations().find((r) => r.name === "media")!;
    const update = media.operations
      .find((o) => o.name === "update")!
      .input.parse({
        id: "0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b11",
        changes: { alt: { en: "x" }, fileId: "d2d0a6c4-4b0e-4b0f-8f53-1a4f6c2b1e22" },
      }) as { changes: Record<string, unknown> };
    expect(update.changes).toEqual({ alt: { en: "x" } });
  });
});
