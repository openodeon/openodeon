import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inspect } from "../../src/media/inspect.ts";
import { sniff } from "../../src/media/sniff.ts";
import * as img from "./images.ts";

const text = (s: string) => new TextEncoder().encode(s);

describe("sniffing", () => {
  it("recognizes every library type from its bytes", async () => {
    expect(sniff(await img.jpeg())).toBe("image/jpeg");
    expect(sniff(await img.png())).toBe("image/png");
    expect(sniff(await img.webp())).toBe("image/webp");
    expect(sniff(await img.avif())).toBe("image/avif");
    expect(sniff(await img.gif())).toBe("image/gif");
    expect(sniff(img.svg())).toBe("image/svg+xml");
    expect(sniff(img.pdf())).toBe("application/pdf");
    expect(sniff(img.mp4())).toBe("video/mp4");
    expect(sniff(img.isoFile("mp42"))).toBe("video/mp4");
    expect(sniff(img.ebml("webm"))).toBe("video/webm");
  });

  it("takes a video as it is, and refuses the containers a browser does not play", async () => {
    expect(await inspect(img.mp4())).toEqual({ bytes: img.mp4(), contentType: "video/mp4" });
    // QuickTime, HEIC and Matroska: a `.mov`, an iPhone photo and an `.mkv`.
    expect(sniff(img.isoFile("qt  "))).toBeNull();
    expect(sniff(img.isoFile("heic"))).toBeNull();
    expect(sniff(img.ebml("matroska"))).toBeNull();
    await expect(inspect(img.isoFile("qt  "))).rejects.toMatchObject({ code: "unsupported_type" });
  });

  it("finds the svg root after a BOM, declaration, comments and a doctype", () => {
    expect(sniff(text('﻿  <?xml version="1.0"?><!-- a --><!-- b -->\n<svg>'))).toBe("image/svg+xml");
    expect(
      sniff(
        text(
          '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg/>',
        ),
      ),
    ).toBe("image/svg+xml");
  });

  it("refuses everything else, whatever it claims to be", () => {
    for (const bad of [
      "<html><body><svg></svg></body></html>",
      "<svgx>",
      "GIF8",
      "RIFF....WAVE",
      "hello",
      "",
      "<?xml version='1.0'?><foo/>",
    ]) {
      expect(sniff(text(bad)), bad).toBeNull();
    }
    expect(sniff(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });
});

describe("inspecting", () => {
  it("measures images, after EXIF orientation", async () => {
    expect(await inspect(await img.png(800, 600))).toMatchObject({
      contentType: "image/png",
      width: 800,
      height: 600,
    });
    expect(await inspect(await img.rotatedJpeg())).toMatchObject({
      contentType: "image/jpeg",
      width: 200,
      height: 400,
    });
    expect(await inspect(img.svg(200, 100))).toMatchObject({ width: 200, height: 100 });
    expect(await inspect(await img.avif(64, 48))).toMatchObject({
      contentType: "image/avif",
      width: 64,
      height: 48,
    });
    expect(await inspect(img.pdf())).toEqual({ bytes: img.pdf(), contentType: "application/pdf" });
  });

  it("refuses a file that only starts like an image", async () => {
    const fake = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    await expect(inspect(fake)).rejects.toMatchObject({ code: "unreadable_image", status: 422 });
    await expect(inspect(text("<html></html>"))).rejects.toMatchObject({
      code: "unsupported_type",
    });
    await expect(inspect(new Uint8Array())).rejects.toMatchObject({ code: "empty_file" });
  });

  it("refuses SVG with entities or an internal DTD subset", async () => {
    const bomb = text(
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg">&b;</svg>',
    );
    await expect(inspect(bomb)).rejects.toMatchObject({ code: "unsupported_type" });
  });

  it("refuses images over 100 megapixels", async () => {
    // 20000 x 20000, without drawing a pixel.
    await expect(inspect(img.svg(20000, 20000))).rejects.toMatchObject({
      code: "image_too_large",
    });
  });

  it("takes a TrueType or OpenType font by its table directory, and no file that only starts like one", async () => {
    const ttf = new Uint8Array(readFileSync(new URL("../../../fonts/inter.ttf", import.meta.url)));
    expect(sniff(ttf)).toBe("font/ttf");
    expect(await inspect(ttf)).toEqual({ bytes: ttf, contentType: "font/ttf" });
    // The same tables behind the tag of CFF outlines.
    const otf = ttf.slice();
    otf.set(text("OTTO"));
    expect(sniff(otf)).toBe("font/otf");
    // The version tag alone, a directory cut short, a table that ends past the file.
    expect(sniff(new Uint8Array([0, 1, 0, 0, 0, 9, 1, 2, 3, 4, 5, 6]))).toBeNull();
    expect(sniff(ttf.subarray(0, 40))).toBeNull();
    expect(sniff(ttf.subarray(0, ttf.length - 4096))).toBeNull();
    // The web's compressed form is not held: Android reads no woff2.
    expect(sniff(text("wOF2....................................."))).toBeNull();
    await expect(inspect(padded(ttf, 5 * 1024 * 1024 + 1))).rejects.toMatchObject({
      code: "font_too_large",
      status: 422,
    });
  });
});

/** A font with a last table of zeros appended, so its directory still holds at `size` bytes. */
function padded(font: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  out.set(font);
  return out;
}
