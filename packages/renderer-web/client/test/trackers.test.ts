// @vitest-environment jsdom
// Consent and trackers over the home page of a site with Plausible, Google Analytics and a Meta
// Pixel (the `home-trackers` state): one that asks nothing, one of each category.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askedCategories,
  CONSENT_TTL_MS,
  granted,
  storeChoice,
  storedChoice,
  undecided,
} from "../consent.ts";
import { CONSENT_KEY } from "../hooks.ts";
import { isTicketLink } from "../ticket-click.ts";
import { startTrackers } from "../trackers.ts";
import { gtag } from "../vendors.ts";
import { $, click, freshVisitor, load, stateDocument } from "./page.ts";

type Win = Window & Record<string, unknown>;
const win = window as unknown as Win;
const NOW = Date.parse("2027-07-10T12:00:00Z");
const GLOBALS = ["dataLayer", "gtag", "fbq", "_fbq", "plausible", "_paq", "ttq", "snaptr", "rdt"];

const banner = () => $("[data-odeon-consent]");
const action = (name: string) => $(`[data-odeon-consent-action="${name}"]`);
const box = (category: string) =>
  $<HTMLInputElement>(`input[data-odeon-consent-category="${category}"]`);
/** The scripts the module added to the head, by address. */
const loaded = () =>
  Array.from(document.head.querySelectorAll<HTMLScriptElement>("script[src]"), (s) => s.src).filter(
    (src) => !src.includes("/_/assets/"),
  );
/** What Google's data layer holds, each `arguments` object as an array. */
const layer = (): unknown[][] =>
  ((win.dataLayer as unknown[] | undefined) ?? []).map((entry) =>
    typeof (entry as { length?: number }).length === "number"
      ? Array.from(entry as ArrayLike<unknown>)
      : [entry],
  );
const setGpc = (value: boolean | undefined) =>
  Object.defineProperty(navigator, "globalPrivacyControl", { value, configurable: true });
const start = () => startTrackers(document, () => NOW);

beforeEach(() => {
  freshVisitor();
  for (const name of GLOBALS) delete win[name];
  setGpc(undefined);
  load(stateDocument("home-trackers"));
});

afterEach(() => vi.restoreAllMocks());

describe("the choice", () => {
  it("is kept six months, and a broken or future one counts for nothing", () => {
    expect(storedChoice(NOW)).toEqual({});
    storeChoice({ analytics: true, marketing: false }, NOW);
    expect(storedChoice(NOW + CONSENT_TTL_MS)).toEqual({ analytics: true, marketing: false });
    expect(storedChoice(NOW + CONSENT_TTL_MS + 1)).toEqual({});
    expect(storedChoice(NOW - 1)).toEqual({});
    localStorage.setItem(CONSENT_KEY, "{not json");
    expect(storedChoice(NOW)).toEqual({});
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ v: 9, at: NOW, analytics: true }));
    expect(storedChoice(NOW)).toEqual({});
  });

  it("is off until turned on, and advertising stays off under Global Privacy Control", () => {
    expect(granted("analytics", {}, false)).toBe(false);
    expect(granted("analytics", { analytics: true }, true)).toBe(true);
    expect(granted("marketing", { marketing: true }, false)).toBe(true);
    expect(granted("marketing", { marketing: true }, true)).toBe(false);
    expect(askedCategories(["analytics", "marketing"], true)).toEqual(["analytics"]);
    expect(undecided(["analytics", "marketing"], { analytics: false })).toBe(true);
    expect(undecided(["analytics"], { analytics: false })).toBe(false);
  });
});

describe("gtag", () => {
  it("pushes the arguments object Google's library expects", () => {
    gtag(win)("config", "G-1");
    const entry = (win.dataLayer as unknown[])[0];
    expect(Object.prototype.toString.call(entry)).toBe("[object Arguments]");
  });
});

describe("isTicketLink", () => {
  const tickets = ["https://tickets.example/demo-2027", "https://festival.example/shop/"];
  it("is a link to a shop's host, and under its path when the shop is on this site", () => {
    const base = "https://festival.example/lineup";
    expect(isTicketLink("https://tickets.example/other", tickets, base)).toBe(true);
    expect(isTicketLink("/shop/pass", tickets, base)).toBe(true);
    expect(isTicketLink("/lineup", tickets, base)).toBe(false);
    expect(isTicketLink("https://evil.example/", tickets, base)).toBe(false);
    expect(isTicketLink("::", tickets, "not a url")).toBe(false);
  });
});

