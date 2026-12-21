// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PREVIEW_OPEN,
  PREVIEW_RENDER,
  PREVIEW_RENDERED,
  PREVIEW_SELECT,
} from "../../src/preview-messages.ts";
import { initBridge } from "../bridge.ts";
import { start } from "../enhance.ts";
import { ENHANCE_EVENT } from "../hooks.ts";
import { syncHead } from "../morph.ts";
import { $, click, freshVisitor, load, setLanguages } from "./page.ts";

const ORIGIN = location.origin;
const CSS_LINK = '<link rel="stylesheet" href="data:text/css,.b{}">';

const page = (o: { title: string; body: string; description?: string; lang?: string }) =>
  `<!doctype html><html lang="${o.lang ?? "en"}" data-page="page"><head><meta charset="utf-8"><title>${o.title}</title>` +
  `<meta name="description" content="${o.description ?? "d"}">${CSS_LINK}<style>.a{color:red}</style></head>` +
  `<body>${o.body}</body></html>`;

const START = {
  title: "Home",
  body: [
    '<header data-odeon-region="header"><button id="menu" data-odeon-menu aria-expanded="false" aria-controls="nav">Menu</button><nav id="nav"></nav></header>',
    '<main id="main"><section data-block-id="b1"><h2 id="h">Old heading</h2><input id="field"><div data-block-id="b1-inner"><p id="inner">in</p></div></section>',
    '<section data-block-id="b2"><p>Second</p></section></main>',
    '<footer data-odeon-region="footer"><p id="foot">f</p></footer><p id="outside">o</p>',
  ].join(""),
};

/** The editor's window, as the frame sees it. */
const posted: [unknown, string][] = [];
const parent = { postMessage: (m: unknown, origin: string) => void posted.push([m, origin]) };
const messages = () => posted.map(([m]) => m);

function send(data: unknown, from: { source?: unknown; origin?: string } = {}): void {
  const event = new MessageEvent("message", { data, origin: from.origin ?? ORIGIN });
  Object.defineProperty(event, "source", { value: "source" in from ? from.source : parent });
  window.dispatchEvent(event);
}
const render = (html: string, id: number) => send({ type: PREVIEW_RENDER, html, id });

