/**
 * The app theme as the iPhone app draws it (`apps/ios/Sources/ThemeEngine/ThemeEngine.swift`):
 * the palette with the shell's colours where the theme sets none, the corner radius, the spacing
 * scale of a density, the font design and the motion level. Sizes are CSS pixels, one per point.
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
  fontFamily: string;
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

export function appTokens(theme: AppTheme): AppTokens {
  const colors = appPalette(theme);
  const radius = APP_RADII[theme.radius ?? "medium"] ?? APP_RADII.medium;
  return {
    colors,
    foregrounds: themeForegrounds(colors),
    dark: isDark(colors.background),
    radius,
    smallRadius: Math.max(0, radius * 0.6),
    density: APP_DENSITY_SCALE[theme.density] ?? 1,
    motion: theme.motion ?? "full",
    fontFamily: FONT_STACKS[theme.fontDesign] ?? FONT_STACKS.default,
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
    "--font": t.fontFamily,
  };
  return `:root{${Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(";")};color-scheme:${t.dark ? "dark" : "light"}}`;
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

/**
 * A text style as CSS declarations, for a block's stylesheet: `.x{${text("title2", "bold")}}`.
 * `headline` is semibold unless told otherwise, the others regular.
 */
export function text(style: TextStyle, weight?: TextWeight): string {
  const [size, line] = TEXT_STYLES[style];
  const w = WEIGHTS[weight ?? (style === "headline" ? "semibold" : "regular")];
  return `font-size:${size}px;line-height:${line}px;font-weight:${w}`;
}

/** A length scaled by the theme's density, as the app's `theme.spacing(n)`: `${sp(24)}`. */
export function sp(points: number): string {
  return `calc(${points}px*var(--d))`;
}
