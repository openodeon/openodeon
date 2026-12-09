/**
 * Carousel controls of the image block. The renderer ships a row that scrolls sideways and snaps,
 * with a previous and a next button that are `hidden`. The runtime shows them while there is
 * something to scroll and moves the row one slide at a time, around at both ends. The row stays
 * scrollable by touch, wheel and keyboard, with or without the runtime.
 */
import { all, closest, documentOf, motionAllowed, once, type Root } from "./dom.ts";
import { CAROUSEL, CAROUSEL_NEXT, CAROUSEL_PREVIOUS, CAROUSEL_TRACK } from "./hooks.ts";

/** The index one step from `i` in `dir`, wrapping at both ends. */
export function nextIndex(i: number, len: number, dir: 1 | -1): number {
  if (len <= 0) return 0;
  return (((i + dir) % len) + len) % len;
}

/** The index whose offset is nearest to `position`. */
export function nearestIndex(position: number, offsets: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < offsets.length; i++) {
    if (Math.abs((offsets[i] ?? 0) - position) < Math.abs((offsets[best] ?? 0) - position))
      best = i;
  }
  return best;
}

/**
 * Where a step from `position` lands: the next of the places the row can rest at. `offsets` are
 * the slides' distances from the first, `max` the furthest the row scrolls. Slides near the end
 * share the last resting place, so every step moves the row.
 */
export function nextStop(
  position: number,
  offsets: readonly number[],
  max: number,
  dir: 1 | -1,
): number {
  const stops = [...new Set(offsets.map((o) => Math.min(Math.max(o, 0), max)))].sort(
    (a, b) => a - b,
  );
  return stops[nextIndex(nearestIndex(position, stops), stops.length, dir)] ?? 0;
}

const track = (wrap: Element) => wrap.querySelector<HTMLElement>(CAROUSEL_TRACK);

function go(doc: Document, wrap: Element, dir: 1 | -1): void {
  const el = track(wrap);
  const slides = el ? (Array.from(el.children) as HTMLElement[]) : [];
  if (!el || !slides.length) return;
  // Distances from the first slide, so a padded row lands on its snap points.
  const first = slides[0]?.offsetLeft ?? 0;
  const offsets = slides.map((s) => s.offsetLeft - first);
  const left = nextStop(el.scrollLeft, offsets, el.scrollWidth - el.clientWidth, dir);
  el.scrollTo({ left, behavior: motionAllowed(doc) ? "smooth" : "auto" });
}

/** Shows the buttons of a carousel with something to scroll, and hides them otherwise. */
function settle(wrap: Element): void {
  const el = track(wrap);
  const idle = !el || el.scrollWidth <= el.clientWidth + 1;
  for (const b of all(wrap, `${CAROUSEL_PREVIOUS},${CAROUSEL_NEXT}`)) b.hidden = idle;
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  const carousels = all(doc, CAROUSEL);
  if (!carousels.length) return;
  if (once("carousel", doc)) {
    doc.addEventListener("click", (e) => {
      const button = closest(e.target, `${CAROUSEL_PREVIOUS},${CAROUSEL_NEXT}`);
      const wrap = button?.closest(CAROUSEL);
      if (button && wrap) go(doc, wrap, button.matches(CAROUSEL_PREVIOUS) ? -1 : 1);
    });
    const win = doc.defaultView;
    const settleAll = () => {
      for (const wrap of all(doc, CAROUSEL)) settle(wrap);
    };
    win?.addEventListener("resize", settleAll);
    // Images without a reserved size, and fonts, change what fits once they have loaded.
    win?.addEventListener("load", settleAll);
  }
  for (const wrap of carousels) settle(wrap);
}
