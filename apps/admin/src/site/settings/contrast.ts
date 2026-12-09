/**
 * The theme's contrast warnings: computed in the browser on every edit with the schema's
 * `themeContrastIssues`, the design's colours standing in for absent tokens (`fallback`; the app's
 * theme passes none, as its server check has none), and reconciled with
 * the `warnings.contrast` of the last `site.update` answer. A warning never blocks a write.
 */
import {
  canonicalJson,
  DESIGN_COLORS,
  themeContrastIssues,
  type ThemeColorKey,
  type ThemeContrastIssue,
} from "@openodeon/schema";

type Colors = Partial<Record<ThemeColorKey, string>>;

/**
 * The issues to show for `draft`. The server's list is the authority for what it stored, so it is
 * shown while the draft's colours are the saved ones; once the organizer changes a colour, the
 * browser's own check of the draft is what the next save will answer.
 */
export function contrastWarnings(
  draft: Colors,
  saved: { colors: Colors | undefined; contrast: ThemeContrastIssue[] | undefined } | null,
  fallback: Colors = DESIGN_COLORS,
): ThemeContrastIssue[] {
  const local = themeContrastIssues(draft, fallback);
  if (!saved?.contrast || canonicalJson(saved.colors ?? {}) !== canonicalJson(draft)) return local;
  return saved.contrast;
}

/** Ratios read like "3.1:1": one decimal, rounded down so a pair never looks passing when it fails. */
export const ratioValue = (ratio: number) => Math.floor(ratio * 10) / 10;
