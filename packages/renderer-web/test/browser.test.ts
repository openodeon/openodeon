// The renderer runs in the browser too: the admin renders the preview with it. Bundle
// the entries for the browser and fail on anything only Node has.
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

async function bundle(entry: string) {
  const result = await build({
    entryPoints: [new URL(entry, import.meta.url).pathname],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
    jsx: "automatic",
    jsxImportSource: "hono/jsx",
  });
  return { code: result.outputFiles[0]!.text, inputs: Object.keys(result.metafile.inputs) };
}

describe("browser bundle", () => {
  for (const entry of ["../src/index.ts", "../src/app/index.ts"]) {
    it(`${entry} bundles for the browser with no Node module`, async () => {
      // A `node:` import, or a Node built-in by its bare name, fails the build for this platform.
      const { code, inputs } = await bundle(entry);
      expect(inputs.filter((i) => i.startsWith("node:"))).toEqual([]);
      expect(code).not.toMatch(/\bfrom\s*["']node:/);
      expect(code).not.toMatch(/\brequire\(["']node:/);
      // Globals only Node has.
      expect(code).not.toMatch(/\bBuffer\.(from|alloc|concat)\b/);
      expect(code).not.toMatch(/\bprocess\.(env|cwd|argv|versions)\b/);
      expect(code).not.toMatch(/\b__dirname\b|\bimport\.meta\.dirname\b/);
    });
  }
});
