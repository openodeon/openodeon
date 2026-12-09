/**
 * The built-in icon sprite (`assets/sprite`, built by `scripts/build-sprite.ts`): one SDF image per
 * `MapIcon`, named as the icon. Each is a disc with the glyph cut out of it. The style tints the
 * disc with the feature's colour (`icon-color`), and the halo (`icon-halo-color`) both rings the
 * disc and fills the cut-out glyph, so one SDF draws a two-colour badge.
 *
 * Glyphs are Lucide's (ISC), by the name in `MAP_ICON_GLYPHS`.
 */
import type { MapIcon } from "@openodeon/schema";

/** The disc's diameter in the sprite, in logical pixels. */
export const SPRITE_BADGE_SIZE = 32;
/** Room around the disc for the halo, in logical pixels: the image is `SPRITE_BADGE_SIZE + 2 *` this. */
export const SPRITE_PADDING = 4;
/** The glyph's box inside the disc, in logical pixels (Lucide draws on 24). */
export const SPRITE_GLYPH_SIZE = 18;
/** Lucide's stroke, in its 24-unit grid; a little heavier than its default 2 to stay open when small. */
export const SPRITE_GLYPH_STROKE = 2.25;

/** The Lucide icon each built-in icon draws. */
export const MAP_ICON_GLYPHS: Record<MapIcon, string> = {
  pin: "map-pin",
  venue: "building-complex",
  stage: "theater",
  room: "door-open",
  pitch: "land-plot",
  booth: "store",
  info: "info",
  entrance: "log-in",
  exit: "log-out",
  tickets: "ticket",
  bar: "beer",
  food: "utensils",
  water: "glass-water",
  toilets: "toilet",
  firstAid: "cross",
  accessibility: "accessibility",
  lockers: "lock-keyhole",
  charging: "plug-zap",
  atm: "banknote",
  merch: "shirt",
  parking: "square-letter-p",
  camping: "tent",
  transport: "bus",
};
