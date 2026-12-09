/**
 * The built-in design's manifest: its id, its own colours and the settings
 * `site.design.settings` may hold. Data only, so the server validates a site document against it
 * and the renderer (`@openodeon/renderer-web`, which re-exports it) draws from the same values.
 * There is one design. A gallery of designs is not built.
 */
import { msg, type MessageDescriptor } from "./i18n.ts";
import type { ThemeColorKey } from "./theme.ts";

/** The id of the built-in design: the only value `site.design.id` takes. */
export const DESIGN_ID = "default";

/**
 * The design's own colours: what a theme colour left empty shows, and the fallback of the theme's
 * contrast check (`themeContrastIssues(theme.colors, DESIGN_COLORS)`): near-black bands, a
 * magenta primary and a teal accent.
 */
export const DESIGN_COLORS: Record<ThemeColorKey, string> = {
  background: "#0a0a0a",
  surface: "#171717",
  surfaceRaised: "#262626",
  border: "#333333",
  text: "#fafafa",
  muted: "#a3a3a3",
  primary: "#ff3d8b",
  onPrimary: "#0a0a0a",
  accent: "#2dd4bf",
  onAccent: "#0a0a0a",
};

export interface DesignSetting {
  key: string;
  type: "boolean";
  default: boolean;
  label: MessageDescriptor;
}

/** The settings `site.design.settings` may hold. */
export const DESIGN_SETTINGS = [
  {
    key: "wideHeader",
    type: "boolean",
    default: false,
    label: msg("admin.site.design.wideHeader", "Header across the full width"),
  },
] as const satisfies readonly DesignSetting[];

/** The manifest the server and the admin read: the id, the colours and the settings. */
export const designManifest = {
  id: DESIGN_ID,
  colors: DESIGN_COLORS,
  settings: DESIGN_SETTINGS,
} as const;

/** Why a settings object is refused, per key, for a write that checks it. Empty when it is fine. */
export function designSettingsProblems(
  settings: Record<string, unknown>,
): { key: string; problem: "unknown" | "type" }[] {
  const known = new Map<string, DesignSetting>(DESIGN_SETTINGS.map((s) => [s.key, s]));
  const problems: { key: string; problem: "unknown" | "type" }[] = [];
  for (const [key, value] of Object.entries(settings)) {
    const setting = known.get(key);
    if (!setting) problems.push({ key, problem: "unknown" });
    else if (typeof value !== setting.type) problems.push({ key, problem: "type" });
  }
  return problems;
}
