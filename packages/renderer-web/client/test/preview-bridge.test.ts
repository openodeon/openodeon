// @vitest-environment jsdom
import { Idiomorph } from "idiomorph";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isPreviewFrameMessage,
  PREVIEW_ESCAPE,
  PREVIEW_OPEN,
  PREVIEW_READY,
  PREVIEW_RENDER,
  PREVIEW_RENDER_ERROR,
  PREVIEW_RENDERED,
  PREVIEW_SCROLL,
  PREVIEW_REVEAL,
  PREVIEW_SELECT,
} from "../../src/preview-messages.ts";
import { initBridge, parentOrigin } from "../bridge.ts";
import { start } from "../enhance.ts";
import { ENHANCE_EVENT, RUNTIME_ATTR } from "../hooks.ts";
import { carryState, morphDocument, syncHead } from "../morph.ts";
import { linkTarget, targetAt } from "../preview.ts";
import { $, click, freshVisitor, golden, load, setLanguages } from "./page.ts";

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

describe("not framed", () => {
  it("does nothing: no listener, no message", () => {
    expect(window.parent).toBe(window);
    load(page(START));
    const listen = vi.spyOn(window, "addEventListener");
    const post = vi.spyOn(window, "postMessage");
    initBridge(window);
    send(
      { type: PREVIEW_RENDER, html: page({ ...START, title: "Changed" }), id: 1 },
      { source: window },
    );
    expect(document.title).toBe("Home");
    expect(listen).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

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

  it("says it is ready, once, to the origin its document came from", () => {
    expect(parentOrigin(window)).toBe(ORIGIN);
    expect(posted).toEqual([[{ type: PREVIEW_READY }, ORIGIN]]);
  });

  it("fills the empty document on the first render and keeps what preview.html brought", () => {
    render(page(START), 1);
    expect(messages()).toEqual([{ type: PREVIEW_RENDERED, id: 1 }]);
    expect(posted[0]?.[1]).toBe(ORIGIN);
    expect(document.title).toBe("Home");
    expect(document.getElementById("h")?.textContent).toBe("Old heading");
    expect(document.getElementById("own")?.hasAttribute(RUNTIME_ATTR)).toBe(true);
    expect(document.documentElement.classList.contains("js")).toBe(true);
    expect(enhanced).toHaveBeenCalledOnce();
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

  it("keeps an open menu, runtime state and runtime-added elements through the morph", () => {
    render(page(START), 1);
    const menu = $("#menu");
    click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    const panel = document.createElement("dialog");
    panel.setAttribute(RUNTIME_ATTR, "");
    document.body.append(panel);
    posted.length = 0;

    render(page({ ...START, body: START.body.replace("Second", "Deuxième") }), 8);

    expect(messages()).toEqual([{ type: PREVIEW_RENDERED, id: 8 }]);
    expect(document.body.textContent).toContain("Deuxième");
    expect($("#menu")).toBe(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    expect($("#nav").classList.contains("is-open")).toBe(true);
    expect(document.documentElement.classList.contains("nav-open")).toBe(true);
    expect(document.documentElement.classList.contains("js")).toBe(true);
    expect($("#main").hasAttribute("data-odeon-inert")).toBe(true);
    expect(panel.isConnected).toBe(true);
    // The menu still answers after the morph, without a second binding.
    click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-odeon-inert]")).toBeNull();
    expect($("#main").hasAttribute("class")).toBe(false);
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

  it("puts the scroll position back when the morph moved it", async () => {
    render(page(START), 1);
    let y = 480;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(((_x: number, top: number) => {
      y = top;
    }) as typeof window.scrollTo);
    const morph = Idiomorph.morph;
    vi.spyOn(Idiomorph, "morph").mockImplementation((...args) => {
      const out = morph(...args);
      y = 0;
      return out;
    });
    posted.length = 0;
    render(page({ ...START, title: "Scrolled" }), 9);
    expect(document.title).toBe("Scrolled");
    expect(scrollTo).toHaveBeenCalledWith(0, 480);
    expect(y).toBe(480);
    expect(messages()).toEqual([{ type: PREVIEW_RENDERED, id: 9 }]);
    // The second look, a frame later, leaves the position where it belongs.
    await new Promise((r) => requestAnimationFrame(r));
    expect(y).toBe(480);
  });

  it("opens another screen of the app at its top, and says how far a screen is scrolled", async () => {
    const screen = (id: string) =>
      page(START).replace('data-page="page"', `data-app-screen="${id}"`);
    render(screen("home"), 1);
    let y = 480;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
    vi.spyOn(window, "scrollTo").mockImplementation(((_x: number, top: number) => {
      y = top;
    }) as typeof window.scrollTo);
    posted.length = 0;
    // The same screen drawn again stays where it is.
    render(screen("home").replace("Old heading", "New heading"), 2);
    expect(y).toBe(480);
    expect(messages()).toEqual([
      { type: PREVIEW_SCROLL, y: 480 },
      { type: PREVIEW_RENDERED, id: 2 },
    ]);
    posted.length = 0;
    render(screen("lineup"), 3);
    expect(y).toBe(0);
    expect(messages()).toEqual([
      { type: PREVIEW_SCROLL, y: 0 },
      { type: PREVIEW_RENDERED, id: 3 },
    ]);
    // A scroll is told once a frame.
    await new Promise((r) => requestAnimationFrame(r));
    posted.length = 0;
    y = 300;
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));
    await new Promise((r) => requestAnimationFrame(r));
    expect(messages()).toEqual([{ type: PREVIEW_SCROLL, y: 300 }]);
    // Back to a page that is no app screen, for the tests after this one.
    vi.restoreAllMocks();
    render(page(START), 4);
  });

  it("answers odeon:render-error with the id when the morph fails", () => {
    render(page(START), 1);
    posted.length = 0;
    enhanced.mockClear();
    vi.spyOn(Idiomorph, "morph").mockImplementation(() => {
      throw new Error("boom");
    });
    render(page(START), 10);
    expect(posted).toEqual([[{ type: PREVIEW_RENDER_ERROR, id: 10, message: "boom" }, ORIGIN]]);
    expect(enhanced).not.toHaveBeenCalled();
  });

  it("morphs the shell's real documents: the menu and the language list survive an edit", () => {
    const article = golden("article.en");
    render(article, 20);
    const button = $("button[data-odeon-menu]");
    click(button);
    click($("button[data-odeon-submenu]"));
    $<HTMLDetailsElement>("details[data-odeon-languages]").open = true;
    posted.length = 0;

    render(article.replace("Practical information</span>", "Useful things</span>"), 21);

    expect(messages()).toEqual([{ type: PREVIEW_RENDERED, id: 21 }]);
    expect($("[data-odeon-back-label]").textContent).toBe("Useful things");
    expect($("button[data-odeon-menu]")).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect($("#site-nav").classList.contains("is-open")).toBe(true);
    expect($("button[data-odeon-submenu]").getAttribute("aria-expanded")).toBe("true");
    expect($<HTMLDetailsElement>("details[data-odeon-languages]").open).toBe(true);
    // A framed page never shows the language banner.
    expect($("[data-odeon-language-banner]").hidden).toBe(true);
    // Another document altogether: the 404 page.
    render(golden("not-found.en"), 22);
    expect(document.documentElement.getAttribute("data-page")).toBe("notFound");
    expect(document.querySelector("a[data-odeon-back]")).toBeNull();
    expect(messages()).toContainEqual({ type: PREVIEW_RENDERED, id: 22 });
  });

  it("tells the editor which block or region a click is in, the innermost block first", () => {
    render(page(START), 1);
    posted.length = 0;
    click($("#inner"));
    click($("#h"));
    click($("#menu"));
    click($("#foot"));
    click($("#outside"));
    expect(posted).toEqual([
      [{ type: PREVIEW_SELECT, blockId: "b1-inner" }, ORIGIN],
      [{ type: PREVIEW_SELECT, blockId: "b1" }, ORIGIN],
      [{ type: PREVIEW_SELECT, region: "header" }, ORIGIN],
      [{ type: PREVIEW_SELECT, region: "footer" }, ORIGIN],
    ]);
    expect(messages().every(isPreviewFrameMessage)).toBe(true);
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

  it("passes on an Escape the page had no use for, and keeps one that closed the menu", () => {
    render(page(START), 1);
    posted.length = 0;
    const escape = () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    escape();
    expect(messages()).toEqual([{ type: PREVIEW_ESCAPE }]);
    click($("#menu"));
    posted.length = 0;
    escape();
    expect(messages()).toEqual([]);
    expect($("#menu").getAttribute("aria-expanded")).toBe("false");
  });

  it("outlines what the editor reveals, one element at a time, through a morph", () => {
    render(page(START), 1);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    send({ type: PREVIEW_REVEAL, blockId: "b2" });
    expect($('[data-block-id="b2"]').hasAttribute("data-odeon-revealed")).toBe(true);
    expect(scroll).toHaveBeenCalledOnce();
    expect(document.head.querySelector(`style[${RUNTIME_ATTR}]`)?.textContent).toContain(
      "data-odeon-revealed",
    );

    render(page({ ...START, body: START.body.replace("Second", "Changed") }), 2);
    expect($('[data-block-id="b2"]').hasAttribute("data-odeon-revealed")).toBe(true);

    send({ type: PREVIEW_REVEAL, region: "footer" });
    expect(document.querySelectorAll("[data-odeon-revealed]")).toHaveLength(1);
    expect($('[data-odeon-region="footer"]').hasAttribute("data-odeon-revealed")).toBe(true);
    send({ type: PREVIEW_REVEAL, blockId: 'no"such' });
    expect(document.querySelector("[data-odeon-revealed]")).toBeNull();
    send({ type: PREVIEW_REVEAL, region: "sidebar" });
    send({ type: PREVIEW_REVEAL });
    expect(document.querySelector("[data-odeon-revealed]")).toBeNull();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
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

  it("syncHead puts the page's styles after the runtime's stylesheet, so a theme wins", () => {
    document.head.innerHTML =
      '<link rel="stylesheet" href="/site.css" data-odeon-runtime=""><script type="module" src="/preview.js" data-odeon-runtime=""></script>';
    const next = new DOMParser().parseFromString(
      '<html><head><title>T</title><link rel="stylesheet" href="/site.css"><style>:root{--text:#2a2a2a}</style></head></html>',
      "text/html",
    );
    syncHead(document.head, next.head);
    expect(Array.from(document.head.children, (c) => c.tagName)).toEqual([
      "LINK",
      "SCRIPT",
      "TITLE",
      "LINK",
      "STYLE",
    ]);
    // A second render keeps the order.
    syncHead(document.head, next.head);
    expect(document.head.lastElementChild?.textContent).toBe(":root{--text:#2a2a2a}");
  });

  it("carryState copies the runtime's state and nothing else", () => {
    const el = (html: string) => {
      const t = document.createElement("template");
      t.innerHTML = html;
      return t.content.firstElementChild as Element;
    };
    const live = el('<button aria-expanded="true" class="a is-open" data-x="1"></button>');
    const incoming = el('<button aria-expanded="false" class="b" data-x="2"></button>');
    carryState(live, incoming);
    expect(incoming.outerHTML).toBe(
      '<button aria-expanded="true" class="b is-open" data-x="2"></button>',
    );

    const closed = el("<details></details>");
    const open = el("<details open></details>");
    carryState(closed, open);
    expect(open.hasAttribute("open")).toBe(false);

    // `hidden` is not runtime state: what shows is written again by `enhance` after a morph.
    const shown = el("<p></p>");
    carryState(el("<p hidden></p>"), shown);
    expect(shown.hasAttribute("hidden")).toBe(false);

    // Another tag is another element: nothing is carried.
    const div = el('<div aria-expanded="false"></div>');
    carryState(live, div);
    expect(div.getAttribute("aria-expanded")).toBe("false");
  });

  it("morphDocument throws for a document without a window", () => {
    const detached = document.implementation.createHTMLDocument("x");
    expect(() => morphDocument(detached, "<p>")).toThrow();
  });
});

describe("preview helpers", () => {
  it("linkTarget sorts links into this document, a site path, or away", () => {
    const here = "https://admin.example/admin/assets/site/preview.html";
    expect(linkTarget(here, "#x")).toBe("same");
    expect(linkTarget(here, "/admin/assets/site/preview.html#x")).toBe("same");
    expect(linkTarget(here, "/")).toEqual({ path: "/", query: "" });
    expect(linkTarget(here, "/fr/")).toEqual({ path: "/fr/", query: "" });
    expect(linkTarget(here, "/programme?day=2027-07-10&tag=a#top")).toEqual({
      path: "/programme",
      query: "day=2027-07-10&tag=a",
    });
    expect(linkTarget(here, "https://admin.example/artists/nova")).toEqual({
      path: "/artists/nova",
      query: "",
    });
    expect(linkTarget(here, "https://example.com/")).toBe("away");
    expect(linkTarget(here, "//example.com/x")).toBe("away");
    expect(linkTarget(here, "mailto:a@example.org")).toBe("away");
    expect(linkTarget(here, "tel:+33123456789")).toBe("away");
    expect(linkTarget(here, "javascript:alert(1)")).toBe("away");
    expect(linkTarget(here, "/_/media/o/m/s")).toBe("away");
    expect(linkTarget(here, "http://[bad")).toBe("away");
    expect(linkTarget("about:srcdoc", "/x")).toBe("away");
  });

  it("targetAt finds the innermost block, then a region", () => {
    document.body.innerHTML =
      '<header data-odeon-region="header"><a id="a"></a></header><div data-odeon-region="aside"><i id="b"></i></div>' +
      '<section data-block-id="outer"><div data-block-id="inner"><i id="c"></i></div><i id="d"></i></section><i id="e"></i>';
    const at = (id: string) => targetAt(document.getElementById(id));
    expect(at("a")).toEqual({ region: "header" });
    expect(at("b")).toBeNull();
    expect(at("c")).toEqual({ blockId: "inner" });
    expect(at("d")).toEqual({ blockId: "outer" });
    expect(at("e")).toBeNull();
    expect(targetAt(null)).toBeNull();
    expect(targetAt(document)).toBeNull();
  });

  it("parentOrigin is the document's own origin, or * without one", () => {
    expect(
      parentOrigin({
        location: { href: "https://admin.example/admin/assets/site/preview.html" },
      } as Window),
    ).toBe("https://admin.example");
    expect(parentOrigin({ location: { href: "about:srcdoc" } } as Window)).toBe("*");
    expect(parentOrigin({ location: { href: "blob:https://admin.example/1" } } as Window)).toBe(
      "*",
    );
  });

  it("isPreviewFrameMessage accepts the frame's messages and nothing else", () => {
    expect(isPreviewFrameMessage({ type: PREVIEW_READY })).toBe(true);
    expect(isPreviewFrameMessage({ type: PREVIEW_RENDERED, id: 1 })).toBe(true);
    expect(isPreviewFrameMessage({ type: PREVIEW_RENDERED })).toBe(false);
    expect(isPreviewFrameMessage({ type: PREVIEW_SELECT, region: "header" })).toBe(true);
    expect(isPreviewFrameMessage({ type: PREVIEW_SELECT, region: "aside" })).toBe(false);
    expect(isPreviewFrameMessage({ type: PREVIEW_SELECT, blockId: "b", region: "header" })).toBe(
      false,
    );
    expect(isPreviewFrameMessage({ type: PREVIEW_OPEN, path: "/", query: "" })).toBe(true);
    expect(isPreviewFrameMessage({ type: PREVIEW_OPEN, path: "/" })).toBe(false);
    expect(isPreviewFrameMessage({ type: PREVIEW_RENDER, id: 1, html: "" })).toBe(false);
    expect(isPreviewFrameMessage("odeon:ready")).toBe(false);
  });
});
