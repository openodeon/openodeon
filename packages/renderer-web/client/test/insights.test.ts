// @vitest-environment jsdom
// The site's own page counters over the home page of a site that measures
// (the `home-insights` state): what the module sends, and that it keeps nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HIT_PATH, INSIGHTS, MAP, PARTNER_ATTR, PROMO_ATTR, PROMO_SLOT_ATTR } from "../hooks.ts";
import { beacon, IMPRESSION_MS, referrerOf, startInsights, VISIBLE_RATIO } from "../insights.ts";
import { $, click, freshVisitor, load, stateDocument } from "./page.ts";

const PAGE = "9a9e0000-0000-4000-8000-000000000001";
const PARTNER = "ba470000-0000-4000-8000-000000000001";

/** An IntersectionObserver the test drives: `show(el, ratio)` reports an element's visibility. */
class FakeObserver {
  static all: FakeObserver[] = [];
  readonly targets = new Set<Element>();
  readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeObserver.all.push(this);
  }
  observe(el: Element) {
    this.targets.add(el);
  }
  unobserve(el: Element) {
    this.targets.delete(el);
  }
  disconnect() {
    this.targets.clear();
  }
}
function show(el: Element, ratio: number) {
  for (const o of FakeObserver.all) {
    if (!o.targets.has(el)) continue;
    o.callback(
      [
        {
          target: el,
          isIntersecting: ratio > 0,
          intersectionRatio: ratio,
        } as IntersectionObserverEntry,
      ],
      o as unknown as IntersectionObserver,
    );
  }
}

let sent: Record<string, unknown>[] = [];
const stops: (() => void)[] = [];
const start = () => {
  stops.push(startInsights(document, (body) => sent.push(JSON.parse(body))));
};
/** An image as the browser has it: loaded (with its width), still loading, or failed. */
function imageState(img: HTMLImageElement, state: "loaded" | "loading" | "failed") {
  Object.defineProperty(img, "complete", { value: state !== "loading", configurable: true });
  Object.defineProperty(img, "naturalWidth", {
    value: state === "loaded" ? 1200 : 0,
    configurable: true,
  });
}

const setReferrer = (value: string) =>
  Object.defineProperty(document, "referrer", { value, configurable: true });
const setWebdriver = (value: boolean) =>
  Object.defineProperty(navigator, "webdriver", { value, configurable: true });

beforeEach(() => {
  vi.useFakeTimers();
  freshVisitor();
  sent = [];
  FakeObserver.all = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  setReferrer("");
  setWebdriver(false);
  load(stateDocument("home-insights"));
  // jsdom loads no image: the page's are loaded unless a test says otherwise.
  for (const img of document.images) imageState(img, "loaded");
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the page view", () => {
  it("is sent once, with the page's id and the path the data block names", () => {
    start();
    expect(sent).toEqual([{ v: 1, m: "page_view", k: "page", id: PAGE, path: "/" }]);
  });

  it("sends the data block's path, never the address bar's query or fragment", () => {
    history.replaceState(null, "", "/fr/artistes/nina?ref=x#bio");
    $(INSIGHTS).textContent = JSON.stringify({
      page: PAGE,
      path: "/fr/artistes/nina",
      tickets: [],
    });
    start();
    expect(sent[0]).toMatchObject({ path: "/fr/artistes/nina" });
    expect(JSON.stringify(sent)).not.toContain("ref=x");
  });

  it("names the entity of a detail page", () => {
    const block = $(INSIGHTS);
    block.textContent = JSON.stringify({
      page: PAGE,
      view: { k: "participant", id: "abc" },
      tickets: [],
    });
    start();
    expect(sent[0]).toMatchObject({ view: { k: "participant", id: "abc" } });
  });

  it("names the referring host, never the address, and not this site", () => {
    setReferrer("https://News.Example.org:8443/story?id=4");
    start();
    expect(sent[0]).toMatchObject({ ref: { k: "host", id: "news.example.org" } });
    expect(referrerOf(location, `${location.origin}/programme`)).toBeUndefined();
    expect(referrerOf(location, "not a url")).toBeUndefined();
  });

  it("prefers the page's utm_source", () => {
    history.replaceState(null, "", "/?utm_source=newsletter&utm_medium=mail");
    setReferrer("https://mail.example/");
    start();
    expect(sent[0]).toMatchObject({ ref: { k: "utm", id: "newsletter" } });
  });

  it("is not sent by a browser a program drives, nor by a page without the data block", () => {
    setWebdriver(true);
    start();
    expect(sent).toEqual([]);
    setWebdriver(false);
    $(INSIGHTS).remove();
    start();
    expect(sent).toEqual([]);
  });
});

