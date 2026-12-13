/**
 * An image's ThumbHash: about 25 bytes that hold its proportions, its average colour and a few
 * low frequencies of its luminance, colour and transparency, which the apps draw while the image
 * loads. The format is Evan Wallace's (https://evanw.github.io/thumbhash/), encoded here from
 * the image sharp scales into 100 by 100 pixels.
 */
import sharp from "sharp";
import { MAX_PIXELS } from "./inspect.ts";

/** The longest side of the picture the hash is made from: the format's own limit. */
const SIDE = 100;

/** The ThumbHash of `w` by `h` pixels of straight RGBA, each side at most 100. */
export function rgbaToThumbHash(w: number, h: number, rgba: Uint8Array): Uint8Array {
  if (w < 1 || h < 1 || w > SIDE || h > SIDE) throw new Error("thumbhash: size out of range");
  const { PI, round, max, cos, abs } = Math;
  const n = w * h;

  let avgR = 0;
  let avgG = 0;
  let avgB = 0;
  let avgA = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const alpha = rgba[j + 3]! / 255;
    avgR += (alpha / 255) * rgba[j]!;
    avgG += (alpha / 255) * rgba[j + 1]!;
    avgB += (alpha / 255) * rgba[j + 2]!;
    avgA += alpha;
  }
  if (avgA) {
    avgR /= avgA;
    avgG /= avgA;
    avgB /= avgA;
  }

  const hasAlpha = avgA < n;
  // Fewer luminance terms when there is transparency to describe too.
  const lLimit = hasAlpha ? 5 : 7;
  const lx = max(1, round((lLimit * w) / max(w, h)));
  const ly = max(1, round((lLimit * h) / max(w, h)));
  const l = new Float64Array(n); // luminance
  const p = new Float64Array(n); // yellow - blue
  const q = new Float64Array(n); // red - green
  const a = new Float64Array(n); // alpha

  // RGBA to LPQA, over the average colour.
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const alpha = rgba[j + 3]! / 255;
    const r = avgR * (1 - alpha) + (alpha / 255) * rgba[j]!;
    const g = avgG * (1 - alpha) + (alpha / 255) * rgba[j + 1]!;
    const b = avgB * (1 - alpha) + (alpha / 255) * rgba[j + 2]!;
    l[i] = (r + g + b) / 3;
    p[i] = (r + g) / 2 - b;
    q[i] = r - g;
    a[i] = alpha;
  }

  // A channel's DCT: its constant term, its other terms scaled into 0..1, and that scale.
  const encode = (channel: Float64Array, nx: number, ny: number) => {
    let dc = 0;
    let scale = 0;
    const ac: number[] = [];
    const fx = new Float64Array(w);
    for (let cy = 0; cy < ny; cy++) {
      for (let cx = 0; cx * ny < nx * (ny - cy); cx++) {
        let f = 0;
        for (let x = 0; x < w; x++) fx[x] = cos((PI / w) * cx * (x + 0.5));
        for (let y = 0; y < h; y++) {
          const fy = cos((PI / h) * cy * (y + 0.5));
          for (let x = 0; x < w; x++) f += channel[x + y * w]! * fx[x]! * fy;
        }
        f /= n;
        if (cx || cy) {
          ac.push(f);
          scale = max(scale, abs(f));
        } else {
          dc = f;
        }
      }
    }
    if (scale) for (let i = 0; i < ac.length; i++) ac[i] = 0.5 + (0.5 / scale) * ac[i]!;
    return { dc, ac, scale };
  };
  const L = encode(l, max(3, lx), max(3, ly));
  const P = encode(p, 3, 3);
  const Q = encode(q, 3, 3);
  const A = hasAlpha ? encode(a, 5, 5) : null;

  const isLandscape = w > h;
  const header24 =
    round(63 * L.dc) |
    (round(31.5 + 31.5 * P.dc) << 6) |
    (round(31.5 + 31.5 * Q.dc) << 12) |
    (round(31 * L.scale) << 18) |
    ((hasAlpha ? 1 : 0) << 23);
  const header16 =
    (isLandscape ? ly : lx) |
    (round(63 * P.scale) << 3) |
    (round(63 * Q.scale) << 9) |
    ((isLandscape ? 1 : 0) << 15);
  const acs = A ? [L.ac, P.ac, Q.ac, A.ac] : [L.ac, P.ac, Q.ac];
  const acStart = A ? 6 : 5;
  const acCount = acs.reduce((sum, c) => sum + c.length, 0);
  const hash = new Uint8Array(acStart + Math.ceil(acCount / 2));
  hash[0] = header24 & 255;
  hash[1] = (header24 >> 8) & 255;
  hash[2] = header24 >> 16;
  hash[3] = header16 & 255;
  hash[4] = header16 >> 8;
  if (A) hash[5] = round(15 * A.dc) | (round(15 * A.scale) << 4);
  // The other terms, four bits each.
  let i = 0;
  for (const ac of acs) {
    for (const f of ac) {
      hash[acStart + (i >> 1)]! |= round(15 * f) << ((i & 1) << 2);
      i++;
    }
  }
  return hash;
}

/**
 * The ThumbHash of an image file in base64, as displayed (EXIF orientation applied; the first
 * frame of an animation; an SVG rasterised).
 */
export async function thumbhashOf(bytes: Uint8Array): Promise<string> {
  const { data, info } = await sharp(bytes, { limitInputPixels: MAX_PIXELS, animated: false })
    .rotate()
    .resize(SIDE, SIDE, { fit: "inside" })
    .ensureAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return Buffer.from(rgbaToThumbHash(info.width, info.height, data)).toString("base64");
}
