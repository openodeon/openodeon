/**
 * The theme as CSS: the tokens a theme sets, over the design's own, and the font files the page
 * uses. No Google Fonts: fonts are files of this package (`assets/fonts`, open licences, Latin),
 * served under `urls.assets`, or a file of the theme's own from the media library, served under
 * `urls.media`: on the site both are the site's own addresses.
 */
import {
  THEME_FONT_FILE_TYPES,
  type MediaItem,
  type Theme,
  type ThemeColorKey,
  type ThemeFont,
  type ThemeFonts,
  type ThemeForegrounds,
  themeForegrounds,
  type ThemeRadius,
} from "@openodeon/schema";
import { mediaUrl } from "../media.ts";
import type { RenderAssets, RenderContext, RenderUrls } from "../types.ts";
import { SYSTEM_SANS } from "./css.ts";
import { DESIGN_COLORS } from "./manifest.ts";

const SYSTEM_SERIF = "Georgia,'Times New Roman',serif";

export interface FontFace {
  /** The CSS family name. */
  family: string;
  /** File name in `assets/fonts`. */
  file: string;
  /**
   * `font-weight` of the face: a range for a variable font, and every weight for a family of one
   * cut, so a heading's weight draws that cut as it is and the browser does not thicken it.
   */
  weight: string;
  /** The stack a token takes: the family, then system fonts for scripts the file lacks. */
  stack: string;
  /** A theme's own file in place of one of `assets/fonts`: its address and its type. */
  own?: ThemeFontFile;
}

/** A font file of the media library, as a page names it: its address under `urls.media`. */
export interface ThemeFontFile {
  url: string;
  type: (typeof THEME_FONT_FILE_TYPES)[number];
}

/** The theme's own font files that can be drawn, by role (`themeFontFiles`). */
export type ThemeFontFiles = { display?: ThemeFontFile; body?: ThemeFontFile };

type FontRole = "display" | "body";

/** The CSS family a theme's own file is declared under, per role. */
const OWN_FAMILY: Record<FontRole, string> = { display: "Odeon Display", body: "Odeon Text" };

/**
 * The font files a theme names (`displayFileId`, `bodyFileId`) that are in the media feed, are a
 * font the library holds as one, and have an address. Any other id draws as if it were absent.
 */
export function themeFontFiles(
  theme: { fonts?: ThemeFonts | undefined } | undefined,
  ctx: Pick<RenderContext, "data" | "urls">,
): ThemeFontFiles {
  const out: ThemeFontFiles = {};
  for (const role of ["display", "body"] as const) {
    const id = theme?.fonts?.[`${role}FileId`];
    const media: MediaItem | undefined = id ? ctx.data.get("media", id) : undefined;
    const type = THEME_FONT_FILE_TYPES.find((t) => t === media?.contentType);
    const url = type ? mediaUrl(ctx, media) : null;
    if (type && url) out[role] = { url, type };
  }
  return out;
}

/**
 * The face of a role: the theme's own file, declared for every weight so that a browser draws a
 * file of one weight as it is and moves a variable one along its axis, else the family the theme
 * names. `fallback` is the stack after it.
 */
export function roleFont(
  fonts: ThemeFonts | undefined,
  files: ThemeFontFiles,
  role: FontRole,
  fallback?: string,
): FontFace | undefined {
  const named = fonts?.[role] && FONTS[fonts[role]] ? FONTS[fonts[role]] : undefined;
  const own = files[role];
  if (!own) return named && fallback ? { ...named, stack: `'${named.family}',${fallback}` } : named;
  const rest = fallback ?? (named ? named.stack.slice(named.stack.indexOf(",") + 1) : SYSTEM_SANS);
  return {
    family: OWN_FAMILY[role],
    file: "",
    weight: "1 1000",
    stack: `'${OWN_FAMILY[role]}',${rest}`,
    own,
  };
}

/** The eight families a theme can name, each a Latin woff2 file with a system fallback. */
export const FONTS: Record<ThemeFont, FontFace> = {
  inter: {
    family: "Inter",
    file: "inter.woff2",
    weight: "100 900",
    stack: `'Inter',${SYSTEM_SANS}`,
  },
  spaceGrotesk: {
    family: "Space Grotesk",
    file: "space-grotesk.woff2",
    weight: "300 700",
    stack: `'Space Grotesk',${SYSTEM_SANS}`,
  },
  dmSans: {
    family: "DM Sans",
    file: "dm-sans.woff2",
    weight: "100 1000",
    stack: `'DM Sans',${SYSTEM_SANS}`,
  },
  unbounded: {
    family: "Unbounded",
    file: "unbounded.woff2",
    weight: "200 900",
    stack: `'Unbounded','Arial Black',${SYSTEM_SANS}`,
  },
  archivoBlack: {
    family: "Archivo Black",
    file: "archivo-black.woff2",
    weight: "1 1000",
    stack: `'Archivo Black','Arial Black',${SYSTEM_SANS}`,
  },
  bebasNeue: {
    family: "Bebas Neue",
    file: "bebas-neue.woff2",
    weight: "1 1000",
    stack: `'Bebas Neue',Impact,${SYSTEM_SANS}`,
  },
  fraunces: {
    family: "Fraunces",
    file: "fraunces.woff2",
    weight: "100 900",
    stack: `'Fraunces',${SYSTEM_SERIF}`,
  },
  playfairDisplay: {
    family: "Playfair Display",
    file: "playfair-display.woff2",
    weight: "400 900",
    stack: `'Playfair Display',${SYSTEM_SERIF}`,
  },
};

