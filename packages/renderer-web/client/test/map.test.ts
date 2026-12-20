// @vitest-environment jsdom
// The map's hook in the runtime, over the home page of the
// fixture site, which holds a `places@1` map and a `map@1` block. jsdom has no WebGL: a test that
// wants the module imported stubs a canvas context.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetMap, enhance as map } from "../map.ts";
import { load, stateDocument } from "./page.ts";

const frames = () => Array.from(document.querySelectorAll<HTMLElement>("[data-odeon-map]"));
const MODULE = "/_/assets/map.abc.js";

let observers: { callback: IntersectionObserverCallback; observed: Element[] }[];
const see = () =>
  observers.forEach((o) =>
    o.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as never),
  );
const webgl = (on: boolean) =>
  vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation((() => (on ? {} : null)) as never);

beforeEach(() => {
  load(stateDocument("home"));
  forgetMap(document);
  for (const f of frames()) f.setAttribute("data-odeon-map-module", MODULE);
  observers = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observed: Element[] = [];
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback, observed: this.observed });
      }
      observe(el: Element) {
        this.observed.push(el);
      }
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the map hook", () => {
  it("hides the frames without WebGL and imports nothing: the lists are the page", () => {
    webgl(false);
    const importer = vi.fn();
    map(document, importer);
    expect(frames().every((f) => f.hidden)).toBe(true);
    expect(importer).not.toHaveBeenCalled();
  });

  it("imports the module once, when a map comes near the viewport, and hands it the page", async () => {
    webgl(true);
    const module = { enhance: vi.fn() };
    const importer = vi.fn(async () => module);
    map(document, importer);
    expect(importer).not.toHaveBeenCalled();
    expect(observers[0]!.observed).toEqual(frames());
    see();
    await vi.waitFor(() => expect(module.enhance).toHaveBeenCalledWith(document));
    expect(importer).toHaveBeenCalledWith(MODULE);
    // Enhancing again (the preview's morph) asks the module again, without a second import.
    map(document, importer);
    await vi.waitFor(() => expect(module.enhance).toHaveBeenCalledTimes(2));
    expect(importer).toHaveBeenCalledTimes(1);
  });
});
