// @vitest-environment jsdom
// What each tracker kind loads when it starts. Every kind of the schema has a loader here.
import { trackerPolicy, type TrackerKind } from "@openodeon/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { VENDORS, type TrackerConfig } from "../vendors.ts";

type Win = Window & Record<string, unknown>;
const win = window as unknown as Win;
const GLOBALS = [
  "dataLayer",
  "gtag",
  "fbq",
  "_fbq",
  "_paq",
  "ttq",
  "TiktokAnalyticsObject",
  "snaptr",
  "rdt",
  "clarity",
];

let loads: { src: string; attributes: Record<string, string> }[];
const run = (kind: string, ...trackers: Omit<TrackerConfig, "kind">[]) =>
  VENDORS[kind]!(
    win,
    trackers.map((t) => ({ kind, ...t })),
    (src, attributes = {}) => loads.push({ src, attributes }),
  );

beforeEach(() => {
  loads = [];
  for (const name of GLOBALS) delete win[name];
  document.head.innerHTML = "";
});

describe("the vendors", () => {
  it("load only from hosts the site's policy allows", () => {
    const cases: Record<TrackerKind, Omit<TrackerConfig, "kind">> = {
      plausible: { value: "festival.example" },
      umami: { value: "b59e9c65-ae32-47f1-8400-119fcf4861c4", host: "stats.festival.example" },
      matomo: { value: "3", host: "matomo.festival.example" },
      ga4: { value: "G-ABCD1234" },
      clarity: { value: "abcd1234ef" },
      gtm: { value: "GTM-ABCD123" },
      googleAds: { value: "AW-123456789" },
      metaPixel: { value: "123456789012345" },
      tiktokPixel: { value: "CABCDEFGHIJKLMNOPQRS" },
      snapchatPixel: { value: "b59e9c65-ae32-47f1-8400-119fcf4861c4" },
      redditPixel: { value: "a2_abcdefgh" },
    };
    for (const [kind, tracker] of Object.entries(cases) as [TrackerKind, TrackerConfig][]) {
      loads = [];
      for (const name of GLOBALS) delete win[name];
      run(kind, tracker);
      const policy = trackerPolicy([{ id: "x", ...tracker, kind }]);
      expect(loads.length, kind).toBeGreaterThan(0);
      for (const { src } of loads) {
        const origin = new URL(src).origin;
        const allowed = policy.script.some((source) =>
          source.includes("*.")
            ? origin.endsWith(source.slice(source.indexOf("*.") + 1))
            : origin === source,
        );
        expect(allowed, `${kind}: ${src}`).toBe(true);
      }
    }
  });
});
