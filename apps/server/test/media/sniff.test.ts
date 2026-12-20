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
  it("refuses SVG with entities or an internal DTD subset", async () => {
    const bomb = text(
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg">&b;</svg>',
    );
    await expect(inspect(bomb)).rejects.toMatchObject({ code: "unsupported_type" });
  });
});
