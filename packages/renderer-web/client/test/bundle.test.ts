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
  it("site.js carries neither idiomorph nor the bridge, nothing of the renderer, and of the schema the pure rules alone", async () => {
    const { code, inputs } = await bundle("../index.ts");
    expect(
      inputs.filter((i) => /idiomorph|bridge|morph|preview|^src\/|renderer-web\/src\//.test(i)),
    ).toEqual([]);
    // The schema's filter and form rules import nothing: the browser applies them as the server does.
    expect(
      inputs.filter((i) => /schema\/|zod/.test(i)).map((i) => i.replace(/^.*schema\//, "")),
    ).toEqual(["src/filters.ts", "src/form-rules.ts"]);
    expect(code).not.toContain("odeon:render");
    expect(code).toContain("odeon:enhance");
  });

  it("preview.js is the runtime and the bridge", async () => {
    const { code, inputs } = await bundle("../preview-entry.ts");
    expect(inputs.some((i) => i.includes("idiomorph"))).toBe(true);
    expect(inputs.some((i) => i.endsWith("client/enhance.ts"))).toBe(true);
    for (const type of ["odeon:ready", "odeon:render", "odeon:rendered", "odeon:render-error"])
      expect(code).toContain(type);
  });

  it("neither evaluates text as code (script-src 'self'), nor reaches for Node", async () => {
    for (const entry of ["../index.ts", "../preview-entry.ts"]) {
      const { code, inputs } = await bundle(entry);
      expect(code).not.toMatch(/\beval\(|new Function\b|\bimportScripts\b|document\.write\b/);
      expect(inputs.filter((i) => i.startsWith("node:"))).toEqual([]);
    }
  });
});
