/**
 * Images drawn for the demo as SVG: a partner's logo and promo from its made-up brand, an app's
 * icon and launch image from the festival's mark.
 */
import type { DBrand } from "./types.ts";

export interface Art {
  svg: string;
  width: number;
  height: number;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const FONT = 'font-family="Helvetica, Arial, sans-serif"';

function svg(width: number, height: number, body: string): Art {
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
    width,
    height,
  };
}

/** How a brand's name is set, as the attributes of its text. */
const TYPE: Record<DBrand["type"], { face: string; upper?: true; small: string }> = {
  sans: {
    face: `${FONT} font-weight="800" letter-spacing="-1"`,
    small: `${FONT} font-weight="400" letter-spacing="2"`,
  },
  serif: {
    face: `font-family="Georgia, 'Times New Roman', serif" font-weight="700"`,
    small: `font-family="Georgia, 'Times New Roman', serif" font-style="italic"`,
  },
  caps: {
    face: `${FONT} font-weight="700" letter-spacing="4"`,
    upper: true,
    small: `${FONT} font-weight="400" letter-spacing="6"`,
  },
  italic: {
    face: `font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-style="italic"`,
    small: `${FONT} font-weight="400" letter-spacing="5"`,
  },
  light: {
    face: `${FONT} font-weight="300" letter-spacing="3"`,
    small: `${FONT} font-weight="300" letter-spacing="5"`,
  },
  round: {
    face: `font-family="'Arial Rounded MT Bold', 'Trebuchet MS', Helvetica, Arial, sans-serif" font-weight="700"`,
    small: `${FONT} font-weight="400" letter-spacing="5"`,
  },
};

/**
 * The size at which `text` is `width` wide at most, from `size` down: a letter is about 0.6 of
 * its size, a capital 0.72.
 */
const fit = (text: string, size: number, width: number, spacing = 0) =>
  Math.min(
    size,
    Math.floor(width / (text.length * (spacing ? 0.72 : 0.6) + (text.length * spacing) / size)),
  );

/** A brand's name and the line under it, around `x` (`anchor`) with the name's baseline at `y`. */
function wordmark(
  name: string,
  brand: DBrand,
  at: { x: number; y: number; anchor: "middle" | "start"; size: number; width: number },
): string {
  const type = TYPE[brand.type];
  const [first, second] = brand.wordmark ?? [name];
  const main = type.upper ? first.toUpperCase() : first;
  const size = fit(main, at.size, at.width, type.upper ? 4 : 0);
  const small = Math.round(Math.min(size * 0.5, at.size * 0.42));
  return (
    `<text x="${at.x}" y="${at.y}" text-anchor="${at.anchor}" ${type.face} font-size="${size}" fill="#1c1c22">${esc(main)}</text>` +
    (second
      ? `<text x="${at.x}" y="${at.y + small * 1.7}" text-anchor="${at.anchor}" ${type.small} font-size="${small}" fill="${brand.color}">${esc(second.toUpperCase())}</text>`
      : "")
  );
}

/** A brand's mark, its square of 100 drawn `size` wide with its corner at `x`, `y`. */
const mark = (brand: DBrand, x: number, y: number, size: number) =>
  `<g transform="translate(${x} ${y}) scale(${size / 100})" color="${brand.color}">${brand.mark}</g>`;

/**
 * A brand's logo: its mark beside its name, wider than tall as a row of logos shows it, on white
 * so it reads in light and dark themes.
 */
export function brandLogo(name: string, brand: DBrand): Art {
  const w = 600;
  const h = 220;
  const two = brand.wordmark?.length === 2;
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" rx="20" fill="#ffffff"/>` +
      mark(brand, 36, 40, 140) +
      wordmark(name, brand, { x: 204, y: two ? 112 : 130, anchor: "start", size: 56, width: 360 }),
  );
}

