/**
 * Colours and WCAG 2.x contrast, for the theme's contrast check.
 */

/** `#rrggbb`, in either case. */
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance (0 black to 1 white) of a `#rrggbb` colour. */
export function relativeLuminance(hex: string): number {
  if (!HEX_COLOR.test(hex)) throw new Error(`not a #rrggbb colour: ${hex}`);
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 0xff) + 0.0722 * channel(n & 0xff);
}

/** Contrast ratio between two `#rrggbb` colours, from 1 (identical) to 21 (black on white). */
export function contrastRatio(hexA: string, hexB: string): number {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  const [light, dark] = a > b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

/** Minimum contrast for normal text (WCAG 2.1 SC 1.4.3, level AA). */
export const MIN_TEXT_CONTRAST = 4.5;

/** Minimum contrast for an icon or a mark that carries meaning (WCAG 2.1 SC 1.4.11, level AA). */
export const MIN_NON_TEXT_CONTRAST = 3;