/** The fonts the design uses when the theme names none. */
export const DESIGN_FONTS = {
  display: "unbounded",
  body: "spaceGrotesk",
} as const satisfies Record<string, ThemeFont>;

/** The characters the bundled files cover (Google Fonts' `latin` subset). Others use system fonts. */
const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

export const THEME_RADII: Record<ThemeRadius, string> = {
  none: "0px",
  small: "4px",
  medium: "10px",
  large: "20px",
};

const COLOR_VARIABLES: Record<ThemeColorKey, string> = {
  background: "--bg",
  surface: "--surface",
  surfaceRaised: "--surface-2",
  border: "--line",
  text: "--text",
  muted: "--muted",
  primary: "--primary",
  onPrimary: "--on-primary",
  accent: "--accent",
  onAccent: "--on-accent",
};

/**
 * The primary and accent colours as foregrounds on the grounds (`themeForegrounds`): text, and a
 * label with its icon, read `--*-text`; an icon or a mark alone `--*-icon`. A fill keeps the colour.
 */
const FOREGROUND_VARIABLES: Record<keyof ThemeForegrounds, string> = {
  primaryText: "--primary-text",
  primaryIcon: "--primary-icon",
  accentText: "--accent-text",
  accentIcon: "--accent-icon",
};

const HEX = /^#[0-9a-f]{6}$/i;

/** The foregrounds of a palette as custom properties. */
function foregroundTokens(palette: Record<ThemeColorKey, string>): Record<string, string> {
  const f = themeForegrounds(palette);
  return Object.fromEntries(
    Object.entries(FOREGROUND_VARIABLES).map(([key, variable]) => [
      variable,
      f[key as keyof ThemeForegrounds],
    ]),
  );
}

/** The design's own foregrounds, which `:root` of the design's stylesheet holds. */
const DESIGN_FOREGROUNDS = foregroundTokens(DESIGN_COLORS);

/**
 * The CSS custom properties a theme sets, only the ones that differ from the design's: its
 * colours, and the foregrounds of its colours over the design's where they differ.
 */
export function themeTokens(
  theme: Theme | undefined,
  files: ThemeFontFiles = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!theme) return out;
  const palette = { ...DESIGN_COLORS };
  for (const [key, variable] of Object.entries(COLOR_VARIABLES)) {
    const value = theme.colors[key as ThemeColorKey];
    // A snapshot is checked before it is stored; a colour is still never written unchecked.
    if (value && HEX.test(value)) {
      out[variable] = value.toLowerCase();
      palette[key as ThemeColorKey] = value.toLowerCase();
    }
  }
  for (const [variable, value] of Object.entries(foregroundTokens(palette))) {
    if (value !== DESIGN_FOREGROUNDS[variable]) out[variable] = value;
  }
  const display = roleFont(theme.fonts, files, "display");
  const body = roleFont(theme.fonts, files, "body");
  if (display) out["--font-display"] = display.stack;
  if (body) out["--font-body"] = body.stack;
  if (theme.radius && THEME_RADII[theme.radius]) out["--radius"] = THEME_RADII[theme.radius];
  return out;
}

/** The fonts a page loads: the theme's, else the design's, each once. */
export function themeFonts(theme: Theme | undefined, files: ThemeFontFiles = {}): FontFace[] {
  const faces = (["display", "body"] as const).map(
    (role) => roleFont(theme?.fonts, files, role) ?? FONTS[DESIGN_FONTS[role]],
  );
  return faces.filter((f, i) => faces.findIndex((x) => x.family === f.family) === i);
}

/**
 * The address of a font file: a theme's own file's, else its hashed name from the build's
 * manifest, else `fonts/{file}`.
 */
export function fontUrl(font: FontFace, urls: RenderUrls, assets: RenderAssets): string {
  return font.own?.url ?? `${urls.assets}${assets.fonts?.[font.file] ?? `fonts/${font.file}`}`;
}

/** The media type of a font file, for its preload. */
export const fontType = (font: FontFace): string => font.own?.type ?? "font/woff2";

/**
 * The `@font-face` rule of one family. A file of this package is the Latin subset; a theme's own
 * file holds whatever it holds.
 */
export function fontFaceRule(f: FontFace, urls: RenderUrls, assets: RenderAssets): string {
  const format = f.own ? (f.own.type === "font/otf" ? "opentype" : "truetype") : "woff2";
  return `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url("${fontUrl(f, urls, assets)}") format("${format}")${f.own ? "" : `;unicode-range:${LATIN}`}}`;
}

/** `@font-face` rules for the fonts the theme uses, and no other. */
export function fontFaceCss(
  theme: Theme | undefined,
  urls: RenderUrls,
  assets: RenderAssets,
  files: ThemeFontFiles = {},
): string {
  return themeFonts(theme, files)
    .map((f) => fontFaceRule(f, urls, assets))
    .join("");
}

/** `:root{…}` with the theme's overrides, or nothing when it overrides nothing. */
export function themeCss(theme: Theme | undefined, files: ThemeFontFiles = {}): string {
  const entries = Object.entries(themeTokens(theme, files));
  return entries.length ? `:root{${entries.map(([k, v]) => `${k}:${v}`).join(";")}}` : "";
}

/** Browser chrome colour: the theme's background, else the design's. */
export function themeColor(theme: Theme | undefined, fallback: string): string {
  const value = theme?.colors.background;
  return value && HEX.test(value) ? value.toLowerCase() : fallback;
}
