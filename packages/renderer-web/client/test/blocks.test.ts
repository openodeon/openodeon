// @vitest-environment jsdom
// The runtime over the home page of the fixture site, which holds every block: its golden
// documents (`test/golden/`) and the states the runtime acts on (`test/documents.ts`). A change of
// a block's markup that breaks the runtime fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enhance as back } from "../back.ts";
import { enhance as carousel } from "../carousel.ts";
import { enhance as countdown } from "../countdown.ts";
import { enhance } from "../enhance.ts";
import { collect, enhance as forms } from "../forms.ts";
import { FORM_KEY_PREFIX } from "../hooks.ts";
import { enhance as languages } from "../languages.ts";
import { enhance as menu } from "../menu.ts";
import { enhance as viewer } from "../viewer.ts";
import { $, click, freshVisitor, golden, load, setLanguages, stateDocument } from "./page.ts";

const FORM_ID = "f0a00000-0000-4000-8000-000000000001";
const DOCUMENTS: Record<string, () => string> = {
  "home.en": () => golden("home.en"),
  "home.de": () => golden("home.de"),
  "home.en-XA": () => golden("home.en-XA"),
  "home-before": () => stateDocument("home-before"),
  "home-carousel": () => stateDocument("home-carousel"),
  "home-error": () => stateDocument("home-error"),
  "home-sent": () => stateDocument("home-sent"),
  "article.en": () => golden("article.en"),
  "not-found.en": () => golden("not-found.en"),
};
const all = <E extends HTMLElement = HTMLElement>(selector: string) =>
  Array.from(document.querySelectorAll<E>(selector));

