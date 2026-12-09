/**
 * The primary and accent colours as foregrounds (`themeForegrounds`, CONTRACT.md "Colours as
 * foregrounds"): every case of `packages/schema/vectors/foregrounds.json` through the app screen's
 * tokens and the website's theme, and the stylesheets drawing no text, icon or mark in the bare
 * colour.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ThemeColorKey, ThemeForegrounds } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { appTokens } from "../src/app/index.ts";
import { appBlockCss } from "../src/app/blocks/index.tsx";
import { appCss } from "../src/app/css.ts";
import { appPromoCss } from "../src/app/promo.tsx";
import { tokensCss } from "../src/app/tokens.ts";
import { designCss } from "../src/design/css.ts";
import { themeTokens } from "../src/design/theme.ts";
import { stylesheet } from "../src/index.ts";

interface Case {
  name: string;
  palette: Record<ThemeColorKey, string>;
  expected: ThemeForegrounds;
}

const { cases } = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../schema/vectors/foregrounds.json", import.meta.url)),
    "utf8",
  ),
) as { cases: Case[] };

const VARIABLES: Record<keyof ThemeForegrounds, string> = {
  primaryText: "--primary-text",
  primaryIcon: "--primary-icon",
  accentText: "--accent-text",
  accentIcon: "--accent-icon",
};

/** The custom properties of the `:root{…}` rules of `css`, later ones over earlier ones. */
function rootVariables(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, body] of css.matchAll(/(?:^|[}\s]):root\{([^{}]*)\}/g)) {
    for (const d of body!.split(";")) {
      const at = d.indexOf(":");
      if (d.trim().startsWith("--")) out[d.slice(0, at).trim()] = d.slice(at + 1).trim();
    }
  }
  return out;
}

const expectedVariables = (f: ThemeForegrounds) =>
  Object.fromEntries(
    Object.entries(VARIABLES).map(([k, v]) => [v, f[k as keyof ThemeForegrounds]]),
  );

describe("foregrounds of the primary and accent colours", () => {
  it("has cases to run", () => {
    expect(cases.length).toBeGreaterThan(3);
  });

  for (const c of cases) {
    it(`app screen: ${c.name}`, () => {
      const tokens = appTokens({
        colors: c.palette,
        density: "regular",
        fontDesign: "default",
        motion: "full",
      });
      expect(tokens.foregrounds).toEqual(c.expected);
      expect(rootVariables(tokensCss(tokens))).toMatchObject(expectedVariables(c.expected));
    });

    it(`website: ${c.name}`, () => {
      const theme = { colors: c.palette, fonts: {}, motion: "full" } as const;
      const css =
        designCss +
        `:root{${Object.entries(themeTokens(theme))
          .map(([k, v]) => `${k}:${v}`)
          .join(";")}}`;
      expect(rootVariables(css)).toMatchObject(expectedVariables(c.expected));
    });
  }

  it("website: a theme that sets only the background still gets foregrounds that read on it", () => {
    // The design's teal accent and magenta primary on white: neither reads as text.
    const tokens = themeTokens({
      colors: {
        background: "#ffffff",
        surface: "#ffffff",
        surfaceRaised: "#ffffff",
        text: "#111111",
      },
      fonts: {},
      motion: "full",
    });
    expect(tokens["--accent-text"]).toBe("#111111");
    expect(themeTokens({ colors: {}, fonts: {}, motion: "full" })).toEqual({});
  });
});

/** Rules as selector and declarations, at-rule conditions skipped. */
function rules(css: string): { selector: string; property: string; value: string }[] {
  const out: { selector: string; property: string; value: string }[] = [];
  for (const [, selector, body] of css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    for (const d of body!.split(";")) {
      const at = d.indexOf(":");
      if (at < 0) continue;
      out.push({
        selector: selector!.trim(),
        property: d.slice(0, at).trim().toLowerCase(),
        value: d.slice(at + 1).trim(),
      });
    }
  }
  return out;
}

/** Properties that draw a foreground: text, an icon's stroke or fill, a ring or a line. */
const FOREGROUND =
  /^(color|fill|stroke|outline|outline-color|accent-color|box-shadow|text-decoration-color|border(-(block|inline)(-(start|end))?)?(-color)?)$/;
const BARE = /var\(--(primary|accent)\)/;

/**
 * Where the bare colour is right: on a photo's dark disc (its own contrast, not the grounds'), a
 * count badge whose shape is filled with it and carries `--on-primary`, and the border of a filled
 * button.
 */
const ALLOWED = new Set([
  ".oa-heart-on-image.oa-heart-on",
  ".oa-schedule-count",
  ".cta",
  ".js .menu .menu-cta",
]);

const bare = (css: string) =>
  rules(css).filter(
    (r) => FOREGROUND.test(r.property) && BARE.test(r.value) && !ALLOWED.has(r.selector),
  );

describe("stylesheets draw foregrounds in the readable colours", () => {
  it("the app screen", () => {
    expect(bare(appCss + appPromoCss + appBlockCss())).toEqual([]);
  });

  it("the website", () => {
    expect(bare(stylesheet())).toEqual([]);
  });

  it("the check catches a bare colour as text, an outline and a ring", () => {
    const flagged = bare(
      "a{color:var(--primary)}b:focus{outline:2px solid var(--accent)}c{box-shadow:inset 0 0 0 2px var(--primary)}d{background:var(--primary)}",
    );
    expect(flagged.map((r) => r.selector)).toEqual(["a", "b:focus", "c"]);
  });
});
