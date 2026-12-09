// @vitest-environment jsdom
// Pages with a promo in every slot the website has, against the rules of the default filter lists
// that could hide a promo or block what it loads (`filter-lists/extract.txt`, refreshed by
// `node scripts/filter-lists.ts`): EasyList, EasyPrivacy and uBlock Origin's own lists. A rule
// that matches means a visitor with an ad blocker would not see the promo, or the count of it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LayoutSnapshot, PromoItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { addPage, dataWithPromos, promoItem, render } from "./harness.ts";

const HOME = "9a9e0000-0000-4000-8000-000000000001";
const rules = readFileSync(join(import.meta.dirname, "filter-lists/extract.txt"), "utf8")
  .split("\n")
  .filter((l) => l && !l.startsWith("!"));
const cosmetic = rules.filter((l) => l.startsWith("##")).map((l) => l.slice(2));
const network = rules.filter((l) => !l.startsWith("##"));

/** Request types as the lists name them. */
type RequestType = "image" | "script" | "stylesheet" | "ping" | "xmlhttprequest" | "font";
const TYPES = [
  "image",
  "script",
  "stylesheet",
  "ping",
  "xmlhttprequest",
  "font",
  "media",
  "other",
  "subdocument",
  "document",
  "websocket",
  "object",
];

/**
 * A network rule as a test of a first-party request: the pattern as a regular expression
 * (`*` anything, `^` a separator, `|` an end), and the options that limit it to request types or
 * to third parties. Rules that rewrite rather than block (`removeparam`, `csp`, ...) are null.
 */
function networkRule(line: string): ((url: string, type: RequestType) => boolean) | null {
  const dollar = line.lastIndexOf("$");
  const hasOptions = dollar > 0 && !line.slice(dollar).includes("/");
  const pattern = hasOptions ? line.slice(0, dollar) : line;
  const options = hasOptions ? line.slice(dollar + 1).split(",") : [];
  if (
    options.some((o) =>
      /^(removeparam|csp|permissions|header|replace|redirect-rule|uritransform|urlskip)/.test(o),
    )
  )
    return null;
  // Our requests are first party: a rule for third parties only never applies.
  if (options.some((o) => o === "third-party" || o === "3p")) return null;
  const types = options.filter((o) => TYPES.includes(o.replace(/^~/, "")));
  const wanted = types.filter((t) => !t.startsWith("~"));
  const unwanted = types.filter((t) => t.startsWith("~")).map((t) => t.slice(1));
  const caseSensitive = options.includes("match-case");
  let re: RegExp;
  if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
    re = new RegExp(pattern.slice(1, -1), caseSensitive ? "" : "i");
  } else {
    const source = pattern
      .replace(/[.+?${}()[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\^/g, "(?:[^\\w.%-]|$)")
      .replace(/^\|/, "^")
      .replace(/\|$/, "$");
    re = new RegExp(source, caseSensitive ? "" : "i");
  }
  return (url, type) =>
    (wanted.length === 0 || wanted.includes(type)) && !unwanted.includes(type) && re.test(url);
}

const matchers = network.flatMap((line) => {
  const test = networkRule(line);
  return test ? [{ line, test }] : [];
});

/** The rules that block a request of the page's origin. */
const blocking = (url: string, type: RequestType) =>
  matchers.filter((m) => m.test(`https://festival.example${url}`, type)).map((m) => m.line);

/** What the test reads of jsdom's document: the renderer's own types have no DOM. */
interface Node {
  getAttribute(name: string): string | null;
}
interface Doc {
  querySelector(selector: string): Node | null;
  querySelectorAll(selector: string): Iterable<Node>;
}
const parse = (html: string): Doc =>
  new (
    globalThis as unknown as { DOMParser: new () => { parseFromString(h: string, t: string): Doc } }
  ).DOMParser().parseFromString(html, "text/html");

/** The rules that hide an element of a page. */
function hiding(html: string): string[] {
  const doc = parse(html);
  return cosmetic.filter((selector) => {
    try {
      return doc.querySelector(selector) !== null;
    } catch {
      // A selector jsdom cannot read (a procedural one) checks nothing.
      return false;
    }
  });
}

const EVERY_SLOT: PromoItem["placements"] = (
  ["block", "lineup", "schedule", "places", "participant", "place"] as const
).map((slot) => ({ slot, weight: 1 }));

const withDetailPages = (s: LayoutSnapshot) => {
  s.site!.detailPages = { participants: HOME, places: addPage(s, "places") };
};

/** The home page (every block fixture), a participant's page and a place's page, a promo in each slot. */
function pages(): Record<string, string> {
  const data = dataWithPromos([promoItem(1, EVERY_SLOT), promoItem(2, EVERY_SLOT)]);
  const at = (path: string) =>
    render(path, {
      change: withDetailPages,
      data,
      assets: { js: "site.0123456789.js", insights: "insights.0123456789.js" },
    }).html;
  return {
    home: at("/"),
    participant: at("/practical-info/les-etoiles"),
    place: at("/places/main-stage"),
  };
}

describe("the default filter lists", () => {
  it("the extract holds the rules this test reads", () => {
    expect(cosmetic.length).toBeGreaterThan(100);
    expect(matchers.length).toBeGreaterThan(50);
    // The matchers do match what the lists hide and block.
    expect(hiding('<div class="promoAd">x</div>')).toContain(".promoAd");
    expect(blocking("/img/x-sponsor-ad.png", "image")).toContain("-sponsor-ad.$image");
  });

  it("hide nothing of a page with promos", () => {
    for (const [name, html] of Object.entries(pages())) {
      expect(html, name).toContain('class="promo"');
      expect(hiding(html), name).toEqual([]);
    }
  });

  it("block none of what it loads: the images, the scripts and the counters' hit", () => {
    const urls = new Set<string>();
    for (const html of Object.values(pages())) {
      const doc = parse(html);
      for (const img of doc.querySelectorAll(".promo img")) {
        urls.add(`image ${img.getAttribute("src")}`);
        for (const c of (img.getAttribute("srcset") ?? "").split(","))
          urls.add(`image ${c.trim().split(" ")[0]}`);
      }
      for (const s of doc.querySelectorAll("script[src]"))
        urls.add(`script ${s.getAttribute("src")}`);
    }
    expect([...urls].some((u) => u.startsWith("image /_/media/"))).toBe(true);
    for (const type of ["ping", "xmlhttprequest"] as const) urls.add(`${type} /_/hit`);
    for (const entry of urls) {
      const [type, url] = entry.split(" ") as [RequestType, string];
      expect(blocking(url, type), entry).toEqual([]);
    }
  });
});