describe("framed", () => {
  const enhanced = vi.fn();

  beforeAll(() => {
    Object.defineProperty(window, "parent", { value: parent, configurable: true });
    // As `preview.html`: its own stylesheet link in the head, an empty body.
    load(
      '<html><head><link rel="stylesheet" href="/admin/assets/site/site.css" id="own"></head><body></body></html>',
    );
    start(document);
    document.addEventListener(ENHANCE_EVENT, enhanced);
    initBridge(window);
    initBridge(window);
  });
  beforeEach(() => {
    freshVisitor();
    setLanguages("en");
  });
  afterEach(() => {
    posted.length = 0;
    enhanced.mockClear();
    vi.restoreAllMocks();
  });

  it("ignores messages from anyone but the parent, from another origin, and malformed ones", () => {
    render(page(START), 1);
    posted.length = 0;
    enhanced.mockClear();
    const changed = { type: PREVIEW_RENDER, html: page({ ...START, title: "Changed" }), id: 2 };
    send(changed, { source: window });
    send(changed, { source: {} });
    send(changed, { source: null });
    send(changed, { origin: "https://evil.example" });
    send(changed, { origin: "null" });
    send({ type: PREVIEW_RENDER, html: 42, id: 3 });
    send({ type: PREVIEW_RENDER, html: "<p>", id: "3" });
    send({ type: "other:render", html: page(START), id: 4 });
    send("odeon:render");
    send(null);
    expect(document.title).toBe("Home");
    expect(posted).toEqual([]);
    expect(enhanced).not.toHaveBeenCalled();
  });

  it("updates the html attributes, the head and the body in place, then enhances and answers", () => {
    render(page(START), 1);
    posted.length = 0;
    enhanced.mockClear();
    const stylesheet = document.head.querySelector('link[href^="data:"]');
    const style = document.head.querySelector("style:not([data-odeon-runtime])");
    const section = $('[data-block-id="b1"]');
    const field = $<HTMLInputElement>("#field");
    field.focus();
    field.value = "typed";

    render(
      page({
        title: "About",
        description: "new",
        lang: "fr",
        body: START.body.replace("Old heading", "New heading"),
      }),
      7,
    );

    expect(posted).toEqual([[{ type: PREVIEW_RENDERED, id: 7 }, ORIGIN]]);
    expect(document.title).toBe("About");
    expect(document.documentElement.getAttribute("lang")).toBe("fr");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      "new",
    );
    // Unchanged head nodes are the very same elements: no stylesheet reload, no flash.
    expect(document.head.querySelector('link[href^="data:"]')).toBe(stylesheet);
    expect(document.head.querySelector("style:not([data-odeon-runtime])")).toBe(style);
    expect(document.head.querySelectorAll("title")).toHaveLength(1);
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    // The body is morphed: same elements, new text, focus kept.
    expect($("#h").textContent).toBe("New heading");
    expect($('[data-block-id="b1"]')).toBe(section);
    expect(document.activeElement).toBe(field);
    expect(enhanced).toHaveBeenCalledOnce();
  });

  it("keeps what was answered in a form through the morph, and takes the rest of it", () => {
    const form = (send: string) =>
      page({
        title: "Form",
        body:
          '<form data-odeon-form="f"><input name="who"><textarea name="why"></textarea>' +
          '<select name="topic"><option value="">Choose…</option><option value="press">Press</option></select>' +
          '<input type="checkbox" name="news" value="yes"><input type="radio" name="size" value="s">' +
          `<input type="radio" name="size" value="l"><input type="hidden" name="_next" value="/${send}">` +
          `<button>${send}</button></form><input id="search" name="q">`,
      });
    render(form("Send"), 1);
    const field = <T extends HTMLElement>(selector: string) => $(selector) as T;
    field<HTMLInputElement>('[name="who"]').value = "Ada";
    field<HTMLTextAreaElement>('[name="why"]').value = "Because";
    field<HTMLSelectElement>('[name="topic"]').value = "press";
    field<HTMLInputElement>('[name="news"]').checked = true;
    field<HTMLInputElement>('[value="l"]').checked = true;
    field<HTMLInputElement>("#search").value = "typed outside a form";

    render(form("Go"), 2);

    expect(messages().at(-1)).toEqual({ type: PREVIEW_RENDERED, id: 2 });
    expect($("button").textContent).toBe("Go");
    expect(field<HTMLInputElement>('[name="who"]').value).toBe("Ada");
    expect(field<HTMLTextAreaElement>('[name="why"]').value).toBe("Because");
    expect(field<HTMLSelectElement>('[name="topic"]').value).toBe("press");
    expect(field<HTMLInputElement>('[name="news"]').checked).toBe(true);
    expect(field<HTMLInputElement>('[value="l"]').checked).toBe(true);
    expect(field<HTMLInputElement>('[value="s"]').checked).toBe(false);
    // The handler's own field is the page's, and so is a control outside the runtime's forms.
    expect(field<HTMLInputElement>('[name="_next"]').value).toBe("/Go");
    expect(field<HTMLInputElement>("#search").value).toBe("");
  });

  it("morphs a form whose own attributes change when one of its fields is called name", () => {
    const form = (step: string) =>
      page({
        title: "Form",
        body: `<form data-odeon-form="f" data-step="${step}"><input name="name"><button>Send</button></form>`,
      });
    render(form("1"), 1);
    const field = $('[name="name"]') as HTMLInputElement;
    field.value = "Ada";
    // What a browser does and jsdom does not: the form's `name` is its control of that name.
    Object.defineProperty($("form"), "name", { value: field });

    render(form("2"), 2);

    expect(messages().at(-1)).toEqual({ type: PREVIEW_RENDERED, id: 2 });
    expect($("form").getAttribute("data-step")).toBe("2");
    expect(($('[name="name"]') as HTMLInputElement).value).toBe("Ada");
  });

  it("keeps links from navigating the frame and reports a site path to the editor", () => {
    const body = [
      '<section data-block-id="b1"><a id="page" href="/fr/programme?day=2027-07-10#top">p</a></section>',
      '<a id="ext" href="https://example.com/">e</a><a id="mail" href="mailto:a@example.org">m</a>',
      '<a id="anchor" href="#main">a</a><a id="handled" href="/programme">h</a><a id="asset" href="/_/media/o/m/s">i</a>',
      '<form id="form" action="/_/forms/f" method="post"></form>',
    ].join("");
    render(page({ title: "Links", body }), 1);
    posted.length = 0;
    $("#handled").addEventListener("click", (e) => e.preventDefault());
    const followed = (id: string) => !click($(`#${id}`)).defaultPrevented;
    expect(["page", "ext", "mail", "asset", "handled"].map(followed)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(followed("anchor")).toBe(true);
    expect(messages()).toEqual([
      { type: PREVIEW_SELECT, blockId: "b1" },
      { type: PREVIEW_OPEN, path: "/fr/programme", query: "day=2027-07-10" },
    ]);
    const middle = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
    $("#ext").dispatchEvent(middle);
    expect(middle.defaultPrevented).toBe(true);
    expect($("#form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))).toBe(
      false,
    );
  });
});

describe("morph pieces", () => {
  it("syncHead keeps equal children, replaces changed ones, and never takes a script that runs", () => {
    const next = new DOMParser().parseFromString(
      '<html><head><title>T</title><meta name="a" content="2"><script type="module" src="/_/assets/site.js"></script>' +
        '<script type="application/ld+json">{"@type":"Event"}</script><style>.x{}</style></head></html>',
      "text/html",
    );
    document.head.innerHTML =
      '<title>T</title><meta name="a" content="1"><style>.x{}</style><link rel="canonical" href="/old">';
    const [title, style] = [
      document.head.querySelector("title"),
      document.head.querySelector("style"),
    ];
    syncHead(document.head, next.head);
    expect(document.head.querySelector("title")).toBe(title);
    expect(document.head.querySelector("style")).toBe(style);
    expect(document.head.querySelector("meta")?.getAttribute("content")).toBe("2");
    expect(document.head.querySelector("link")).toBeNull();
    expect(document.head.querySelector("script[src]")).toBeNull();
    expect(
      document.head.querySelector('script[type="application/ld+json"]')?.textContent,
    ).toContain("Event");
    expect(Array.from(document.head.children, (c) => c.tagName)).toEqual([
      "TITLE",
      "META",
      "SCRIPT",
      "STYLE",
    ]);
  });
});
