import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadClientAssets, type ClientManifest } from "@openodeon/renderer-web/client-assets";
import { describe, expect, it } from "vitest";
import { emptyGlyphRange, MAP_ASSETS_VERSION } from "@openodeon/map-style";
import { loadAssets } from "../src/assets.ts";

const MANIFEST: ClientManifest = {
  js: "site.abc123.js",
  preview: "preview.def456.js",
  trackers: "trackers.ccc333.js",
  insights: "insights.ddd333.js",
  css: "site.aaa111.css",
  fonts: { "inter.woff2": "fonts/inter.bbb222.woff2" },
  map: "map.ddd444.js",
  mapWorker: "map-worker.eee555.js",
  mapCss: "map.fff666.css",
  checkout: "checkout.hhh888.js",
  tickets: "tickets.ggg777.js",
};

function build(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "odeon-site-assets-"));
  mkdirSync(join(dir, "fonts"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

describe("loadAssets", () => {
  it("serves what the manifest names and the other built files, not the preview script", () => {
    const dir = build({
      "manifest.json": JSON.stringify(MANIFEST),
      "site.abc123.js": "export {};",
      "preview.def456.js": "export {};",
      "trackers.ccc333.js": "export {};",
      "insights.ddd333.js": "export {};",
      "checkout.hhh888.js": "export {};",
      "tickets.ggg777.js": "export {};",
      "map.ddd444.js": "export {};",
      "map-worker.eee555.js": "export {};",
      "map.fff666.css": ".maplibregl-map{}",
      "site.aaa111.css": "body{}",
      "fonts/inter.bbb222.woff2": "built-font",
      "fonts/inter.OFL.txt": "licence",
    });
    const assets = loadAssets({ dir, manifest: MANIFEST });
    expect(assets.render).toEqual({
      js: "site.abc123.js",
      trackers: "trackers.ccc333.js",
      insights: "insights.ddd333.js",
      checkout: "checkout.hhh888.js",
      tickets: "tickets.ggg777.js",
      css: "site.aaa111.css",
      fonts: { "inter.woff2": "fonts/inter.bbb222.woff2" },
      map: "map.ddd444.js",
    });
    expect(assets.get("site.abc123.js")?.contentType).toBe("text/javascript; charset=utf-8");
    expect(assets.get("site.aaa111.css")?.contentType).toBe("text/css; charset=utf-8");
    expect(assets.get("fonts/inter.bbb222.woff2")).toEqual({
      body: Buffer.from("built-font"),
      contentType: "font/woff2",
    });
    expect(assets.get("preview.def456.js")).toBeUndefined();
    expect(assets.get("manifest.json")).toBeUndefined();
    expect(assets.get("fonts/inter.OFL.txt")).toBeUndefined();
    expect(assets.get("../fonts/inter.woff2")).toBeUndefined();
  });

  it("refuses a build whose manifest names a missing file", () => {
    const dir = build({ "site.aaa111.css": "body{}" });
    expect(() => loadAssets({ dir, manifest: MANIFEST })).toThrow(/site\.abc123\.js/);
  });

  it("loads the renderer's own build", () => {
    const { manifest } = loadClientAssets();
    const assets = loadAssets();
    expect(assets.render.js).toBe(manifest.js);
    expect(assets.get(manifest.js)!.body.byteLength).toBeGreaterThan(1000);
    expect(assets.get(manifest.preview)).toBeUndefined();
    expect(Object.keys(assets.render.fonts!)).toContain("inter.woff2");
  });

  it("serves the map's module, worker, stylesheet, sprite and glyphs, and an empty glyph range for one it has no file for", () => {
    const { manifest } = loadClientAssets();
    const assets = loadAssets();
    expect(assets.render.map).toBe(manifest.map);
    expect(assets.get(manifest.mapWorker)?.contentType).toBe("text/javascript; charset=utf-8");
    expect(assets.get(manifest.mapCss)?.contentType).toBe("text/css; charset=utf-8");
    const v = MAP_ASSETS_VERSION;
    expect(assets.get(`map/${v}/sprite/sprite@2x.png`)?.contentType).toBe("image/png");
    expect(assets.get(`map/${v}/sprite/sprite.json`)?.contentType).toBe("application/json");
    const real = assets.get(`map/${v}/glyphs/Space Grotesk Medium/0-255.pbf`)!;
    expect(real.body.byteLength).toBeGreaterThan(1000);
    // The same file, escaped as a URL writes it.
    expect(assets.get(`map/${v}/glyphs/Space%20Grotesk%20Medium/0-255.pbf`)).toEqual(real);
    // Han characters: no file, an empty range of the same fontstack.
    const han = assets.get(`map/${v}/glyphs/Space Grotesk Medium/19968-20223.pbf`)!;
    expect(han.contentType).toBe("application/x-protobuf");
    expect(new Uint8Array(han.body)).toEqual(
      emptyGlyphRange("Space Grotesk Medium", "19968-20223"),
    );
    // Not a range, or another version: nothing.
    expect(assets.get(`map/${v}/glyphs/Space Grotesk Medium/1-2.pbf`)).toBeUndefined();
    expect(assets.get("map/0000000000/glyphs/Space Grotesk Medium/0-255.pbf")).toBeUndefined();
  });
});
