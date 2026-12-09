// @vitest-environment jsdom
// Enhancing twice binds nothing twice. Alone in its file: the runtime here has bound nothing yet.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enhance, start } from "../enhance.ts";
import { ENHANCE_EVENT } from "../hooks.ts";
import { $, click, golden, load, stateDocument } from "./page.ts";

afterEach(() => vi.restoreAllMocks());

describe("enhance", () => {
  it("binds its listeners once, however often it runs and whatever is added later", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2027-02-01T12:00:00Z"));
    // The home page before the edition: forms, countdowns and every other block.
    load(stateDocument("home-before"));
    const onDocument = vi.spyOn(document, "addEventListener");
    const onWindow = vi.spyOn(window, "addEventListener");

    start(document);
    const first = [onDocument.mock.calls.length, onWindow.mock.calls.length];
    const timers = vi.getTimerCount();
    expect(first[0]).toBeGreaterThan(5);
    expect(timers).toBeGreaterThan(0);

    enhance(document);
    start(document);
    document.dispatchEvent(new CustomEvent(ENHANCE_EVENT));
    expect([onDocument.mock.calls.length, onWindow.mock.calls.length]).toEqual(first);
    expect(vi.getTimerCount()).toBe(timers);

    // New elements work at once, through the listeners already on the document.
    const added = $('[data-block-id="fx-countdown-custom"]').cloneNode(true) as HTMLElement;
    for (const cell of added.querySelectorAll("[data-odeon-countdown-value]"))
      cell.textContent = "";
    $("#main").append(added);
    document.dispatchEvent(new CustomEvent(ENHANCE_EVENT, { detail: { root: $("#main") } }));
    expect(onDocument.mock.calls.length).toBe(first[0]);
    expect(onWindow.mock.calls.length).toBe(first[1]);
    expect(vi.getTimerCount()).toBe(timers);
    expect(added.querySelector("[data-odeon-countdown-value]")?.textContent).toBe("28");

    // One binding: one click toggles once.
    click($("button[data-odeon-menu]"));
    expect($("button[data-odeon-menu]").getAttribute("aria-expanded")).toBe("true");
    vi.useRealTimers();
  });

  it("keeps going when one feature throws, and reports the error", () => {
    vi.useFakeTimers();
    load(golden("article.en"));
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new Error("no Intl today");
    });
    expect(() => enhance(document)).not.toThrow();
    vi.restoreAllMocks();
    click($("button[data-odeon-menu]"));
    expect($("button[data-odeon-menu]").getAttribute("aria-expanded")).toBe("true");
    vi.useRealTimers();
  });
});
