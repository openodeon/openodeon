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

  it("leaves out a tracker whose id is not of its kind's shape", () => {
    const html = page([{ id: "x", kind: "ga4", value: "<script>" }, PLAUSIBLE]);
    expect(config(html)?.trackers).toEqual([{ kind: "plausible", value: "festival.example" }]);
  });
});
