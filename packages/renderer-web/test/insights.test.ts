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

  it("writes nothing on a site whose measurement is off", () => {
    const html = page("/", { change: (s) => (s.site!.measurement = false) });
    expect(html).not.toContain("odeon-insights");
    expect(html).not.toContain("insights.abc.js");
  });

  it("writes nothing on a draft preview, whatever the caller passes", () => {
    const html = page("/", { preview: { base: "/_/preview/tok" } });
    expect(html).not.toContain("odeon-insights");
    expect(html).not.toContain("insights.abc.js");
  });
});
