// The "Built with openodeon" attribution in the website's footer, gone only for a white-labeled
// organization. The checkout, order and ticket pages' is in tickets.test.tsx.
import { describe, expect, it } from "vitest";
import { render } from "./harness.ts";

const LINK = '<a href="https://openodeon.com" rel="noopener">Built with openodeon</a>';

describe("the attribution", () => {
  it("is the last line of the website's footer, in the page's language", () => {
    const { html } = render("/");
    const footer = html.slice(html.indexOf('<footer class="colophon"'), html.indexOf("</footer>"));
    expect(footer).toContain(LINK);
    expect(footer.trimEnd().endsWith("</p></div>")).toBe(true);
    expect(render("/", { locale: "de" }).html).toContain(">Erstellt mit openodeon</a>");
  });

  it("is on the 404 page too", () => {
    expect(render("/no-such-page").html).toContain(LINK);
  });

  it("is left out of a white-labeled website", () => {
    const { html } = render("/", { whiteLabel: true });
    expect(html).not.toContain("openodeon.com");
    expect(html).not.toContain("data-odeon-attribution");
  });
});