/** How a festival's name is set in its website's logo: the faces a viewer has, nearest its own. */
const LOGO_FACES = {
  wide: {
    face: `font-family="'Arial Black', 'Helvetica Neue', Helvetica, Arial, sans-serif" font-weight="900"`,
    size: 50,
    letter: 0.8,
    upper: true,
  },
  condensed: {
    face: `font-family="Impact, 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif" font-weight="700"`,
    size: 70,
    letter: 0.44,
    upper: true,
  },
  serif: {
    face: `font-family="Didot, 'Bodoni 72', 'Playfair Display', Georgia, 'Times New Roman', serif" font-weight="700"`,
    size: 58,
    letter: 0.54,
    upper: false,
  },
} as const;

export type LogoFace = keyof typeof LOGO_FACES;

/**
 * A festival's logo for its website's header and footer: its mark, then its name on one line, on
 * nothing. The mark is `ink` with inner strokes of `paper`, the name `text`, set to a width
 * whatever the font the viewer has.
 */
export function siteLogo(
  name: string,
  mark: (ink: string, paper: string) => string,
  at: { ink: string; paper: string; text: string; face: LogoFace },
): Art {
  const face = LOGO_FACES[at.face];
  const words = face.upper ? name.toUpperCase() : name;
  const width = Math.round(words.length * face.size * face.letter);
  const h = 100;
  return svg(
    h + 14 + width,
    h,
    mark(at.ink, at.paper) +
      `<text x="${h + 14}" y="${Math.round(h / 2 + face.size * 0.36)}" textLength="${width}" lengthAdjust="spacingAndGlyphs" ${face.face} font-size="${face.size}" fill="${at.text}">${esc(words)}</text>`,
  );
}

/**
 * A brand's promo: 1200 × 360, the size the admin recommends, with the name, a line of text and
 * the mark inside the middle 1000 × 280 that every screen shows.
 */
export function brandPromo(name: string, line: string, brand: DBrand): Art {
  const w = 1200;
  const h = 360;
  const tint = brand.tint ?? "#f6f2ea";
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="${tint}"/>` +
      `<circle cx="960" cy="180" r="230" fill="${brand.color}" opacity=".1"/>` +
      mark(brand, 840, 60, 240) +
      wordmark(name, brand, { x: 120, y: 165, anchor: "start", size: 76, width: 660 }) +
      `<text x="120" y="${brand.wordmark?.length === 2 ? 270 : 232}" ${FONT} font-size="36" fill="#1c1c22" opacity=".8">${esc(line)}</text>`,
  );
}

/** An app's icon: a mark in `ink` in the middle of a square of `paper`, to its edges. */
export function appIcon(
  mark: (ink: string, paper: string) => string,
  ink: string,
  paper: string,
): Art {
  const s = 1024;
  return svg(
    s,
    s,
    `<rect width="${s}" height="${s}" fill="${paper}"/>` +
      `<g transform="translate(192 192) scale(6.4)">${mark(ink, paper)}</g>`,
  );
}

/**
 * An app's launch image: a mark in `ink` on nothing, for the launch screen's own colour `paper`.
 * It has no text: Android shows only the middle of it, in a circle.
 */
export function launchImage(
  mark: (ink: string, paper: string) => string,
  ink: string,
  paper: string,
): Art {
  const s = 1024;
  return svg(s, s, `<g transform="translate(112 112) scale(8)">${mark(ink, paper)}</g>`);
}

/**
 * A festival's logo for over a photo: its mark above its name in capitals, both from the left
 * edge as the texts under it are, in `ink`, on nothing. `paper` is the colour of the mark's inner
 * strokes. The name is set to a width, whatever the font the viewer has.
 */
export function heroLogo(
  name: string,
  mark: (ink: string, paper: string) => string,
  ink: string,
  paper: string,
): Art {
  const text = name.toUpperCase();
  const size = 96;
  const w = Math.min(960, Math.round(text.length * size * 0.74));
  const h = 330;
  return svg(
    w,
    h,
    `<g transform="scale(2)">${mark(ink, paper)}</g>` +
      `<text x="0" y="${h - 14}" textLength="${w}" lengthAdjust="spacingAndGlyphs" font-family="'Arial Black', 'Helvetica Neue', Helvetica, Arial, sans-serif" font-weight="900" font-size="${size}" fill="${ink}">${esc(text)}</text>`,
  );
}
