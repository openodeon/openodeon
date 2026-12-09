/**
 * The colours a map is drawn in: a surface's ten theme tokens, every one set. The site's theme
 * and the app's palette each convert to it over their own fallbacks; the style derives everything
 * else (land, water, roads, labels) from it.
 */
import {
  APP_COLOR_PRESETS,
  contrastRatio,
  DESIGN_COLORS,
  relativeLuminance,
  THEME_COLOR_KEYS,
  type ThemeColorKey,
} from "@openodeon/schema";

/** Every token of a palette, each `#rrggbb` in lowercase. */
export type MapColors = Record<ThemeColorKey, string>;

type PartialColors = Partial<Record<ThemeColorKey, string | null>> | undefined;

const HEX = /^#[0-9a-fA-F]{6}$/;
const valid = (c: string | null | undefined): c is string => !!c && HEX.test(c);

function complete(colors: PartialColors, fallback: Record<ThemeColorKey, string>): MapColors {
  const out = {} as MapColors;
  for (const key of THEME_COLOR_KEYS) {
    const c = colors?.[key];
    out[key] = (valid(c) ? c : fallback[key]).toLowerCase();
  }
  return out;
}

/**
 * The site's palette: the theme's colours over the built-in design's (`DESIGN_COLORS`), as the
 * page's CSS resolves them.
 */
export function siteMapColors(theme?: { colors?: PartialColors }): MapColors {
  return complete(theme?.colors, DESIGN_COLORS);
}

/**
 * The app's palette: the theme's colours over `APP_COLOR_PRESETS.light`, the palette a new app
 * starts from and the shells' own (`APP_SHELL_COLORS`).
 */
export function appMapColors(theme?: { colors?: PartialColors }): MapColors {
  return complete(theme?.colors, APP_COLOR_PRESETS.light);
}

// Arithmetic on `#rrggbb`

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** `a` moved towards `b` by `t` (0 is `a`, 1 is `b`), in sRGB. */
export function mix(a: string, b: string, t: number): string {
  const x = channels(a);
  const y = channels(b);
  return toHex(x.map((v, i) => v + (y[i]! - v) * t));
}

/** Whether a colour is dark: text on it is light. */
export const isDark = (hex: string) => relativeLuminance(hex) < 0.18;

/** The text colour that reads best on `hex`: white or near-black. */
export function textOn(hex: string): string {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#111111") ? "#ffffff" : "#111111";
}