describe("a first visit", () => {
  it("loads only what asks for nothing, sets Google's consent to denied, and shows the banner", () => {
    expect(banner().hidden).toBe(true);
    start();
    expect(loaded()).toEqual(["https://plausible.io/js/script.js"]);
    expect(
      document.head.querySelector('script[src*="plausible"]')?.getAttribute("data-domain"),
    ).toBe("festival.example");
    expect(layer()).toEqual([
      [
        "consent",
        "default",
        {
          analytics_storage: "denied",
          ad_storage: "denied",
          ad_user_data: "denied",
          ad_personalization: "denied",
          wait_for_update: 500,
        },
      ],
    ]);
    expect(win.fbq).toBeUndefined();
    expect(banner().hidden).toBe(false);
    expect($("[data-odeon-consent-choices]").hidden).toBe(true);
    expect($("button[data-odeon-consent-open]").hidden).toBe(false);
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull();
  });

  it("accepting stores the choice, updates consent mode and starts every tracker once", () => {
    start();
    click(action("accept"));
    expect(banner().hidden).toBe(true);
    expect(storedChoice(NOW)).toEqual({ analytics: true, marketing: true });
    expect(loaded()).toEqual([
      "https://plausible.io/js/script.js",
      "https://www.googletagmanager.com/gtag/js?id=G-ABCD1234",
      "https://connect.facebook.net/en_US/fbevents.js",
    ]);
    const calls = layer();
    expect(calls[1]).toEqual([
      "consent",
      "update",
      {
        analytics_storage: "granted",
        ad_storage: "granted",
        ad_user_data: "granted",
        ad_personalization: "granted",
      },
    ]);
    expect(calls[2]?.[0]).toBe("js");
    expect(calls[3]).toEqual(["config", "G-ABCD1234"]);
    const fbq = win.fbq as unknown as { queue: unknown[][] };
    expect(fbq.queue).toEqual([
      ["init", "123456789012345"],
      ["track", "PageView"],
    ]);
  });

  it("refusing stores the choice and loads nothing more", () => {
    start();
    click(action("refuse"));
    expect(banner().hidden).toBe(true);
    expect(storedChoice(NOW)).toEqual({ analytics: false, marketing: false });
    expect(loaded()).toEqual(["https://plausible.io/js/script.js"]);
  });

  it("choosing opens the categories, unticked, and saves what is ticked", () => {
    start();
    click(action("choose"));
    expect($("[data-odeon-consent-choices]").hidden).toBe(false);
    expect(action("choose").hidden).toBe(true);
    expect(action("save").hidden).toBe(false);
    expect(box("analytics").checked).toBe(false);
    box("analytics").checked = true;
    click(action("save"));
    expect(storedChoice(NOW)).toEqual({ analytics: true, marketing: false });
    expect(loaded()).toEqual([
      "https://plausible.io/js/script.js",
      "https://www.googletagmanager.com/gtag/js?id=G-ABCD1234",
    ]);
    expect(win.fbq).toBeUndefined();
  });
});

describe("a later visit", () => {
  it("starts what was allowed without asking again", () => {
    storeChoice({ analytics: true, marketing: false }, NOW - 1000);
    start();
    expect(banner().hidden).toBe(true);
    expect(loaded()).toContain("https://www.googletagmanager.com/gtag/js?id=G-ABCD1234");
    expect(layer()[0]?.[2]).toMatchObject({ analytics_storage: "granted", ad_storage: "denied" });
    expect(win.fbq).toBeUndefined();
  });

  it("asks again once the choice is older than six months", () => {
    storeChoice({ analytics: true, marketing: true }, NOW - CONSENT_TTL_MS - 1);
    start();
    expect(banner().hidden).toBe(false);
    expect(loaded()).toEqual(["https://plausible.io/js/script.js"]);
  });

  it("reopens from the footer with the choice shown", () => {
    storeChoice({ analytics: true, marketing: false }, NOW - 1000);
    start();
    click($("button[data-odeon-consent-open]"));
    expect(banner().hidden).toBe(false);
    expect($("[data-odeon-consent-choices]").hidden).toBe(false);
    expect(box("analytics").checked).toBe(true);
    expect(box("marketing").checked).toBe(false);
  });
});

describe("Global Privacy Control", () => {
  it("never asks for advertising and never turns it on", () => {
    setGpc(true);
    storeChoice({ marketing: true }, NOW - 1000);
    start();
    expect(win.fbq).toBeUndefined();
    expect(banner().hidden).toBe(false);
    click(action("choose"));
    expect(box("marketing").closest("li")?.hidden).toBe(true);
    click(action("accept"));
    expect(storedChoice(NOW)).toEqual({ analytics: true, marketing: true });
    expect(win.fbq).toBeUndefined();
    expect(loaded()).toContain("https://www.googletagmanager.com/gtag/js?id=G-ABCD1234");
  });
});

describe("a ticket click", () => {
  it("is reported to what is loaded", () => {
    storeChoice({ analytics: true, marketing: true }, NOW - 1000);
    start();
    const plausible = vi.fn();
    win.plausible = plausible;
    const link = $('a[href^="https://tickets.example/demo-2027"]');
    click(link);
    expect(layer().at(-1)).toEqual([
      "event",
      "ticket_click",
      { link_url: link.getAttribute("href"), transport_type: "beacon" },
    ]);
    expect(layer()).toContainEqual([
      { event: "ticket_click", link_url: link.getAttribute("href") },
    ]);
    expect(plausible).toHaveBeenCalledWith("Ticket click", {
      props: { url: link.getAttribute("href") },
    });
    expect((win.fbq as unknown as { queue: unknown[][] }).queue.at(-1)?.[1]).toBe("TicketClick");
  });
});
