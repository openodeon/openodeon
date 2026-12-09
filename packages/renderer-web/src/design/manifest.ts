/**
 * The built-in design: the only one, and `site.design.id` accepts only its id. A snapshot that
 * names another renders with this one. Near-black bands, a sticky bar, a magenta primary and a
 * teal accent.
 *
 * The manifest itself (the id, the colours, the setting descriptors) is data in
 * `@openodeon/schema`, where the server validates a site document against it; this module
 * re-exports it and reads the settings of a snapshot.
 */
import { DESIGN_SETTINGS } from "@openodeon/schema";

export {
  DESIGN_COLORS,
  DESIGN_ID,
  DESIGN_SETTINGS,
  designManifest,
  designSettingsProblems,
  type DesignSetting,
} from "@openodeon/schema";

export interface DesignSettings {
  /** The header bar spans the window instead of the page's width. */
  wideHeader: boolean;
}

/** The design's settings from a snapshot: unknown keys dropped, wrong types replaced by defaults. */
export function designSettings(settings: Record<string, unknown> | undefined): DesignSettings {
  const out = {} as Record<string, boolean>;
  for (const s of DESIGN_SETTINGS) {
    const value = settings?.[s.key];
    out[s.key] = typeof value === "boolean" ? value : s.default;
  }
  return out as unknown as DesignSettings;
}
