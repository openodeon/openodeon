// What ships: `site.js` without the editor's code, both bundles within the page's script policy.
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

async function bundle(entry: string) {
  const result = await build({
    entryPoints: [new URL(entry, import.meta.url).pathname],
    bundle: true,
    minify: true,
    platform: "browser",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  return { code: result.outputFiles[0]!.text, inputs: Object.keys(result.metafile.inputs) };
}

describe("client bundles", () => {
  it("neither evaluates text as code (script-src 'self'), nor reaches for Node", async () => {
    for (const entry of ["../index.ts", "../preview-entry.ts"]) {
      const { code, inputs } = await bundle(entry);
      expect(code).not.toMatch(/\beval\(|new Function\b|\bimportScripts\b|document\.write\b/);
      expect(inputs.filter((i) => i.startsWith("node:"))).toEqual([]);
    }
  });
});
