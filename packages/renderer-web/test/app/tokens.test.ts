/**
 * The app theme's tokens against the iPhone app's own (`ThemeEngine.swift`): the shell's colours,
 * the radius of each theme radius and the spacing scale of each density. A change on one side
 * fails here until the other follows.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { APP_SHELL_COLORS, THEME_FONTS } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { APP_DENSITY_SCALE, APP_RADII, appPalette, appTokens } from "../../src/app/index.ts";
import { appFontFaceCss, text, tokensCss } from "../../src/app/tokens.ts";
import { FONTS } from "../../src/design/theme.ts";

const swift = readFileSync(
  fileURLToPath(
    new URL("../../../../apps/ios/Sources/ThemeEngine/ThemeEngine.swift", import.meta.url),
  ),
  "utf8",
);

describe("the app theme's tokens", () => {
  it("has the shell's colours of the iPhone app", () => {
    const shell = /static let shell = ThemeColors\(([^)]*)\)/s.exec(swift)![1]!;
    const colors = Object.fromEntries(
      [...shell.matchAll(/(\w+): "(#[0-9A-Fa-f]{6})"/g)].map((m) => [m[1], m[2]!.toLowerCase()]),
    );
    expect(colors).toEqual(APP_SHELL_COLORS);
  });

  it("has the iPhone app's radius for each theme radius", () => {
    const body = /static func radius\(.*?\{(.*?)\n    \}/s.exec(swift)![1]!;
    const of = (name: string) => Number(new RegExp(`\\.${name}\\b[^:]*: (\\d+)`).exec(body)![1]);
    expect({
      none: of("none"),
      small: of("small"),
      medium: of("medium"),
      large: of("large"),
    }).toEqual(APP_RADII);
  });

  it("has the iPhone app's spacing scale for each density", () => {
    const body = /static func density\(.*?\{(.*?)\n    \}/s.exec(swift)![1]!;
    const of = (name: string) => Number(new RegExp(`\\.${name}\\b[^:]*: ([\\d.]+)`).exec(body)![1]);
    expect({
      compact: of("compact"),
      regular: of("regular"),
      comfortable: of("comfortable"),
    }).toEqual(APP_DENSITY_SCALE);
  });

  it("falls back as the app does: a raised surface to the surface, an accent to the primary", () => {
    const palette = appPalette({
      colors: { surface: "#101010", primary: "#ff0000", onPrimary: "#000000" },
    });
    expect(palette.surfaceRaised).toBe("#101010");
    expect(palette.accent).toBe("#ff0000");
    expect(palette.onAccent).toBe("#000000");
    expect(palette.background).toBe(APP_SHELL_COLORS.background);
    // An accent of the theme's own keeps the shell's text colour on it unless the theme sets one.
    expect(appPalette({ colors: { accent: "#00ff00", onPrimary: "#000000" } }).onAccent).toBe(
      APP_SHELL_COLORS.onAccent,
    );
  });

  it("scales spacing by density and never the text", () => {
    const base = { colors: {}, fontDesign: "default", motion: "full" } as const;
    expect(appTokens({ ...base, density: "compact" }).density).toBe(0.8);
    expect(appTokens({ ...base, density: "comfortable", radius: "large" })).toMatchObject({
      density: 1.25,
      radius: 20,
      smallRadius: 12,
    });
    expect(appTokens({ ...base, density: "regular", colors: { background: "#0a0a0a" } }).dark).toBe(
      true,
    );
  });

  const base = { colors: {}, density: "regular", fontDesign: "default", motion: "full" } as const;
  const urls = { media: "/m/", assets: "/a/" } as never;

  it("draws a role without a family in the system font of the theme's design, and loads no file", () => {
    const none = appTokens({ ...base, fontDesign: "serif" });
    expect(none.fonts.display).toBe(none.fontFamily);
    expect(none.fonts.body).toBe(none.fontFamily);
    expect(none.fontFamily).toMatch(/^ui-serif/);
    expect(appFontFaceCss(none, urls, {})).toBe("");
  });

  it("draws a role with a family in it over the system font, and loads its file once", () => {
    const t = appTokens({ ...base, fonts: { display: "unbounded" } });
    expect(t.fonts.display).toBe(`'Unbounded',${t.fontFamily}`);
    expect(t.fonts.body).toBe(t.fontFamily);
    expect(t.faces.map((f) => f.family)).toEqual(["Unbounded"]);
    const same = appTokens({ ...base, fonts: { display: "inter", body: "inter" } });
    expect(same.faces.map((f) => f.family)).toEqual(["Inter"]);
    const css = appFontFaceCss(same, urls, { fonts: { "inter.woff2": "fonts/inter.abc.woff2" } });
    expect(css.match(/@font-face/g)).toHaveLength(1);
    expect(css).toContain(`url("/a/fonts/inter.abc.woff2")`);
    expect(tokensCss(t)).toContain(`--font-display:'Unbounded',`);
  });

  it("draws a role in the theme's own font file over its family, at every weight as the file is", () => {
    const theme = { ...base, fonts: { display: "unbounded", displayFileId: "m1" } } as const;
    // Without the file (not in the feed, or no font): the family.
    expect(appTokens(theme).fonts.display).toBe(`'Unbounded',${appTokens(theme).fontFamily}`);
    const t = appTokens(theme, { display: { url: "/m/o/m1/sig", type: "font/ttf" } });
    expect(t.fonts.display).toBe(`'Odeon Display',${t.fontFamily}`);
    expect(t.fonts.body).toBe(t.fontFamily);
    expect(appFontFaceCss(t, urls, {})).toBe(
      `@font-face{font-family:'Odeon Display';font-style:normal;font-weight:1 1000;font-display:swap;src:url("/m/o/m1/sig") format("truetype")}`,
    );
  });

  it("sets the titles in the display family and every other style in the text family", () => {
    for (const style of ["largeTitle", "title", "title2", "title3"] as const)
      expect(text(style)).toContain("font-family:var(--font-display)");
    for (const style of [
      "headline",
      "body",
      "callout",
      "subheadline",
      "footnote",
      "caption",
    ] as const)
      expect(text(style)).toContain("font-family:var(--font);");
  });

  it("names the files the apps carry: one TrueType file in apps/fonts per family, with its licence", () => {
    const dir = new URL("../../../../apps/fonts/", import.meta.url);
    for (const id of THEME_FONTS) {
      const name = FONTS[id].file.replace(/\.woff2$/, "");
      expect(existsSync(new URL(`${name}.ttf`, dir)), `${name}.ttf`).toBe(true);
      expect(existsSync(new URL(`${name}.OFL.txt`, dir)), `${name}.OFL.txt`).toBe(true);
    }
  });
});
