/**
 * The image block's pictures, full screen. Each image of the block is a link to itself, large
 * (`data-odeon-picture`). A plain click shows it in the `<dialog>` the block rendered, on black,
 * as the apps do on a tap: a row of one picture a page, made of the block's links, that scrolls
 * sideways and snaps, so a finger swipes from one to the next. The buttons and the arrow keys step
 * through them, around at both ends, and the position line says which one shows.
 *
 * The close button, Escape and a click beside the picture close it. A modified click, a browser
 * without `<dialog>` and a framed page follow the link, as a page without the runtime does.
 */
import { nearestIndex, nextIndex } from "./carousel.ts";
import {
  all,
  closest,
  documentOf,
  framed,
  isPlainClick,
  motionAllowed,
  once,
  type Root,
} from "./dom.ts";
import {
  LOCALE_ATTR,
  PICTURE_LINK,
  VIEWER,
  VIEWER_NEXT,
  VIEWER_POSITION_ATTR,
  VIEWER_PREVIOUS,
  VIEWER_TRACK,
} from "./hooks.ts";

const trackOf = (viewer: Element) => viewer.querySelector<HTMLElement>(VIEWER_TRACK);

/** The slides' distances from the first, which is where the row rests on each. */
function stops(track: HTMLElement): number[] {
  const slides = Array.from(track.children) as HTMLElement[];
  const first = slides[0]?.offsetLeft ?? 0;
  return slides.map((s) => s.offsetLeft - first);
}

/** Writes the position line and shows it and the buttons while there are several pictures. */
function settle(doc: Document, viewer: Element): void {
  const track = trackOf(viewer);
  if (!track) return;
  const offsets = stops(track);
  const alone = offsets.length < 2;
  for (const b of all(viewer, `${VIEWER_PREVIOUS},${VIEWER_NEXT}`)) b.hidden = alone;
  const at = nearestIndex(track.scrollLeft, offsets);
  // The picture shown and its neighbours are fetched, so a swipe meets a picture.
  for (const slide of Array.from(track.children).slice(Math.max(0, at - 1), at + 2))
    slide.querySelector("img")?.removeAttribute("loading");
  const line = viewer.querySelector<HTMLElement>(`[${VIEWER_POSITION_ATTR}]`);
  if (!line) return;
  line.hidden = alone;
  const html = doc.documentElement;
  let number = (n: number) => String(n);
  try {
    const format = new Intl.NumberFormat(html.getAttribute(LOCALE_ATTR) ?? html.lang);
    number = (n) => format.format(n);
  } catch {
    // A locale the browser does not know: plain digits.
  }
  const text = (line.getAttribute(VIEWER_POSITION_ATTR) ?? "")
    .replace("{index}", number(at + 1))
    .replace("{count}", number(offsets.length));
  // Said once per picture, not on every scroll event.
  if (line.textContent !== text) line.textContent = text;
}

/**
 * Whether a click landed on a picture itself. Its `<img>` is the whole screen and the picture is
 * fitted inside it, so the black beside the picture is the element's too.
 */
function onPicture(e: MouseEvent): boolean {
  const img = closest<HTMLImageElement>(e.target, "img");
  if (!img) return false;
  const box = img.getBoundingClientRect();
  const fit = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
  // A picture that has not loaded has no size: the click is on it.
  if (!Number.isFinite(fit) || fit <= 0) return true;
  const x = Math.abs(e.clientX - (box.left + box.width / 2));
  const y = Math.abs(e.clientY - (box.top + box.height / 2));
  return x <= (img.naturalWidth * fit) / 2 && y <= (img.naturalHeight * fit) / 2;
}

function show(viewer: Element, index: number, smooth: boolean): void {
  const track = trackOf(viewer);
  if (!track) return;
  track.scrollTo({ left: stops(track)[index] ?? 0, behavior: smooth ? "smooth" : "auto" });
}

function step(doc: Document, viewer: Element, dir: 1 | -1): void {
  const track = trackOf(viewer);
  if (!track) return;
  const offsets = stops(track);
  const at = nearestIndex(track.scrollLeft, offsets);
  show(viewer, nextIndex(at, offsets.length, dir), motionAllowed(doc));
}

function open(doc: Document, link: HTMLAnchorElement, viewer: HTMLDialogElement): void {
  const track = trackOf(viewer);
  const links = all<HTMLAnchorElement>(viewer.parentElement ?? doc, PICTURE_LINK);
  if (!track) return;
  track.replaceChildren(
    ...links.map((a) => {
      const slide = doc.createElement("div");
      const img = doc.createElement("img");
      img.alt = a.querySelector("img")?.alt ?? "";
      // Fetched when it is the picture shown or one beside it (`settle`).
      img.setAttribute("loading", "lazy");
      img.decoding = "async";
      img.src = a.href;
      slide.append(img);
      return slide;
    }),
  );
  viewer.showModal();
  show(viewer, Math.max(0, links.indexOf(link)), false);
  settle(doc, viewer);
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  if (!once("viewer", doc)) return;
  doc.addEventListener("click", (e) => {
    const viewer = closest<HTMLDialogElement>(e.target, VIEWER);
    if (viewer) {
      const button = closest(e.target, `${VIEWER_PREVIOUS},${VIEWER_NEXT}`);
      if (button) step(doc, viewer, button.matches(VIEWER_PREVIOUS) ? -1 : 1);
      // Beside the picture: the black around it, the bar, the dialog's own backdrop.
      else if (!closest(e.target, "button") && !onPicture(e)) viewer.close();
      return;
    }
    const link = closest<HTMLAnchorElement>(e.target, PICTURE_LINK);
    if (!link || !isPlainClick(e) || framed(doc)) return;
    const dialog = link.closest("[data-block-id]")?.querySelector<HTMLDialogElement>(VIEWER);
    if (!dialog || typeof dialog.showModal !== "function") return;
    e.preventDefault();
    open(doc, link, dialog);
  });
  doc.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const viewer = doc.querySelector(`${VIEWER}[open]`);
    if (!viewer) return;
    e.preventDefault();
    // The row runs from the inline start: the left arrow is the next picture when that is right.
    const rtl = doc.defaultView?.getComputedStyle(viewer).direction === "rtl";
    const forward = (e.key === "ArrowRight") !== rtl;
    step(doc, viewer, forward ? 1 : -1);
  });
  // Neither bubbles, so both are caught on their way down.
  doc.addEventListener(
    "scroll",
    (e) => {
      const viewer = closest(e.target, VIEWER);
      if (viewer && (e.target as Element).matches(VIEWER_TRACK)) settle(doc, viewer);
    },
    true,
  );
  doc.addEventListener(
    "close",
    (e) => {
      const viewer = e.target as HTMLDialogElement;
      // Pictures still on their way are no longer wanted. The event comes a task after the close:
      // a viewer opened again meanwhile keeps its pictures.
      if (viewer.matches?.(VIEWER) && !viewer.open) trackOf(viewer)?.replaceChildren();
    },
    true,
  );
}
