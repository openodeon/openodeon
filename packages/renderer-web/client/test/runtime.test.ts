// @vitest-environment jsdom
// The runtime against the shell's real markup (a golden document of the renderer's tests).
// `blocks.test.ts` runs it over the home page, which holds every block.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberPage } from "../back.ts";
import { enhance } from "../enhance.ts";
import { LANGUAGE_KEY, PAGE_KEY } from "../hooks.ts";
import { readAlternates } from "../languages.ts";
import { $, click, denyStorage, freshVisitor, golden, load, setLanguages } from "./page.ts";

const ARTICLE = golden("article.en");
const PAGE = "/practical-info/lineup-announced";

beforeEach(() => {
  freshVisitor();
  setLanguages("en-US", "en");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("menu", () => {
  const button = () => $("button[data-odeon-menu]");
  const nav = () => $("#site-nav");

  it("opens and closes from the button, and marks the page", () => {
    load(ARTICLE, PAGE);
    enhance(document);
    click(button());
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(nav().classList.contains("is-open")).toBe(true);
    expect(document.documentElement.classList.contains("nav-open")).toBe(true);
    // The page outside the header cannot be reached while the menu covers it.
    expect($("#main").hasAttribute("data-odeon-inert")).toBe(true);
    expect($('[data-odeon-region="header"]').hasAttribute("data-odeon-inert")).toBe(false);

    click(button());
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(nav().classList.contains("is-open")).toBe(false);
    expect(document.documentElement.classList.contains("nav-open")).toBe(false);
    expect(document.querySelector("[data-odeon-inert]")).toBeNull();
  });

  it("closes on Escape with focus back on the button, on a click outside and on a link in the menu", () => {
    load(ARTICLE, PAGE);
    enhance(document);
    click(button());
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.body.dispatchEvent(escape);
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button());
    expect(escape.defaultPrevented).toBe(true);

    click(button());
    click($("#main"));
    expect(button().getAttribute("aria-expanded")).toBe("false");

    click(button());
    click(nav().querySelector("a"));
    expect(button().getAttribute("aria-expanded")).toBe("false");
  });

  it("leaves an Escape it has no use for alone", () => {
    load(ARTICLE, PAGE);
    enhance(document);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.body.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
  });

  it("opens one submenu at a time and closes it on Escape before the menu", () => {
    load(ARTICLE, PAGE);
    const extra =
      '<li><button type="button" aria-expanded="false" aria-controls="x" data-odeon-submenu>X</button><ul id="x"></ul></li>';
    nav().querySelector("ul")!.insertAdjacentHTML("beforeend", extra);
    enhance(document);
    const [first, second] = Array.from(
      document.querySelectorAll<HTMLElement>("button[data-odeon-submenu]"),
    );
    click(button());
    click(first!);
    expect(first!.getAttribute("aria-expanded")).toBe("true");
    click(second!);
    expect([first!.getAttribute("aria-expanded"), second!.getAttribute("aria-expanded")]).toEqual([
      "false",
      "true",
    ]);
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(second!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(second);
    expect(button().getAttribute("aria-expanded")).toBe("true");
  });

  it("closes the language list on a click elsewhere", () => {
    load(ARTICLE, PAGE);
    enhance(document);
    const details = $<HTMLDetailsElement>("details[data-odeon-languages]");
    details.open = true;
    click(details.querySelector("ul"));
    expect(details.open).toBe(true);
    click($("#main"));
    expect(details.open).toBe(false);
  });
});

describe("language banner", () => {
  const banner = () => $("[data-odeon-language-banner]");

  it("reads the alternates the shell embeds", () => {
    load(ARTICLE, PAGE);
    expect(readAlternates(document)).toEqual({
      locale: "en",
      alternates: [
        {
          locale: "fr",
          href: "/fr/infos-pratiques/programmation-annoncee",
          text: "Cette page existe en Français.",
          action: "Voir en Français",
          dismiss: "Fermer",
        },
      ],
    });
  });

  it("stays hidden when the page's language suits the visitor", () => {
    load(ARTICLE, PAGE);
    setLanguages("en-GB", "fr");
    enhance(document);
    expect(banner().hidden).toBe(true);
  });

  it("offers a better language in that language, by base language too", () => {
    load(ARTICLE, PAGE);
    setLanguages("fr-CA", "en");
    enhance(document);
    expect(banner().hidden).toBe(false);
    expect(banner().getAttribute("lang")).toBe("fr");
    expect($("[data-odeon-language-text]").textContent).toBe("Cette page existe en Français.");
    const link = $("a[data-odeon-language-link]");
    expect(link.textContent).toBe("Voir en Français");
    expect(link.getAttribute("href")).toBe("/fr/infos-pratiques/programmation-annoncee");
    expect(link.getAttribute("hreflang")).toBe("fr");
    expect($("button[data-odeon-language-dismiss]").textContent).toBe("Fermer");
    // Nothing redirects and no cookie is set.
    expect(location.pathname).toBe(PAGE);
    expect(document.cookie).toBe("");
  });

  it("remembers a dismissal", () => {
    load(ARTICLE, PAGE);
    setLanguages("fr");
    enhance(document);
    click($("button[data-odeon-language-dismiss]"));
    expect(banner().hidden).toBe(true);
    expect(JSON.parse(localStorage.getItem(LANGUAGE_KEY)!)).toEqual({ dismissed: true });
    load(ARTICLE, PAGE);
    enhance(document);
    expect(banner().hidden).toBe(true);
  });

  it("takes a language picked in the switcher over the browser's list", () => {
    load(ARTICLE, PAGE);
    setLanguages("fr");
    enhance(document);
    expect(banner().hidden).toBe(false);
    const english = $('details[data-odeon-languages] a[data-odeon-locale="en"]');
    click(english);
    expect(JSON.parse(localStorage.getItem(LANGUAGE_KEY)!)).toEqual({ choice: "en" });
    load(ARTICLE, PAGE);
    enhance(document);
    expect(banner().hidden).toBe(true);
  });

  it("offers the picked language on a page in another one", () => {
    load(ARTICLE, PAGE);
    localStorage.setItem(LANGUAGE_KEY, JSON.stringify({ choice: "fr" }));
    enhance(document);
    expect(banner().hidden).toBe(false);
    click($("a[data-odeon-language-link]"));
    expect(JSON.parse(localStorage.getItem(LANGUAGE_KEY)!)).toEqual({ choice: "fr" });
  });

  it("stays hidden for an alternate that came without its texts, and without alternates", () => {
    load(ARTICLE, PAGE);
    setLanguages("fr");
    $("#odeon-alternates").textContent = JSON.stringify({
      locale: "en",
      alternates: [{ locale: "fr", href: "/fr/" }],
    });
    enhance(document);
    expect(banner().hidden).toBe(true);
    $("#odeon-alternates").textContent = "{not json";
    enhance(document);
    expect(banner().hidden).toBe(true);
  });
});

describe("storage that throws", () => {
  let allow: () => void;
  beforeEach(() => {
    allow = denyStorage();
  });
  afterEach(() => allow());

  it("runs every feature, and holds a choice for the life of the page", () => {
    expect(() => localStorage).toThrow();
    load(ARTICLE, PAGE);
    setLanguages("fr");
    expect(() => enhance(document)).not.toThrow();
    expect(() => rememberPage(document)).not.toThrow();
    const banner = $("[data-odeon-language-banner]");
    expect(banner.hidden).toBe(false);
    click($("button[data-odeon-menu]"));
    expect($("button[data-odeon-menu]").getAttribute("aria-expanded")).toBe("true");
    click($("button[data-odeon-language-dismiss]"));
    expect(banner.hidden).toBe(true);
    // The preview morph brings the hidden banner back and enhances again: it stays dismissed.
    enhance(document);
    expect(banner.hidden).toBe(true);
  });

  it("also when the storage exists and each call throws", () => {
    allow();
    const denied = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(denied);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(denied);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(denied);
    load(ARTICLE, PAGE);
    setLanguages("fr");
    expect(() => enhance(document)).not.toThrow();
    click($("button[data-odeon-language-dismiss]"));
    enhance(document);
    expect($("[data-odeon-language-banner]").hidden).toBe(true);
  });
});

describe("back link", () => {
  const referrer = (value: string) =>
    Object.defineProperty(document, "referrer", { value, configurable: true });
  afterEach(() => referrer(""));

  it("keeps the listing page for a visitor from elsewhere", () => {
    load(ARTICLE, PAGE);
    referrer("https://search.example/");
    enhance(document);
    expect($("a[data-odeon-back]").getAttribute("href")).toBe("/");
    expect($("[data-odeon-back-label]").textContent).toBe("Practical information");
  });

  it("points at the page the visitor came from, named by its remembered title, and steps back in history", () => {
    const from = `${location.origin}/programme?day=2027-07-10`;
    load("<body><h1> Programme </h1></body>", "/programme?day=2027-07-10");
    rememberPage(document);
    expect(JSON.parse(sessionStorage.getItem(PAGE_KEY)!)).toEqual({
      url: from,
      title: "Programme",
    });

    load(ARTICLE, PAGE);
    referrer(from);
    enhance(document);
    const link = $<HTMLAnchorElement>("a[data-odeon-back]");
    expect(link.href).toBe(from);
    expect($("[data-odeon-back-label]").textContent).toBe("Programme");
    const back = vi.spyOn(history, "back").mockImplementation(() => {});
    vi.spyOn(history, "length", "get").mockReturnValue(3);
    expect(click(link).defaultPrevented).toBe(true);
    expect(back).toHaveBeenCalledOnce();
    // A click meant for a new tab follows the link.
    expect(click(link, { metaKey: true }).defaultPrevented).toBe(false);
  });
});
