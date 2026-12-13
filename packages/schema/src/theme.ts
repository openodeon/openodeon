/**
 * The theme: what an organizer can change about any design. An absent token keeps the
 * design's own value. Renderers turn the tokens into the design's CSS custom properties and ship
 * the fonts as files.
 */
import { z } from "zod";
import { hexColor, uuid } from "./common.ts";
import { contrastRatio, HEX_COLOR, MIN_NON_TEXT_CONTRAST, MIN_TEXT_CONTRAST } from "./contrast.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";

export const THEME_COLOR_KEYS = [
  "background",
  "surface",
  "surfaceRaised",
  "border",
  "text",
  "muted",
  "primary",
  "onPrimary",
  "accent",
  "onAccent",
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/**
 * Text and the colour it sits on, as every design composes them. Each pair should reach
 * `MIN_TEXT_CONTRAST`.
 */
export const THEME_TEXT_PAIRS: readonly (readonly [text: ThemeColorKey, on: ThemeColorKey])[] = [
  ["text", "background"],
  ["text", "surface"],
  ["text", "surfaceRaised"],
  ["muted", "background"],
  ["muted", "surface"],
  ["accent", "background"],
  ["accent", "surface"],
  ["accent", "surfaceRaised"],
  ["onPrimary", "primary"],
  ["onAccent", "accent"],
];

export interface ThemeContrastIssue {
  text: ThemeColorKey;
  on: ThemeColorKey;
  ratio: number;
}

/**
 * The text pairs of `colors` under `MIN_TEXT_CONTRAST`. An absent colour takes the design's own
 * (`fallback`); a pair with a colour still unknown is skipped. An issue is a warning, never a
 * refusal: an organizer's brand colours are theirs to choose.
 */
export function themeContrastIssues(
  colors: Partial<Record<ThemeColorKey, string | null>>,
  fallback: Partial<Record<ThemeColorKey, string>> = {},
): ThemeContrastIssue[] {
  const pick = (k: ThemeColorKey) => {
    const c = colors[k] ?? fallback[k];
    return c && HEX_COLOR.test(c) ? c : null;
  };
  const issues: ThemeContrastIssue[] = [];
  for (const [text, on] of THEME_TEXT_PAIRS) {
    const a = pick(text);
    const b = pick(on);
    if (!a || !b) continue;
    const ratio = contrastRatio(a, b);
    if (ratio < MIN_TEXT_CONTRAST) issues.push({ text, on, ratio });
  }
  return issues;
}

/** The colours text and icons are drawn on: what a foreground is checked against. */
export const THEME_GROUNDS = ["background", "surface", "surfaceRaised"] as const;

/**
 * The colours a client draws where it shows the primary or the accent colour as a foreground,
 * text or an icon on `THEME_GROUNDS`, rather than as a fill. Each is the first of the colour
 * itself, the other brand colour (accent for primary, primary for accent) and `text` that
 * reaches the threshold on every ground: `MIN_TEXT_CONTRAST` for text (`*Text`), and
 * `MIN_NON_TEXT_CONTRAST` for an icon or a mark alone (`*Icon`). `text` when none does. A label
 * and its icon drawn together, as a selected tab, both take the text colour. A fill (a primary
 * button with `onPrimary` on it, a selected pill) keeps the colour itself.
 */
export interface ThemeForegrounds {
  primaryText: string;
  primaryIcon: string;
  accentText: string;
  accentIcon: string;
}

/**
 * The foregrounds of a palette with all ten colours resolved (`#rrggbb`). Every client derives
 * them this way: `packages/schema/vectors/foregrounds.json` holds the cases.
 */
export function themeForegrounds(palette: Record<ThemeColorKey, string>): ThemeForegrounds {
  const pick = (candidates: string[], min: number) =>
    candidates.find(
      (c) =>
        HEX_COLOR.test(c) &&
        THEME_GROUNDS.every(
          (g) => !HEX_COLOR.test(palette[g]) || contrastRatio(c, palette[g]) >= min,
        ),
    ) ?? palette.text;
  const primary = [palette.primary, palette.accent, palette.text];
  const accent = [palette.accent, palette.primary, palette.text];
  return {
    primaryText: pick(primary, MIN_TEXT_CONTRAST),
    primaryIcon: pick(primary, MIN_NON_TEXT_CONTRAST),
    accentText: pick(accent, MIN_TEXT_CONTRAST),
    accentIcon: pick(accent, MIN_NON_TEXT_CONTRAST),
  };
}

/**
 * Font families a theme can name. The renderer ships each as files, and so does every build of
 * the apps (`apps/fonts`). The list is fixed so that a page view loads its fonts from the site
 * itself and never calls a font host, and an app has them before its first sync.
 */
export const THEME_FONTS = [
  "inter",
  "spaceGrotesk",
  "dmSans",
  "unbounded",
  "archivoBlack",
  "bebasNeue",
  "fraunces",
  "playfairDisplay",
] as const;
export type ThemeFont = (typeof THEME_FONTS)[number];

export const THEME_RADII = ["none", "small", "medium", "large"] as const;
export type ThemeRadius = (typeof THEME_RADII)[number];

export const THEME_MOTIONS = ["full", "subtle", "off"] as const;
export type ThemeMotion = (typeof THEME_MOTIONS)[number];

const color = (label: ReturnType<typeof msg>) =>
  field(hexColor.optional(), { kind: "color", label });

const themeFontSchema = named("ThemeFont", z.enum(THEME_FONTS));
const FONT_OPTIONS = [
  { value: "inter", label: msg("enum.ThemeFont.inter", "Inter") },
  { value: "spaceGrotesk", label: msg("enum.ThemeFont.spaceGrotesk", "Space Grotesk") },
  { value: "dmSans", label: msg("enum.ThemeFont.dmSans", "DM Sans") },
  { value: "unbounded", label: msg("enum.ThemeFont.unbounded", "Unbounded") },
  { value: "archivoBlack", label: msg("enum.ThemeFont.archivoBlack", "Archivo Black") },
  { value: "bebasNeue", label: msg("enum.ThemeFont.bebasNeue", "Bebas Neue") },
  { value: "fraunces", label: msg("enum.ThemeFont.fraunces", "Fraunces") },
  { value: "playfairDisplay", label: msg("enum.ThemeFont.playfairDisplay", "Playfair Display") },
] as const;

const themeRadiusSchema = named("ThemeRadius", z.enum(THEME_RADII));
const themeMotionSchema = named("ThemeMotion", z.enum(THEME_MOTIONS));

/** The corner radius field, shared by the site's theme and the app's. */
export const themeRadiusField = () =>
  field(themeRadiusSchema.optional(), {
    kind: "enum",
    label: msg("field.theme.radius.label", "Corners"),
    options: [
      { value: "none", label: msg("enum.ThemeRadius.none", "Square") },
      { value: "small", label: msg("enum.ThemeRadius.small", "Slightly rounded") },
      { value: "medium", label: msg("enum.ThemeRadius.medium", "Rounded") },
      { value: "large", label: msg("enum.ThemeRadius.large", "Very rounded") },
    ],
  });

/** The motion field, shared by the site's theme and the app's. */
export const themeMotionField = () =>
  field(themeMotionSchema, {
    kind: "enum",
    label: msg("field.theme.motion.label", "Motion"),
    options: [
      { value: "full", label: msg("enum.ThemeMotion.full", "Full") },
      { value: "subtle", label: msg("enum.ThemeMotion.subtle", "Subtle") },
      { value: "off", label: msg("enum.ThemeMotion.off", "Off") },
    ],
  });

/** The ten colour tokens of a palette. An absent token keeps the design's (or the app shell's) own. */
export const themeColorsSchema = named(
  "ThemeColors",
  z.object({
    background: color(msg("field.themeColors.background.label", "Background")),
    surface: color(msg("field.themeColors.surface.label", "Surface")),
    surfaceRaised: color(msg("field.themeColors.surfaceRaised.label", "Raised surface")),
    border: color(msg("field.themeColors.border.label", "Border")),
    text: color(msg("field.themeColors.text.label", "Text")),
    muted: color(msg("field.themeColors.muted.label", "Muted text")),
    primary: color(msg("field.themeColors.primary.label", "Primary")),
    onPrimary: color(msg("field.themeColors.onPrimary.label", "Text on primary")),
    accent: color(msg("field.themeColors.accent.label", "Accent")),
    onAccent: color(msg("field.themeColors.onAccent.label", "Text on accent")),
  }),
);
export type ThemeColors = z.infer<typeof themeColorsSchema>;

/**
 * The types of a font file a theme can name, as the media library sniffs them: TrueType and
 * OpenType, the two that browsers, iOS and Android all read, so one upload serves the website and
 * both apps.
 */
export const THEME_FONT_FILE_TYPES = ["font/ttf", "font/otf"] as const;

const fontFile = (label: ReturnType<typeof msg>) =>
  field(uuid.optional(), {
    kind: "media",
    label,
    help: msg(
      "field.themeFonts.file.help",
      "A TrueType or OpenType file (.ttf or .otf), in place of a font of the list. A variable font draws every weight. A file of one weight is drawn as it is everywhere, bold text included.",
    ),
    accept: [...THEME_FONT_FILE_TYPES],
  });

/**
 * The fonts of a theme, shared by the site's theme and the app's, for headings (`display`) and for
 * text (`body`): a family of the list, or a font file of the media library (`displayFileId`,
 * `bodyFileId`), which wins over the family when both are set. A file is drawn at the weight the
 * text asks for along its `wght` axis when it has one, and as it is otherwise: no client makes a
 * bold of it.
 */
export const themeFontsSchema = named(
  "ThemeFonts",
  z.object({
    display: field(themeFontSchema.optional(), {
      kind: "enum",
      label: msg("field.themeFonts.display.label", "Headings"),
      options: FONT_OPTIONS,
    }),
    body: field(themeFontSchema.optional(), {
      kind: "enum",
      label: msg("field.themeFonts.body.label", "Text"),
      options: FONT_OPTIONS,
    }),
    displayFileId: fontFile(msg("field.themeFonts.displayFileId.label", "Headings font file")),
    bodyFileId: fontFile(msg("field.themeFonts.bodyFileId.label", "Text font file")),
  }),
);
export type ThemeFonts = z.infer<typeof themeFontsSchema>;

export const themeSchema = named(
  "Theme",
  z.object({
    colors: field(themeColorsSchema, {
      kind: "object",
      label: msg("field.theme.colors.label", "Colors"),
      help: msg("field.theme.colors.help", "An empty color keeps the design's own."),
    }),
    fonts: field(themeFontsSchema, {
      kind: "object",
      label: msg("field.theme.fonts.label", "Fonts"),
    }),
    radius: themeRadiusField(),
    motion: themeMotionField(),
  }),
);
export type Theme = z.infer<typeof themeSchema>;

/** A theme that changes nothing about the design. */
export const defaultTheme = (): Theme => ({ colors: {}, fonts: {}, motion: "full" });
