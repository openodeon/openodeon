/**
 * The built-in map icons as the map draws them, read from the same SDF sprite (`map-assets.ts`):
 * the disc in a colour with the glyph cut out of it in white. The sprite holds distances, not
 * colours, so each icon is painted once on a canvas: inside the disc, a distance past the edge
 * (alpha 192) is the disc, under it the glyph. `glyph` paints the glyph alone, in the element's
 * text colour, filling the size: a picker of 23 icons reads by their shapes, not by 23 discs.
 */
import { cn } from "@openodeon/ui";
import { useEffect, useRef, useState } from "react";
import assets from "virtual:odeon-map-assets";

interface SpriteEntry {
  x: number;
  y: number;
  width: number;
  height: number;
}

let sprite: Promise<{ image: ImageData; index: Record<string, SpriteEntry> } | null> | null = null;

/** The 2x sprite's pixels and index, read once. */
function loadSprite() {
  sprite ??= (async () => {
    try {
      const [index, image] = await Promise.all([
        fetch(`${assets.sprite}@2x.json`).then(
          (r) => r.json() as Promise<Record<string, SpriteEntry>>,
        ),
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `${assets.sprite}@2x.png`;
        }),
      ]);
      const c = document.createElement("canvas");
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(image, 0, 0);
      return { image: ctx.getImageData(0, 0, c.width, c.height), index };
    } catch {
      return null;
    }
  })();
  return sprite;
}

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** `rgb(r, g, b)` or `rgba(...)` as the browser computes a colour, else null. */
const computed = (css: string): [number, number, number] | null => {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(css);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
const smooth = (a: number, lo: number, hi: number) =>
  Math.max(0, Math.min(1, (a - lo) / (hi - lo)));

/** The disc's radius in the 2x sprite: the badge (32 logical px), its edge antialiased over a pixel. */
const RADIUS = 32;
/** How much of the disc's width the glyph alone is cropped to. */
const GLYPH_SHARE = 0.68;

/** Paints `name` on `canvas`, `size` CSS pixels: a disc in `color`, or the glyph alone. */
async function paint(
  canvas: HTMLCanvasElement,
  name: string,
  color: string,
  size: number,
  glyph: boolean,
) {
  const s = await loadSprite();
  const e = s?.index[name];
  const ctx = canvas.getContext("2d");
  if (!s || !e || !ctx) return false;
  const [r, g, b] = glyph
    ? (computed(getComputedStyle(canvas).color) ?? [0, 0, 0])
    : rgb(/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#2563eb");
  const cx = e.width / 2;
  const cy = e.height / 2;
  // The glyph alone is cropped to the middle of the disc, so it fills the canvas.
  const side = glyph ? Math.round(2 * RADIUS * GLYPH_SHARE) : e.width;
  const sideY = glyph ? side : e.height;
  const x0 = Math.round(cx - side / 2);
  const y0 = Math.round(cy - sideY / 2);
  const out = ctx.createImageData(side, sideY);
  for (let y = 0; y < sideY; y++) {
    for (let x = 0; x < side; x++) {
      const sx = x + x0;
      const sy = y + y0;
      const a = s.image.data[((e.y + sy) * s.image.width + e.x + sx) * 4 + 3]!;
      const inDisc = smooth(RADIUS + 0.5 - Math.hypot(sx + 0.5 - cx, sy + 0.5 - cy), 0, 1);
      const fill = smooth(a, 176, 208);
      const o = (y * side + x) * 4;
      if (glyph) {
        // The glyph is where the disc is cut: its pixels in the text colour, the rest clear.
        out.data[o] = r;
        out.data[o + 1] = g;
        out.data[o + 2] = b;
        out.data[o + 3] = Math.round(255 * inDisc * (1 - fill));
      } else {
        // The disc where the field says inside, white where the glyph cuts it.
        out.data[o] = Math.round(r * fill + 255 * (1 - fill));
        out.data[o + 1] = Math.round(g * fill + 255 * (1 - fill));
        out.data[o + 2] = Math.round(b * fill + 255 * (1 - fill));
        out.data[o + 3] = Math.round(255 * inDisc);
      }
    }
  }
  canvas.width = side;
  canvas.height = sideY;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  ctx.putImageData(out, 0, 0);
  return true;
}

/** One built-in icon as the map draws it. Decorative: its name is said by what holds it. */
export function SpriteIcon({
  name,
  color = "#2563eb",
  size = 24,
  glyph = false,
  className,
}: {
  name: string;
  color?: string;
  size?: number;
  /** The glyph alone, in the text colour (`className` sets it), without its disc. */
  glyph?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ok, setOk] = useState(true);
  useEffect(() => {
    let live = true;
    if (ref.current)
      void paint(ref.current, name, color, size, glyph).then((done) => live && setOk(done));
    return () => {
      live = false;
    };
  }, [name, color, size, glyph]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      width={0}
      height={0}
      style={{ width: size, height: size }}
      className={cn("shrink-0", !glyph && "rounded-full", !ok && "bg-muted", className)}
    />
  );
}
