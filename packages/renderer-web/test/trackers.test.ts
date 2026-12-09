// Trackers and the consent banner on a page: what the renderer writes, and when it
// writes nothing.
import type { LayoutSnapshot, Tracker } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { render } from "./harness.ts";

const GA: Tracker = { id: "b", kind: "ga4", value: "G-ABCD1234" };
const PLAUSIBLE: Tracker = { id: "a", kind: "plausible", value: "festival.example" };
const PIXEL: Tracker = { id: "c", kind: "metaPixel", value: "123456789012345" };

const page = (
  trackers: Tracker[] | undefined,
  options: { assets?: boolean; change?: (s: LayoutSnapshot) => void; locale?: string } = {},
) =>
  render("/", {
    ...(options.locale ? { locale: options.locale } : {}),
    ...(options.assets === false ? {} : { assets: { trackers: "trackers.abc.js" } }),
    change: (snapshot) => {
      if (trackers) snapshot.site!.trackers = trackers;
      options.change?.(snapshot);
    },
  }).html;
const config = (html: string) =>
  JSON.parse(
    /<script type="application\/json" id="odeon-trackers">([^<]*)<\/script>/.exec(html)?.[1] ??
      "null",
  ) as { trackers: unknown[]; categories: string[]; tickets: string[] } | null;

describe("trackers on a page", () => {
  it("writes nothing for a site without trackers", () => {
    const html = page(undefined);
    expect(html).not.toContain("odeon-trackers");
    expect(html).not.toContain("data-odeon-consent");
    expect(html).not.toContain("trackers.abc.js");
  });

  it("writes nothing for a caller that passes no trackers module: a preview is not a visit", () => {
    const html = page([GA, PIXEL], { assets: false });
    expect(html).not.toContain("odeon-trackers");
    expect(html).not.toContain("data-odeon-consent");
  });

  it("writes the trackers as data, the banner hidden, and one module of its own", () => {
    const html = page([PLAUSIBLE, GA, PIXEL]);
    expect(config(html)).toEqual({
      trackers: [
        { kind: "plausible", value: "festival.example" },
        { kind: "ga4", value: "G-ABCD1234" },
        { kind: "metaPixel", value: "123456789012345" },
      ],
      categories: ["analytics", "marketing"],
      tickets: expect.arrayContaining(["https://widget.weezevent.com/ticket/E123456"]),
    });
    expect(html).toContain(
      '<section class="consent" aria-labelledby="consent-title" data-odeon-consent="" hidden="">',
    );
    expect(html).toContain('<input type="checkbox" data-odeon-consent-category="analytics"/>');
    expect(html).toContain('<input type="checkbox" data-odeon-consent-category="marketing"/>');
    expect(html).toContain('<script type="module" src="/_/assets/trackers.abc.js"></script>');
    expect(html).toContain('data-odeon-consent-open="" hidden=""');
    // No script of a vendor, and no inline script: only data blocks and the two modules.
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts.filter((s) => !s.includes("application/"))).toEqual([
      '<script type="module" src="/_/assets/trackers.abc.js">',
    ]);
    expect(html).not.toContain("googletagmanager");
  });

  it("gives refusing and accepting the same weight", () => {
    const html = page([GA]);
    const buttons = [
      ...html.matchAll(/<button type="button" class="([^"]*)" data-odeon-consent-action="(\w+)"/g),
    ];
    expect(buttons.map((b) => b[2])).toEqual(["choose", "save", "refuse", "accept"]);
    expect(new Set(buttons.map((b) => b[1])).size).toBe(1);
  });

  it("asks nothing when every tracker runs without consent", () => {
    const html = page([PLAUSIBLE]);
    expect(config(html)?.categories).toEqual([]);
    expect(html).not.toContain("data-odeon-consent");
    expect(html).toContain("trackers.abc.js");
  });

  it("says what is asked for, in the page's language, or in the organizer's words", () => {
    expect(page([GA])).toContain("With your agreement, we measure how this site is used");
    expect(page([PIXEL])).toContain("to measure our advertising and show it");
    expect(page([GA, PIXEL])).toContain("how this site is used and to measure our advertising");
    expect(page([GA], { change: (s) => (s.site!.consentText = "Our words.") })).toContain(
      '<p class="consent-text">Our words.</p>',
    );
  });

  it("links the privacy policy when the site names one that resolves", () => {
    const html = page([GA], {
      change: (s) => {
        s.site!.privacyLink = { kind: "page", pageId: s.pages![1]!.id };
      },
    });
    expect(html).toMatch(/<p class="consent-text">[^<]+ <a href="\/legal">[^<]+<\/a><\/p>/);
  });

  it("leaves out a tracker whose id is not of its kind's shape", () => {
    const html = page([{ id: "x", kind: "ga4", value: "<script>" }, PLAUSIBLE]);
    expect(config(html)?.trackers).toEqual([{ kind: "plausible", value: "festival.example" }]);
  });
});
