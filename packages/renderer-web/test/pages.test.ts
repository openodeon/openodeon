// Golden HTML of whole documents: a page, a detail page, the 404 page and the home page, in the
// default locale, German and the pseudo-locale. The page holds one text block and the
// article template none, so those goldens change with the shell, not with a block. The home page
// holds every block's fixtures: its goldens and its states (`documents.ts`) are what the client
// runtime's tests run over (`client/test/`), so the runtime is tested against the markup the
// blocks emit.
import { describe, expect, it } from "vitest";
import { PATHS, STATES, stateDocument, withoutCss, type StateName } from "./documents.ts";
import { GOLDEN_LOCALES, pretty, render } from "./harness.ts";

describe("document golden HTML", () => {
  for (const [name, path] of Object.entries(PATHS)) {
    for (const locale of GOLDEN_LOCALES) {
      it(`${name} in ${locale}`, async () => {
        const { html } = render(path, { locale });
        expect(html).toContain(`<html lang="${locale}"`);
        await expect(pretty(withoutCss(html))).toMatchFileSnapshot(
          `golden/${name}.${locale}.html.golden`,
        );
      });
    }
  }
});

describe("the states of the home page", () => {
  for (const name of Object.keys(STATES) as StateName[]) {
    it(`${name} renders without an error`, () => {
      expect(stateDocument(name)).toContain('<html lang="en"');
    });
  }
});
