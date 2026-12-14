/**
 * The app theme as the iPhone app draws it (`apps/ios/Sources/ThemeEngine/ThemeEngine.swift`):
 * the palette with the shell's colours where the theme sets none, the corner radius, the spacing
 * scale of a density, the fonts and the motion level. Sizes are CSS pixels, one per point.
 * `test/app/tokens.test.ts` holds these against the Swift source.
 */
import {
  APP_SHELL_COLORS,
  type AppTheme,
  type ThemeColorKey,
  type ThemeForegrounds,
  type ThemeRadius,
  themeForegrounds,
} from "@openodeon/schema";
import { fontFaceRule, roleFont, type FontFace, type ThemeFontFiles } from "../design/theme.ts";
import type { RenderAssets, RenderUrls } from "../types.ts";

/** Corner radius of cards and pictures per theme radius. */
export const APP_RADII: Record<ThemeRadius, number> = { none: 0, small: 6, medium: 12, large: 20 };

/** The scale a density applies to spacing. Text keeps its size. */
export const APP_DENSITY_SCALE: Record<AppTheme["density"], number> = {
  compact: 0.8,
  regular: 1,
  comfortable: 1.25,
};

const FONT_STACKS: Record<AppTheme["fontDesign"], string> = {
  default: "system-ui,-apple-system,'SF Pro Text','Segoe UI',Roboto,sans-serif",
  rounded: "ui-rounded,'SF Pro Rounded',system-ui,-apple-system,sans-serif",
  serif: "ui-serif,'New York',Georgia,'Times New Roman',serif",
  monospaced: "ui-monospace,'SF Mono',Menlo,Consolas,monospace",
};

export interface AppTokens {
  colors: Record<ThemeColorKey, string>;
  /**
   * The primary and accent colours as foregrounds on the grounds (`themeForegrounds`): text and a
   * label with its icon take `*Text`, an icon or mark alone `*Icon`. A fill keeps the colour.
   */
  foregrounds: ThemeForegrounds;
  /** The palette is dark: white text reads better on its background than black does. */
  dark: boolean;
  /** Card and picture corner radius. */
  radius: number;
  /** Chips and buttons, concentric with `radius`. */
  smallRadius: number;
  /** Spacing scale: 1 is regular. */
  density: number;
  motion: AppTheme["motion"];
  /** The system font in the theme's design: what a role without a family is drawn in. */
  fontFamily: string;
  /**
   * The stack of each role: the theme's own font file or its family over the system font, else
   * the system font alone. `display` draws the titles (`DISPLAY_STYLES`), `body` everything else.
   */
  fonts: { display: string; body: string };
  /** The faces the theme names, each once: the files the document loads. */
  faces: FontFace[];
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The ten colours a theme is drawn with: each one it sets, else the shell's own. A raised surface
 * without a colour is the surface, an accent without one the primary, with the primary's text
 * colour on it.
 */
export function appPalette(theme: Pick<AppTheme, "colors">): Record<ThemeColorKey, string> {
  const s = APP_SHELL_COLORS;
  const c = Object.fromEntries(
    Object.entries(theme.colors).filter(([, v]) => typeof v === "string" && HEX.test(v)),
  ) as Partial<Record<ThemeColorKey, string>>;
  return {
    background: c.background ?? s.background,
    surface: c.surface ?? s.surface,
    surfaceRaised: c.surfaceRaised ?? c.surface ?? s.surfaceRaised,
    border: c.border ?? s.border,
    text: c.text ?? s.text,
    muted: c.muted ?? s.muted,
    primary: c.primary ?? s.primary,
    onPrimary: c.onPrimary ?? s.onPrimary,
    accent: c.accent ?? c.primary ?? s.accent,
    onAccent: c.onAccent ?? (c.accent === undefined ? c.onPrimary : undefined) ?? s.onAccent,
  };
}

/** Whether white text reads better on `background` than black: WCAG luminance under 0.179. */
export function isDark(background: string): boolean {
  if (!HEX.test(background)) return false;
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) =>
    linear(Number.parseInt(background.slice(i, i + 2), 16) / 255),
  );
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.179;
}

/**
 * The tokens of an app theme. `files` are its own font files that can be drawn
 * (`themeFontFiles`): without them a role with a file is drawn as its family, else the system font.
 */