describe("impressions", () => {
  const logo = () => document.querySelector(`[${PARTNER_ATTR}="${PARTNER}"]`)!;

  it("count a logo half visible for one second, once per page view", () => {
    start();
    show(logo(), VISIBLE_RATIO);
    vi.advanceTimersByTime(IMPRESSION_MS - 1);
    expect(sent.filter((h) => h.m === "impression")).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent.filter((h) => h.m === "impression")).toEqual([
      { v: 1, m: "impression", k: "partner", id: PARTNER },
    ]);
    // The same partner's other logo, and the same logo again: nothing more.
    for (const el of document.querySelectorAll(`[${PARTNER_ATTR}="${PARTNER}"]`)) {
      show(el, 0);
      show(el, 1);
    }
    vi.advanceTimersByTime(IMPRESSION_MS * 2);
    expect(sent.filter((h) => h.m === "impression")).toHaveLength(1);
  });

  it("wait for the logo's image, as a promo's", () => {
    start();
    const img = logo().querySelector("img");
    expect(img).not.toBeNull();
    imageState(img!, "failed");
    show(logo(), 1);
    vi.advanceTimersByTime(IMPRESSION_MS * 2);
    expect(sent.filter((h) => h.m === "impression")).toEqual([]);
  });

  it("need the second without a break, and more than a sliver", () => {
    start();
    show(logo(), 0.3);
    vi.advanceTimersByTime(IMPRESSION_MS * 2);
    show(logo(), 0.6);
    vi.advanceTimersByTime(IMPRESSION_MS / 2);
    show(logo(), 0.2);
    vi.advanceTimersByTime(IMPRESSION_MS);
    expect(sent.filter((h) => h.m === "impression")).toEqual([]);
  });
});

