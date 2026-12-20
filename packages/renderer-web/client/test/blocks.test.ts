// @vitest-environment jsdom
// The runtime over the documents of the fixture site (`test/documents.ts`), the home page, which
// holds every block, in the states the runtime acts on among them. A change of a block's markup
// that breaks the runtime fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enhance as back } from "../back.ts";
import { enhance as carousel } from "../carousel.ts";
import { enhance as countdown } from "../countdown.ts";
import { enhance as forms } from "../forms.ts";
import { enhance as languages } from "../languages.ts";
import { enhance as menu } from "../menu.ts";
import { enhance as viewer } from "../viewer.ts";
import { freshVisitor, load, setLanguages, stateDocument } from "./page.ts";

const DOCUMENTS = [
  "home",
  "home-before",
  "home-carousel",
  "home-error",
  "home-sent",
  "article",
  "not-found",
] as const;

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
  for (const name of DOCUMENTS) {
    it(`runs on ${name}, twice`, () => {
      vi.useFakeTimers();
      load(stateDocument(name));
      // `enhance` of the runtime reports a feature's error out of band: call each one here.
      for (const feature of [menu, languages, back, forms, carousel, viewer, countdown]) {
        expect(() => feature(document)).not.toThrow();
        expect(() => feature(document)).not.toThrow();
      }
    });
  }

  it("finds no inline script and no inline handler to trip the content security policy", () => {
    for (const name of DOCUMENTS) {
      const html = stateDocument(name);
      const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1] ?? "");
      // Data blocks only: a script that would run must come from a file.
      for (const attrs of scripts) expect(attrs).toMatch(/type="application\/(ld\+)?json"/);
      expect(html).not.toMatch(/\son[a-z]+="/);
      expect(html).not.toMatch(/href="javascript:/i);
    }
  });
});