export function appTokens(theme: AppTheme, files: ThemeFontFiles = {}): AppTokens {
  const colors = appPalette(theme);
  const radius = APP_RADII[theme.radius ?? "medium"] ?? APP_RADII.medium;
  const fontFamily = FONT_STACKS[theme.fontDesign] ?? FONT_STACKS.default;
  const display = roleFont(theme.fonts, files, "display", fontFamily);
  const body = roleFont(theme.fonts, files, "body", fontFamily);
  const faces = [display, body].filter((f) => f !== undefined);
  return {
    colors,
    foregrounds: themeForegrounds(colors),
    dark: isDark(colors.background),
    radius,
    smallRadius: Math.max(0, radius * 0.6),
    density: APP_DENSITY_SCALE[theme.density] ?? 1,
    motion: theme.motion ?? "full",
    fontFamily,
    fonts: { display: display?.stack ?? fontFamily, body: body?.stack ?? fontFamily },
    faces: faces.filter((f, i) => faces.findIndex((x) => x.family === f.family) === i),
  };
}

/** The tokens as custom properties of `:root`, which every rule of the app's stylesheet reads. */
export function tokensCss(t: AppTokens): string {
  const c = t.colors;
  const vars: Record<string, string> = {
    "--bg": c.background,
    "--surface": c.surface,
    "--surface-raised": c.surfaceRaised,
    "--border": c.border,
    "--text": c.text,
    "--muted": c.muted,
    "--primary": c.primary,
    "--on-primary": c.onPrimary,
    "--accent": c.accent,
    "--on-accent": c.onAccent,
    "--primary-text": t.foregrounds.primaryText,
    "--primary-icon": t.foregrounds.primaryIcon,
    "--accent-text": t.foregrounds.accentText,
    "--accent-icon": t.foregrounds.accentIcon,
    "--radius": `${t.radius}px`,
    "--radius-small": `${t.smallRadius}px`,
    "--d": String(t.density),
    "--font": t.fonts.body,
    "--font-display": t.fonts.display,
    // A placeholder's initials: the display family, else the rounded system font.
    "--font-initials": t.fonts.display === t.fontFamily ? FONT_STACKS.rounded : t.fonts.display,
    "--font-system": t.fontFamily,
  };
  return `:root{${Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(";")};color-scheme:${t.dark ? "dark" : "light"}}`;
}

/**
 * `@font-face` rules for the fonts the theme names: the website's files, which the apps carry as
 * `apps/fonts`, and the theme's own files, which the apps download. A theme that names none loads
 * nothing.
 */
export function appFontFaceCss(t: AppTokens, urls: RenderUrls, assets: RenderAssets): string {
  return t.faces.map((f) => fontFaceRule(f, urls, assets)).join("");
}

/**
 * The system's text styles at the default text size: size and line height in points. `text()`
 * writes one as CSS declarations.
 */
export const TEXT_STYLES = {
  largeTitle: [34, 41],
  title: [28, 34],
  title2: [22, 28],
  title3: [20, 25],
  headline: [17, 22],
  body: [17, 22],
  callout: [16, 21],
  subheadline: [15, 20],
  footnote: [13, 18],
  caption: [12, 16],
  caption2: [11, 13],
} as const;
export type TextStyle = keyof typeof TEXT_STYLES;

const WEIGHTS = { regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800, black: 900 };
export type TextWeight = keyof typeof WEIGHTS;

/** The styles the theme's `display` family draws, as the apps do: the titles. */
export const DISPLAY_STYLES: readonly TextStyle[] = ["largeTitle", "title", "title2", "title3"];

/**
 * A text style as CSS declarations, for a block's stylesheet: `.x{${text("title2", "bold")}}`.
 * `headline` is semibold unless told otherwise, the others regular. A title is in the theme's
 * `display` family, any other style in its `body` family.
 */
export function text(style: TextStyle, weight?: TextWeight): string {
  const [size, line] = TEXT_STYLES[style];
  const w = WEIGHTS[weight ?? (style === "headline" ? "semibold" : "regular")];
  const family = DISPLAY_STYLES.includes(style) ? "var(--font-display)" : "var(--font)";
  return `font-family:${family};font-size:${size}px;line-height:${line}px;font-weight:${w}`;
}

/**
 * A text style in a box as tall as the app's: SwiftUI gives a line of text the font's own height
 * (1.1934 of its size) and keeps the style's leading between lines only, so the box is trimmed by
 * the difference, half above and half below.
 */
export function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}

/** A text style as CSS declarations (`text()`) in a box trimmed as the app's (`trim()`). */
export function tight(style: TextStyle, weight?: TextWeight): string {
  return `${text(style, weight)};margin-block:${trim(style)}px`;
}

/** A length scaled by the theme's density, as the app's `theme.spacing(n)`: `${sp(24)}`. */
export function sp(points: number): string {
  return `calc(${points}px*var(--d))`;
}