beforeEach(() => {
  freshVisitor();
  setLanguages("en-US", "en");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("every feature on every document", () => {
  for (const [name, html] of Object.entries(DOCUMENTS)) {
    it(`runs on ${name}, twice`, () => {
      vi.useFakeTimers();
      load(html());
      // `enhance` of the runtime reports a feature's error out of band: call each one here.
      for (const feature of [menu, languages, back, forms, carousel, viewer, countdown]) {
        expect(() => feature(document)).not.toThrow();
        expect(() => feature(document)).not.toThrow();
      }
    });
  }

  it("finds no inline script and no inline handler to trip the content security policy", () => {
    for (const render of Object.values(DOCUMENTS)) {
      const html = render();
      const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1] ?? "");
      // Data blocks only: a script that would run must come from a file.
      for (const attrs of scripts) expect(attrs).toMatch(/type="application\/(ld\+)?json"/);
      expect(html).not.toMatch(/\son[a-z]+="/);
      expect(html).not.toMatch(/href="javascript:/i);
    }
  });
});

describe("image block's carousel", () => {
  const previous = () => $("button[data-odeon-carousel-previous]");
  const next = () => $("button[data-odeon-carousel-next]");

  /** jsdom lays nothing out: give the row a width and its slides their offsets. */
  function layout(scrollWidth: number) {
    const track = $("[data-odeon-carousel-track]");
    Object.defineProperty(track, "scrollWidth", { value: scrollWidth, configurable: true });
    Object.defineProperty(track, "clientWidth", { value: 300, configurable: true });
    Array.from(track.children).forEach((slide, i) =>
      Object.defineProperty(slide, "offsetLeft", {
        value: 20 + i * 300,
        configurable: true,
      }),
    );
    const scrolled: number[] = [];
    track.scrollTo = ((o: ScrollToOptions) => {
      scrolled.push(o.left ?? 0);
      track.scrollLeft = o.left ?? 0;
    }) as typeof track.scrollTo;
    return scrolled;
  }

  it("is rendered with both buttons hidden, and shows them when there is something to scroll", () => {
    load(stateDocument("home-carousel"));
    expect($("[data-odeon-carousel-track]").children.length).toBe(4);
    expect([previous().hidden, next().hidden]).toEqual([true, true]);
    layout(640);
    carousel(document);
    expect([previous().hidden, next().hidden]).toEqual([false, false]);
  });

  it("steps through the slides and around", () => {
    load(stateDocument("home-carousel"));
    const scrolled = layout(1240);
    carousel(document);
    for (const button of [next(), next(), next(), next(), previous(), previous()]) click(button);
    expect(scrolled).toEqual([300, 600, 900, 0, 900, 600]);
  });

  it("keeps the buttons hidden when every slide fits, and follows a resize", () => {
    load(stateDocument("home-carousel"));
    layout(300);
    carousel(document);
    expect([previous().hidden, next().hidden]).toEqual([true, true]);
    layout(640);
    window.dispatchEvent(new Event("resize"));
    expect([previous().hidden, next().hidden]).toEqual([false, false]);
  });
});

describe("form block", () => {
  const CHALLENGE = "f0a00000-0000-4000-8000-000000000001.1800000000000.bm9uY2U.12.c2ln";
  const KEY = FORM_KEY_PREFIX + FORM_ID;
  const formsOnPage = () => all<HTMLFormElement>("form[data-odeon-form]");
  const control = <E extends HTMLElement = HTMLInputElement>(form: HTMLFormElement, name: string) =>
    form.elements.namedItem(name) as unknown as E;
  let posted: Record<string, string>[];

  beforeEach(() => {
    posted = [];
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
      this: HTMLFormElement,
    ) {
      posted.push(Object.fromEntries(new FormData(this)) as Record<string, string>);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ challenge: CHALLENGE, bits: 12 })),
    );
  });

  function fill(form: HTMLFormElement) {
    control(form, "name").value = "Ada";
    control(form, "email").value = "ada@example.org";
    form.querySelector<HTMLInputElement>('[name="topic"][value="press"]')!.checked = true;
    form.querySelector<HTMLInputElement>('[name="days"][value="sunday"]')!.checked = true;
    control<HTMLTextAreaElement>(form, "message").value = "Hello\nthere";
    control(form, "newsletter").checked = true;
    control(form, "_consent").checked = true;
  }

  it("parks the visitor's fields under the form's id, solves the challenge and posts", async () => {
    load(golden("home.en"));
    enhance(document);
    const [form] = formsOnPage();
    fill(form!);
    expect(collect(form!)).toEqual({
      name: "Ada",
      email: "ada@example.org",
      phone: "",
      topic: "press",
      tickets: "",
      days: ["sunday"],
      arrival: "",
      message: "Hello\nthere",
      newsletter: true,
      _step: 0,
    });
    // Enter on the first step continues; the post goes out from the last.
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(posted).toHaveLength(0);
    form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const button = form!.querySelector("button[type=submit]")!;
    expect(form!.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("Sending…");
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toEqual(collect(form!));
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(fetch).toHaveBeenCalledWith(`/_/forms/${FORM_ID}/challenge`, expect.anything());
    expect(posted[0]).toMatchObject({
      name: "Ada",
      _consent: "yes",
      _locale: "en",
      _next: "/",
      _hp: "",
      _pow: `${CHALLENGE}:5704`,
    });
  });

  it("puts the parked values back under the error summary, in each block of the form", () => {
    const stored = {
      name: "Ada",
      email: "ada@example",
      topic: "press",
      days: ["friday", "sunday"],
      newsletter: true,
    };
    sessionStorage.setItem(KEY, JSON.stringify(stored));
    load(stateDocument("home-error"), "/?error=contact&fields=email:email,_consent:consent");
    enhance(document);
    expect(formsOnPage()).toHaveLength(2);
    for (const form of formsOnPage()) {
      expect(collect(form)).toMatchObject(stored);
      // Consent is given anew with each post.
      expect(control(form, "_consent").checked).toBe(false);
      expect(control(form, "email").getAttribute("aria-invalid")).toBe("true");
      expect(form.hasAttribute("data-odeon-form-dirty")).toBe(true);
    }
    // The summary links to the controls the server refused.
    const summary = $("#form-contact-error");
    const targets = Array.from(summary.querySelectorAll("a"), (a) => a.getAttribute("href"));
    expect(targets).toEqual(["#form-contact-email", "#form-contact-consent"]);
    for (const target of targets) expect(document.querySelector(target!)).not.toBeNull();
  });

  it("drops the parked values where the success message stands", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ name: "Ada" }));
    load(stateDocument("home-sent"), "/?sent=contact");
    enhance(document);
    expect(formsOnPage()).toHaveLength(0);
    expect($("[data-odeon-form-sent]").getAttribute("data-odeon-form-sent")).toBe(FORM_ID);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe("card click areas", () => {
  it("are links in the markup, with nothing for the runtime to do", () => {
    load(golden("home.en"));
    const cards = all("[data-card]");
    expect(cards.length).toBeGreaterThan(10);
    const linked = cards.filter((card) => card.querySelector("[data-card-link]"));
    expect(linked.length).toBeGreaterThan(2);
    for (const card of linked) {
      const links = card.querySelectorAll("a[data-card-link][href]");
      // One link covers the card.
      expect(links).toHaveLength(1);
    }
    const before = document.body.innerHTML;
    enhance(document);
    // A click on the card's surface is the browser's to follow: the runtime does not take it.
    expect(click(linked[0]!).defaultPrevented).toBe(false);
    // The runtime wrote nothing into a card.
    const after = document.body.innerHTML;
    const cardHtml = (html: string) => html.match(/<[^>]+data-card=[^>]*>/g);
    expect(cardHtml(after)).toEqual(cardHtml(before));
  });
});
