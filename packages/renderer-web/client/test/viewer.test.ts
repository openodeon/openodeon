// @vitest-environment jsdom
// The image block's viewer over the home page of the fixture site with its grid of images as a
// carousel of four (`home-carousel`), as the renderer writes it.
import { beforeEach, describe, expect, it } from "vitest";
import { enhance as viewer } from "../viewer.ts";
import { $, click, load, stateDocument } from "./page.ts";

const BLOCK = '[data-block-id="fx-image-grid"]';
const links = () =>
  Array.from(document.querySelectorAll<HTMLAnchorElement>(`${BLOCK} a[data-odeon-picture]`));
const dialog = () => $<HTMLDialogElement>(`${BLOCK} dialog[data-odeon-viewer]`);
const track = () => $(`${BLOCK} [data-odeon-viewer-track]`);
const position = () => $(`${BLOCK} [data-odeon-viewer-position]`);
const previous = () => $(`${BLOCK} button[data-odeon-viewer-previous]`);
const next = () => $(`${BLOCK} button[data-odeon-viewer-next]`);
const key = (name: string) => {
  const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  document.dispatchEvent(e);
  return e;
};

/** jsdom lays nothing out and scrolls nothing: each slide is a screen of 800, and a move lands. */
function layout() {
  const el = track();
  el.replaceChildren = ((...slides: HTMLElement[]) => {
    slides.forEach((slide, i) =>
      Object.defineProperty(slide, "offsetLeft", { value: i * 800, configurable: true }),
    );
    el.innerHTML = "";
    el.append(...slides);
  }) as typeof el.replaceChildren;
  el.scrollTo = ((o: ScrollToOptions) => {
    el.scrollLeft = o.left ?? 0;
    el.dispatchEvent(new Event("scroll"));
  }) as typeof el.scrollTo;
}

beforeEach(() => {
  load(stateDocument("home-carousel"));
  // jsdom has the element and not its methods. Closing tells, as a browser does.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  layout();
  viewer(document);
  viewer(document);
});

describe("image block's viewer", () => {
  it("is rendered closed and empty, each image a link to itself", () => {
    expect(links().length).toBe(4);
    expect(links()[0]?.getAttribute("href")).toMatch(/\/sig1\/w1280\.webp$/);
    expect(dialog().open).toBe(false);
    expect(track().children.length).toBe(0);
  });

  it("opens on the picture clicked, among the block's pictures", () => {
    expect(click(links()[2]!).defaultPrevented).toBe(true);
    expect(dialog().open).toBe(true);
    const slides = Array.from(track().querySelectorAll("img"));
    expect(slides.map((img) => img.src)).toEqual(links().map((a) => a.href));
    expect(slides[0]?.alt).toBe(links()[0]?.querySelector("img")?.alt);
    // The picture shown and the ones beside it are fetched, the others wait.
    expect(slides.map((img) => img.getAttribute("loading"))).toEqual(["lazy", null, null, null]);
    expect(track().scrollLeft).toBe(1600);
    expect([position().hidden, position().textContent]).toEqual([false, "3 of 4"]);
    expect([previous().hidden, next().hidden]).toEqual([false, false]);
  });

  it("steps with its buttons and the arrow keys, around at both ends", () => {
    click(links()[3]!);
    click(next());
    expect(position().textContent).toBe("1 of 4");
    click(previous());
    expect(position().textContent).toBe("4 of 4");
    expect(key("ArrowLeft").defaultPrevented).toBe(true);
    expect(position().textContent).toBe("3 of 4");
    key("ArrowRight");
    expect(position().textContent).toBe("4 of 4");
    expect(dialog().open).toBe(true);
  });

  it("follows a swipe: the position is the picture the row rests nearest", () => {
    click(links()[0]!);
    track().scrollLeft = 900;
    track().dispatchEvent(new Event("scroll"));
    expect(position().textContent).toBe("2 of 4");
  });

  it("closes on a click beside the picture, not on the picture, and lets go of its pictures", () => {
    click(links()[0]!);
    // A picture of 400 by 200 fitted in a screen of 800 by 800: 800 by 400, 200 from the top.
    const img = track().querySelector("img")!;
    Object.defineProperty(img, "naturalWidth", { value: 400 });
    Object.defineProperty(img, "naturalHeight", { value: 200 });
    img.getBoundingClientRect = () => new DOMRect(0, 0, 800, 800);
    click(img, { clientX: 20, clientY: 400 });
    expect(dialog().open).toBe(true);
    click(img, { clientX: 400, clientY: 100 });
    expect(dialog().open).toBe(false);
    expect(track().children.length).toBe(0);
    click(links()[1]!);
    click(dialog());
    expect(dialog().open).toBe(false);
  });

  it("shows one picture without a position or buttons", () => {
    for (const a of links().slice(1)) a.closest("figure")?.remove();
    click(links()[0]!);
    expect(dialog().open).toBe(true);
    expect([position().hidden, previous().hidden, next().hidden]).toEqual([true, true, true]);
  });

  it("leaves a modified click and the arrow keys of a closed viewer alone", () => {
    expect(click(links()[0]!, { metaKey: true }).defaultPrevented).toBe(false);
    expect(dialog().open).toBe(false);
    expect(key("ArrowRight").defaultPrevented).toBe(false);
  });
});
