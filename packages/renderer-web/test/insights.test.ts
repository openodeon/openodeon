// The site's own page counters on a page: what the renderer writes, and when it writes
// nothing.
import { describe, expect, it } from "vitest";
import { render, type RenderOptions } from "./harness.ts";

const MODULE = '<script type="module" src="/_/assets/insights.abc.js"></script>';

const page = (path: string, options: RenderOptions = {}) =>
  render(path, { assets: { insights: "insights.abc.js" }, ...options }).html;
const config = (html: string) =>
  JSON.parse(
    /<script type="application\/json" id="odeon-insights">([^<]*)<\/script>/.exec(html)?.[1] ??
      "null",
  ) as {
    page: string;
    path: string;
    view?: { k: string; id: string };
    tickets: string[];
  } | null;

describe("insights on a page", () => {
  it("writes the page, the ticket shops and the module on a site that measures", () => {
    const { html } = render("/legal", { assets: { insights: "insights.abc.js" } });
    const legal = render("/legal").pageId;
    expect(config(html)).toEqual({
      page: legal,
      path: "/legal",
      tickets: expect.arrayContaining(["https://widget.weezevent.com/ticket/E123456"]),
    });
    expect(html).toContain(MODULE);
  });

  it("names the entity of a detail page beside the page it lives under", () => {
    const result = render("/practical-info/lineup-announced", {
      assets: { insights: "insights.abc.js" },
    });
    expect(result.kind).toBe("article");
    const found = config(result.html)!;
    expect(found.page).toBe(result.pageId);
    // The detail page's own address, beside the page it lives under.
    expect(found.path).toBe("/practical-info/lineup-announced");
    expect(found.view?.k).toBe("article");
    expect(found.view?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("names the path as the site serves it: the home's slash, no query", () => {
    expect(config(page("/"))?.path).toBe("/");
    expect(config(page("/legal", { query: "day=2027-07-10&utm_source=x" }))?.path).toBe("/legal");
  });

  it("writes nothing on a site whose measurement is off", () => {
    const html = page("/", { change: (s) => (s.site!.measurement = false) });
    expect(html).not.toContain("odeon-insights");
    expect(html).not.toContain("insights.abc.js");
  });

  it("writes nothing for a caller that passes no module: the editor's preview", () => {
    const html = render("/").html;
    expect(html).not.toContain("odeon-insights");
  });

  it("writes nothing on a draft preview, whatever the caller passes", () => {
    const html = page("/", { preview: { base: "/_/preview/tok" } });
    expect(html).not.toContain("odeon-insights");
    expect(html).not.toContain("insights.abc.js");
  });

  it("writes nothing on the 404 page", () => {
    const result = render("/nowhere", { assets: { insights: "insights.abc.js" } });
    expect(result.status).toBe(404);
    expect(result.html).not.toContain("odeon-insights");
  });

  it("marks each partner's logo with its id", () => {
    const html = page("/");
    expect(html).toMatch(/<li class="sponsors-logo" data-odeon-partner="[0-9a-f-]{36}">/);
  });
});
