// @vitest-environment jsdom
// The quick view over two documents of the renderer's tests: the home page of the fixture site
// once participants have detail pages (the `home-quick` state), and the page of Les Étoiles
// as the site would serve it (`participant-quick`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enhance as quick } from "../quick.ts";
import { $, click, load, stateDocument } from "./page.ts";

const page = stateDocument("participant-quick");

const BLOCK = '[data-block-id="fx-lineup-default"]';
const link = () => $<HTMLAnchorElement>(`${BLOCK} a[data-odeon-quick]`);
const dialog = () => $<HTMLDialogElement>(`${BLOCK} dialog[data-odeon-quick-dialog]`);
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r));
};
/** A step in history lands a task later, and what it sets off after that. */
const travelled = async () => {
  await new Promise((r) => setTimeout(r, 20));
  await settle();
};
let fetched: string[];
let answer: () => Response;
// One document for the whole file, so one binding: it follows through this.
const followed: string[] = [];

beforeEach(() => {
  load(stateDocument("home-quick"));
  // jsdom has the element and not its methods. Closing tells, as a browser does.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  fetched = [];
  answer = () => new Response(page, { status: 200, headers: { "content-type": "text/html" } });
  vi.stubGlobal("fetch", (url: string) => {
    fetched.push(String(url));
    return Promise.resolve(answer());
  });
  followed.length = 0;
  quick(document, (url) => followed.push(url));
});

afterEach(() => vi.unstubAllGlobals());

describe("quick view", () => {
  it("shows the page's detail in the block's dialog on a plain click", async () => {
    expect(click(link()).defaultPrevented).toBe(true);
    await settle();
    expect(fetched).toEqual([`${location.origin}/artists/les-etoiles`]);
    expect(dialog().open).toBe(true);
    // The name keeps its look and is no second h1 of the document.
    expect(dialog().querySelector("[data-odeon-quick-body] h2.display")?.textContent).toBe(
      "Les Étoiles",
    );
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(dialog().querySelector("a[data-odeon-quick-open]")?.getAttribute("href")).toBe(
      "/artists/les-etoiles",
    );
    expect(link().hasAttribute("aria-busy")).toBe(false);

    // A click on the backdrop closes it, and the page is fetched once.
    click(dialog());
    expect(dialog().open).toBe(false);
    await travelled();
    click(link());
    await settle();
    expect(fetched).toHaveLength(1);
    expect(dialog().open).toBe(true);
    dialog().close();
    await travelled();
  });

  it("takes the page's address while open, and Back closes it", async () => {
    click(link());
    await settle();
    expect(location.pathname).toBe("/artists/les-etoiles");
    const entries = history.length;
    history.back();
    await travelled();
    expect(dialog().open).toBe(false);
    expect(location.pathname).toBe("/");
    expect(followed).toEqual([]);

    // Forward to the entry shows the panel again, without another entry.
    history.forward();
    await travelled();
    expect(dialog().open).toBe(true);
    expect(location.pathname).toBe("/artists/les-etoiles");
    expect(history.length).toBe(entries);
    history.back();
    await travelled();
  });

  it("steps back when it is closed, so opening again and again stacks nothing", async () => {
    let entries = 0;
    for (let i = 0; i < 3; i++) {
      click(link());
      await settle();
      expect(location.pathname).toBe("/artists/les-etoiles");
      // One entry over the page's, the first time and every time after.
      entries ||= history.length;
      expect(history.length).toBe(entries);
      // The close button and Escape end in `close`, as the backdrop does.
      dialog().close();
      await travelled();
      expect(location.pathname).toBe("/");
    }
    expect(dialog().open).toBe(false);
  });

  it("leaves a modified click to the browser", () => {
    expect(click(link(), { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(fetched).toEqual([]);
  });

  it("follows the link when the page cannot be shown", async () => {
    answer = () => new Response("gone", { status: 404 });
    // Another participant, so nothing is remembered from the tests above.
    link().setAttribute("href", "/artists/nobody");
    click(link());
    await settle();
    expect(dialog().open).toBe(false);
    expect(followed).toEqual([`${location.origin}/artists/nobody`]);
  });
});
