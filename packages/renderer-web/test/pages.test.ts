// Whole documents of the fixture site, whose home page holds every block's fixtures: each renders
// without an error, in the states the client runtime's tests run over (`documents.ts`) and with
// markup typed into every text an organizer writes.
import type { LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { STATES, stateDocument, type StateName } from "./documents.ts";
import { fixtureFeeds, render, resolver } from "./harness.ts";
import { memoryData, type MemoryFeeds } from "./memory-data.ts";

describe("the documents", () => {
  it("render without an error, in every state", () => {
    for (const name of Object.keys(STATES) as StateName[])
      expect(stateDocument(name)).toContain('<html lang="en"');
  });

  it("render the home page in a long locale and in the pseudo-locale", () => {
    for (const locale of ["de", "en-XA"]) {
      const result = render("/", { locale });
      expect(result.errors).toEqual([]);
      expect(result.html).toContain(`<html lang="${locale}"`);
    }
  });
});

/** What a visitor's browser would run, were it written out as typed. */
const MARKUP = `"><script>alert(1)</script><img src=x onerror=alert(1)>`;

/** Every text of `value` (a string with a space is one, an id or an address is not) followed by `MARKUP`. */
function withMarkup<T>(value: T): T {
  if (typeof value === "string") return (/\s/.test(value) ? `${value} ${MARKUP}` : value) as T;
  if (Array.isArray(value)) return value.map(withMarkup) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withMarkup(v)])) as T;
  return value;
}

describe("markup typed into the content", () => {
  const feeds = withMarkup(fixtureFeeds("en")) as MemoryFeeds;
  const change = (snapshot: LayoutSnapshot) => {
    snapshot.site = withMarkup(snapshot.site);
    snapshot.navigation = withMarkup(snapshot.navigation);
    for (const page of snapshot.pages ?? []) {
      page.title = `${page.title} ${MARKUP}`;
      page.blocks = withMarkup(page.blocks);
    }
  };

  it("is text on every block of the home page and on a detail page, never an element or an attribute", () => {
    for (const path of ["/", "/practical-info/lineup-announced", "/legal"]) {
      const result = render(path, {
        change,
        data: memoryData({ feeds, resolve: resolver() }),
      });
      expect(result.errors).toEqual([]);
      expect(result.html).not.toContain("<script>alert");
      expect(result.html).not.toContain("<img src=x");
      // No attribute's value ends where the typed quote stands.
      expect(result.html).not.toMatch(/="[^"<>]*"&gt;&lt;script/);
      expect(result.html.split("&lt;script&gt;alert(1)").length).toBeGreaterThan(
        path === "/" ? 100 : 3,
      );
    }
  });
});
