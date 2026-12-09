// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { previousPage } from "../back.ts";
import { nearestIndex, nextIndex, nextStop } from "../carousel.ts";
import { countdownParts } from "../countdown.ts";
import { isPlainClick, quoted } from "../dom.ts";
import { betterLocale } from "../languages.ts";
import { load } from "./page.ts";

describe("betterLocale", () => {
  it("takes the first preference that matches, exact tag before base language", () => {
    expect(betterLocale(["fr"], "en", ["fr", "de"])).toBe("fr");
    expect(betterLocale(["fr-CA", "en"], "en", ["fr"])).toBe("fr");
    expect(betterLocale(["pt-BR"], "en", ["pt", "pt-BR"])).toBe("pt-BR");
    expect(betterLocale(["pt-PT"], "en", ["pt-BR"])).toBe("pt-BR");
    expect(betterLocale(["DE-at"], "en", ["de-AT", "de"])).toBe("de-AT");
  });
  it("suggests nothing when the page's locale is the match, or nothing matches", () => {
    expect(betterLocale(["en-GB", "fr"], "en", ["fr"])).toBeNull();
    expect(betterLocale(["en"], "en", ["fr"])).toBeNull();
    expect(betterLocale(["ja", "ko"], "en", ["fr"])).toBeNull();
    expect(betterLocale([], "en", ["fr"])).toBeNull();
  });
  it("goes by the order of the preferences, not of the alternates", () => {
    expect(betterLocale(["de", "fr"], "en", ["fr", "de"])).toBe("de");
    // A later exact match does not beat an earlier base match.
    expect(betterLocale(["fr-CA", "de"], "en", ["de", "fr"])).toBe("fr");
  });
});

describe("countdownParts", () => {
  it("splits what is left and stops at zero", () => {
    expect(countdownParts(90_060_000, 0)).toEqual({ days: 1, hours: 1, minutes: 1, over: false });
    // A started minute counts: the last one reads 1, not three zeros.
    expect(countdownParts(90_061_000, 0)).toEqual({ days: 1, hours: 1, minutes: 2, over: false });
    expect(countdownParts(59_999, 0)).toEqual({ days: 0, hours: 0, minutes: 1, over: false });
    expect(countdownParts(5, 10)).toEqual({ days: 0, hours: 0, minutes: 0, over: true });
  });
});

describe("carousel helpers", () => {
  it("steps and wraps", () => {
    expect(nextIndex(0, 3, 1)).toBe(1);
    expect(nextIndex(2, 3, 1)).toBe(0);
    expect(nextIndex(0, 3, -1)).toBe(2);
    expect(nextIndex(0, 0, 1)).toBe(0);
  });
  it("finds the nearest slide", () => {
    expect(nearestIndex(310, [0, 300, 600])).toBe(1);
    expect(nearestIndex(0, [])).toBe(0);
  });
  it("steps between the places the row can rest at, and around at both ends", () => {
    // Five slides of 300 in a row that scrolls 700 at most: the last three share the end.
    const offsets = [0, 300, 600, 900, 1200];
    expect(nextStop(0, offsets, 700, 1)).toBe(300);
    expect(nextStop(300, offsets, 700, 1)).toBe(600);
    expect(nextStop(600, offsets, 700, 1)).toBe(700);
    expect(nextStop(700, offsets, 700, 1)).toBe(0);
    expect(nextStop(0, offsets, 700, -1)).toBe(700);
    expect(nextStop(700, offsets, 700, -1)).toBe(600);
    expect(nextStop(0, [], 0, 1)).toBe(0);
  });
});

describe("dom helpers", () => {
  it("isPlainClick refuses modified, secondary and handled clicks", () => {
    expect(isPlainClick({})).toBe(true);
    expect(isPlainClick({ button: 0 })).toBe(true);
    expect(isPlainClick({ button: 1 })).toBe(false);
    expect(isPlainClick({ metaKey: true })).toBe(false);
    expect(isPlainClick({ ctrlKey: true })).toBe(false);
    expect(isPlainClick({ defaultPrevented: true })).toBe(false);
  });
  it("quoted makes any value safe in a selector", () => {
    document.body.innerHTML = "<p data-x='a\"]b\\c'></p>";
    expect(document.querySelector(`[data-x=${quoted('a"]b\\c')}]`)).not.toBeNull();
  });
});

describe("previousPage", () => {
  const header =
    '<header data-odeon-region="header"><a href="/programme">Programme</a><a href="/fr/">  </a></header>';
  it("names the page the visitor came from after its link in the header", () => {
    load(`<body>${header}</body>`, "/artists/nova");
    const from = `${location.origin}/programme?day=2027-07-10`;
    expect(previousPage(document, from, null)).toEqual({ href: from, label: "Programme" });
  });
  it("falls back to the remembered title of exactly that address", () => {
    load(`<body>${header}</body>`, "/artists/nova");
    const from = `${location.origin}/places/main-stage`;
    expect(previousPage(document, from, { url: from, title: "Main stage" })).toEqual({
      href: from,
      label: "Main stage",
    });
    expect(previousPage(document, from, { url: `${from}?x`, title: "Main stage" })).toBeNull();
  });
  it("is null for another site, the same page and no referrer", () => {
    load(`<body>${header}</body>`, "/artists/nova");
    expect(previousPage(document, "https://search.example/?q=nova", null)).toBeNull();
    expect(previousPage(document, `${location.origin}/artists/nova?x=1`, null)).toBeNull();
    expect(previousPage(document, "", null)).toBeNull();
  });
});
