// @vitest-environment jsdom
// The map's hook in the runtime and the map module's pure helpers, over the home page of the
// fixture site, which holds a `places@1` map and a `map@1` block. jsdom has no WebGL: a test that
// wants the module imported stubs a canvas context.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetMap, enhance as map } from "../map.ts";
import { absolute, readStyleUrls, rewritten, withFeature } from "../map/urls.ts";
import { golden, load } from "./page.ts";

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
  load(golden("home.en"));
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

  it("hides the frames when the page names no module", () => {
    webgl(true);
    for (const f of frames()) f.removeAttribute("data-odeon-map-module");
    map(document, vi.fn());
    expect(frames().every((f) => f.hidden)).toBe(true);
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

  it("imports at once when the address selects a feature", async () => {
    webgl(true);
    history.replaceState(null, "", "/?feature=x");
    const module = { enhance: vi.fn() };
    map(document, async () => module);
    await vi.waitFor(() => expect(module.enhance).toHaveBeenCalled());
  });

  it("hides the frames when the module fails to load", async () => {
    webgl(true);
    history.replaceState(null, "", "/?feature=x");
    map(document, () => Promise.reject(new Error("offline")));
    await vi.waitFor(() => expect(frames().every((f) => f.hidden)).toBe(true));
  });
});

describe("the map module's helpers", () => {
  it("makes a root-relative URL absolute and keeps its placeholders", () => {
    expect(absolute("/_/assets/map/v/glyphs/{fontstack}/{range}.pbf", "https://s.example/x")).toBe(
      "https://s.example/_/assets/map/v/glyphs/{fontstack}/{range}.pbf",
    );
    expect(absolute("https://other/x", "https://s.example/")).toBe("https://other/x");
    expect(rewritten("/_/media/o/m/s/w2048.webp", [["/_/media/", "/v1/media-files/"]])).toBe(
      "/v1/media-files/o/m/s/w2048.webp",
    );
  });

  it("reads a style's files from this page: rewritten, absolute, glyphs through their protocol", () => {
    const style = readStyleUrls(
      {
        version: 8,
        glyphs: "/_/assets/map/v/glyphs/{fontstack}/{range}.pbf",
        sprite: "/_/assets/map/v/sprite/sprite",
        sources: {
          basemap: { type: "vector", url: "pmtiles:///_/map/org/t.pmtiles" },
          "overlay-a": {
            type: "image",
            url: "/_/media/o/m/s/w2048.webp",
            coordinates: [
              [0, 1],
              [1, 1],
              [1, 0],
              [0, 0],
            ],
          },
        },
        layers: [],
      },
      {
        base: "https://admin.example/admin/preview.html",
        rewrite: [
          ["/_/assets/", "/admin/assets/site/"],
          ["/_/map/", "/v1/map-tiles/"],
        ],
        glyphs: (u) => `odeon-glyphs://${u}`,
      },
    );
    expect(style.sprite).toBe("https://admin.example/admin/assets/site/map/v/sprite/sprite");
    expect(style.glyphs).toBe(
      "odeon-glyphs://https://admin.example/admin/assets/site/map/v/glyphs/{fontstack}/{range}.pbf",
    );
    expect(style.sources.basemap).toMatchObject({
      url: "pmtiles://https://admin.example/v1/map-tiles/org/t.pmtiles",
    });
    expect(style.sources["overlay-a"]).toMatchObject({
      url: "https://admin.example/_/media/o/m/s/w2048.webp",
    });
  });

  it("writes the selection into the address and takes it out", () => {
    expect(withFeature("https://s.example/plan?day=x#top", "f1")).toBe(
      "https://s.example/plan?day=x&feature=f1#top",
    );
    expect(withFeature("https://s.example/plan?feature=f1", null)).toBe("https://s.example/plan");
  });
});
