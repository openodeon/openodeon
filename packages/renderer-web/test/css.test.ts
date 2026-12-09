import { describe, expect, it } from "vitest";
import { BLOCK_RENDERERS, stylesheet } from "../src/index.ts";
import { appCss } from "../src/app/css.ts";
import { fontFaceCss, themeCss } from "../src/design/theme.ts";

/**
 * Declarations as `property: value`, comments removed. A declaration block is a `{…}` without
 * another inside, so rules nested in `@media` are read and the at-rule's own condition is not.
 */
function declarations(css: string): { property: string; value: string }[] {
  const blocks = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/\{[^{}]*\}/g) ?? [];
  return blocks
    .flatMap((b) => b.slice(1, -1).split(";"))
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const at = d.indexOf(":");
      return { property: d.slice(0, at).trim().toLowerCase(), value: d.slice(at + 1).trim() };
    });
}

const PHYSICAL_PROPERTY =
  /^(left|right|top|bottom|width|height|min-width|max-width|min-height|max-height|(margin|padding|border|inset|scroll-margin|scroll-padding)-(left|right|top|bottom)(-.*)?|border-(top|bottom)-(left|right)-radius|overflow-[xy])$/;
const PHYSICAL_VALUE = /\b(left|right)\b/;
/** Shorthands whose second value would be a physical side. */
const BOX_SHORTHANDS = new Set(["margin", "padding", "inset", "border-width", "border-radius"]);

const physical = (css: string) =>
  declarations(css).filter(
    (d) =>
      PHYSICAL_PROPERTY.test(d.property) ||
      PHYSICAL_VALUE.test(d.value) ||
      (BOX_SHORTHANDS.has(d.property) && d.value.split(/\s+/).length > 1),
  );

/**
 * Rules that draw a glyph with two borders and a rotation. Their borders are physical on
 * purpose: mirrored, a chevron points sideways and a check mark is no check mark.
 */
const GLYPHS: Record<string, string[]> = {
  "form@1": [".form-select::after", ".form-pill input:checked+label::before"],
};

/** `css` without the rules of `selectors`, each of which must be there. */
function withoutRules(css: string, selectors: readonly string[]): string {
  let out = css;
  for (const selector of selectors) {
    const start = out.indexOf(`\n${selector}{`);
    expect(start, selector).toBeGreaterThan(-1);
    out = out.slice(0, start) + out.slice(out.indexOf("}", start) + 1);
  }
  return out;
}

const THEME = {
  colors: { background: "#000000" },
  fonts: { display: "fraunces", body: "inter" },
  radius: "large",
  motion: "full",
} as const;

describe("renderer CSS", () => {
  it("has declarations to check", () => {
    expect(declarations(stylesheet()).length).toBeGreaterThan(200);
  });

  it("uses logical properties only: the design and the theme", () => {
    expect(physical(withoutRules(stylesheet(), Object.values(GLYPHS).flat()))).toEqual([]);
    const urls = { media: "/_/media", assets: "/_/assets/" };
    expect(physical(fontFaceCss(THEME, urls, {}) + themeCss(THEME))).toEqual([]);
  });

  // One test per block, so a block's author sees their own file named.
  for (const [type, renderer] of BLOCK_RENDERERS) {
    it(`${type} uses logical properties only`, () => {
      expect(physical(withoutRules(renderer.css, GLYPHS[type] ?? []))).toEqual([]);
    });
  }

  it("a section keeps the page's gutter, and only the wraps inside it lose theirs", () => {
    const css = stylesheet();
    expect(css).toContain(".section-inner .wrap{max-inline-size:none;padding-inline:0}");
    // `.section .wrap` would match the section's own `.wrap.section-inner`.
    expect(css).not.toMatch(/\.section \.wrap\b/);
  });

  // A `<picture>` has no box, so its `<source>` would be laid out where it stands: a grid item of
  // its own beside the `<img>`, which pushes a lineup row's name into the thumbnail's column.
  it("gives a picture's source no box, on the website and on the app screen", () => {
    for (const css of [stylesheet(), appCss]) {
      expect(css).toContain("picture{display:contents}");
      expect(css).toContain("picture>source{display:none}");
    }
  });

  it("draws the form's chevron and check mark the same in both directions", () => {
    const css = BLOCK_RENDERERS.get("form@1")!.css;
    for (const selector of GLYPHS["form@1"]!) {
      const rule = css.slice(css.indexOf(`\n${selector}{`)).split("}")[0]!;
      expect(rule, selector).toMatch(/border-right:2px solid[^;]*;border-bottom:2px solid/);
      expect(rule, selector).not.toMatch(/border-(inline|block)/);
    }
  });

  it("the check catches physical properties, inside at-rules too", () => {
    const flagged = physical(
      "a { margin-left: 1rem; padding: 0 1rem; width: 2rem; text-align: right; float: left }" +
        "@media (min-width: 40rem) { b { top: 0 } c { inset-inline: 0 } }",
    );
    expect(flagged.map((d) => d.property)).toEqual([
      "margin-left",
      "padding",
      "width",
      "text-align",
      "float",
      "top",
    ]);
  });
});
