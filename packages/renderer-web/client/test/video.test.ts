// @vitest-environment jsdom
// The hero's video over the home page of the fixture site with a video in its library
// (the `home-video` state). jsdom plays nothing: `play` and `pause` are stubbed to do what a
// browser does to the element's state, and to fire the events the runtime listens for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enhance as video, videoWelcome } from "../video.ts";
import { $, click, load, stateDocument } from "./page.ts";

const film = () => $<HTMLVideoElement>("video[data-odeon-video]");
const button = () => $("button[data-odeon-video-toggle]");
const hero = () => film().closest("section")!;

let observers: { callback: IntersectionObserverCallback; target?: Element }[];
const see = (visible: boolean) =>
  observers.forEach((o) =>
    o.callback([{ isIntersecting: visible } as IntersectionObserverEntry], {} as never),
  );
const setConnection = (connection: object | undefined) =>
  Object.defineProperty(navigator, "connection", { value: connection, configurable: true });
const reducedMotion = (on: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: on && query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  }));

beforeEach(() => {
  load(stateDocument("home-video"));
  observers = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback });
      }
      observe() {}
      disconnect() {}
    },
  );
  reducedMotion(false);
  setConnection(undefined);
  const state = new WeakMap<object, boolean>();
  Object.defineProperty(HTMLMediaElement.prototype, "paused", {
    configurable: true,
    get() {
      return state.get(this) ?? true;
    },
  });
  HTMLMediaElement.prototype.play = function () {
    state.set(this, false);
    this.dispatchEvent(new Event("playing"));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function () {
    state.set(this, true);
    this.dispatchEvent(new Event("pause"));
  };
});

afterEach(() => vi.unstubAllGlobals());

describe("videoWelcome", () => {
  it("is no for less motion, for saving data and for a slow connection", () => {
    expect(videoWelcome(document)).toBe(true);
    reducedMotion(true);
    expect(videoWelcome(document)).toBe(false);
    reducedMotion(false);
    document.documentElement.setAttribute("data-motion", "off");
    expect(videoWelcome(document)).toBe(false);
    document.documentElement.setAttribute("data-motion", "full");
    setConnection({ saveData: true });
    expect(videoWelcome(document)).toBe(false);
    setConnection({ effectiveType: "slow-2g" });
    expect(videoWelcome(document)).toBe(false);
    setConnection({ effectiveType: "4g" });
    expect(videoWelcome(document)).toBe(true);
  });
});

describe("the hero's video", () => {
  it("plays once the hero is in view, fades in, and shows the button that pauses it", () => {
    video(document);
    expect(film().paused).toBe(true);
    see(true);
    expect(film().paused).toBe(false);
    expect(film().muted).toBe(true);
    expect(hero().hasAttribute("data-odeon-playing")).toBe(true);
    expect(button().hidden).toBe(false);
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(button().getAttribute("aria-label")).toBe("Pause the video");
  });

  it("pauses and resumes on the button, and stays paused when the hero comes back into view", () => {
    video(document);
    see(true);
    click(button());
    expect(film().paused).toBe(true);
    expect(hero().hasAttribute("data-odeon-playing")).toBe(false);
    expect(button().hidden).toBe(false);
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(button().getAttribute("aria-label")).toBe("Play the video");
    see(false);
    see(true);
    expect(film().paused).toBe(true);
    click(button());
    expect(film().paused).toBe(false);
  });

  it("pauses out of view and picks up again in view", () => {
    video(document);
    see(true);
    see(false);
    expect(film().paused).toBe(true);
    see(true);
    expect(film().paused).toBe(false);
  });

  it("stays a photo for a visitor who asked for less motion", () => {
    reducedMotion(true);
    video(document);
    expect(observers).toHaveLength(0);
    expect(film().paused).toBe(true);
    expect(button().hidden).toBe(true);
  });
});