describe("promos", () => {
  // The fixture's promo, shown by both promo blocks of the page and by its lineups.
  const PROMO = "9b0a0000-0000-4000-8000-000000000001";
  const figures = (slot: string) =>
    Array.from(
      document.querySelectorAll(`[${PROMO_ATTR}="${PROMO}"][${PROMO_SLOT_ATTR}="${slot}"]`),
    );
  const impressions = () => sent.filter((h) => h.m === "impression" && h.k !== "partner");

  it("count one half visible for one second, under the promo and under its slot", () => {
    start();
    const [block, second] = figures("block");
    show(block!, VISIBLE_RATIO);
    vi.advanceTimersByTime(IMPRESSION_MS - 1);
    expect(impressions()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(impressions()).toEqual([
      { v: 1, m: "impression", k: "promo", id: PROMO },
      { v: 1, m: "impression", k: "promo_slot", id: `${PROMO}:block` },
    ]);
    // The other block of the same slot, and the first again: once per page view and slot.
    show(second!, 1);
    show(block!, 0);
    show(block!, 1);
    vi.advanceTimersByTime(IMPRESSION_MS * 2);
    expect(impressions()).toHaveLength(2);
    // The same promo in another slot counts there.
    show(figures("lineup")[0]!, 1);
    vi.advanceTimersByTime(IMPRESSION_MS);
    expect(impressions().slice(2)).toEqual([
      { v: 1, m: "impression", k: "promo", id: PROMO },
      { v: 1, m: "impression", k: "promo_slot", id: `${PROMO}:lineup` },
    ]);
  });

  it("need the second without a break, the tab in view", () => {
    start();
    const [block] = figures("block");
    show(block!, 0.4);
    vi.advanceTimersByTime(IMPRESSION_MS * 2);
    show(block!, 0.5);
    vi.advanceTimersByTime(IMPRESSION_MS / 2);
    show(block!, 0);
    vi.advanceTimersByTime(IMPRESSION_MS);
    show(block!, 1);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(IMPRESSION_MS * 2);
    expect(impressions()).toEqual([]);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(IMPRESSION_MS);
    expect(impressions()).toHaveLength(2);
  });

  it("count from when the image has loaded, and never for one that failed", () => {
    start();
    const [block] = figures("block");
    const img = block!.querySelector("img")!;
    imageState(img, "loading");
    show(block!, 1);
    vi.advanceTimersByTime(IMPRESSION_MS * 3);
    expect(impressions()).toEqual([]);
    imageState(img, "loaded");
    img.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(IMPRESSION_MS - 1);
    expect(impressions()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(impressions()).toHaveLength(2);

    const [lineup] = figures("lineup");
    const broken = lineup!.querySelector("img")!;
    imageState(broken, "loading");
    show(lineup!, 1);
    imageState(broken, "failed");
    broken.dispatchEvent(new Event("error"));
    show(lineup!, 0);
    show(lineup!, 1);
    vi.advanceTimersByTime(IMPRESSION_MS * 3);
    expect(impressions()).toHaveLength(2);
  });

  it("count a tap on the promo under both kinds", () => {
    start();
    click(figures("lineup")[0]!.querySelector("a"));
    expect(sent.filter((h) => h.m === "click")).toEqual([
      { v: 1, m: "click", k: "promo", id: PROMO },
      { v: 1, m: "click", k: "promo_slot", id: `${PROMO}:lineup` },
    ]);
  });
});

describe("clicks", () => {
  it("count a partner's link, middle clicks included, and not other links", () => {
    start();
    const link = document.querySelector<HTMLAnchorElement>(`[${PARTNER_ATTR}] a[href]`)!;
    click(link);
    link.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    link.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    click(document.querySelector("header a[href]"));
    const clicks = sent.filter((h) => h.m === "click");
    expect(clicks).toHaveLength(2);
    expect(clicks[0]).toEqual({
      v: 1,
      m: "click",
      k: "partner",
      id: link.closest(`[${PARTNER_ATTR}]`)!.getAttribute(PARTNER_ATTR),
    });
  });

  it("count a click to a ticket shop as a ticket click", () => {
    start();
    const a = document.createElement("a");
    a.href = "https://widget.weezevent.com/ticket/E123456?lang=en";
    document.body.append(a);
    click(a);
    expect(sent.filter((h) => h.m === "ticket_click")).toEqual([{ v: 1, m: "ticket_click" }]);
  });
});

describe("the map", () => {
  it("counts once, when a frame is half visible", () => {
    start();
    const [first, second] = document.querySelectorAll(MAP);
    show(first!, 0.2);
    expect(sent.filter((h) => h.m === "map_open")).toEqual([]);
    show(first!, 0.5);
    show(second!, 1);
    expect(sent.filter((h) => h.m === "map_open")).toEqual([{ v: 1, m: "map_open" }]);
  });
});

describe("sending", () => {
  it("posts to the site's own origin, by beacon or else by a fetch that outlives the page", () => {
    const sendBeacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });
    beacon(window, "{}");
    expect(sendBeacon).toHaveBeenCalledWith(HIT_PATH, "{}");
    sendBeacon.mockReturnValue(false);
    const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", fetch);
    beacon(window, "{}");
    expect(fetch).toHaveBeenCalledWith(HIT_PATH, expect.objectContaining({ keepalive: true }));
  });
});

describe("what the module keeps", () => {
  it("is nothing: it reads and writes no storage and no cookie", () => {
    setReferrer("https://news.example/");
    start();
    click(document.querySelector(`[${PARTNER_ATTR}] a[href]`));
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    const source = readFileSync(join(import.meta.dirname, "../insights.ts"), "utf8");
    for (const word of [
      "document.cookie",
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "storage.ts",
    ]) {
      expect(source, word).not.toContain(word);
    }
  });
});
