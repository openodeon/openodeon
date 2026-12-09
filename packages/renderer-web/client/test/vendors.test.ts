// @vitest-environment jsdom
// What each tracker kind does when it starts: the stub it leaves for its vendor's script, the
// script's address, and the first calls. Every kind of the schema has a loader here.
import { TRACKER_KINDS, trackerPolicy, type TrackerKind } from "@openodeon/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { isGoogle, VENDORS, type TrackerConfig } from "../vendors.ts";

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
const srcs = () => loads.map((l) => l.src);

beforeEach(() => {
  loads = [];
  for (const name of GLOBALS) delete win[name];
  document.head.innerHTML = "";
});

describe("the vendors", () => {
  it("tell the Google kinds apart", () => {
    const kinds = Object.keys(TRACKER_KINDS) as TrackerKind[];
    expect(kinds.filter(isGoogle)).toEqual(["ga4", "gtm", "googleAds"]);
  });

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

  it("Plausible: one script per host, naming every site of it", () => {
    run(
      "plausible",
      { value: "a.example" },
      { value: "b.example" },
      { value: "c.example", host: "stats.example" },
    );
    expect(loads).toEqual([
      {
        src: "https://plausible.io/js/script.js",
        attributes: { "data-domain": "a.example,b.example", defer: "" },
      },
      {
        src: "https://stats.example/js/script.js",
        attributes: { "data-domain": "c.example", defer: "" },
      },
    ]);
  });

  it("Umami: the vendor's host, or the organizer's own", () => {
    run("umami", { value: "id-1" }, { value: "id-2", host: "stats.example" });
    expect(loads).toEqual([
      {
        src: "https://cloud.umami.is/script.js",
        attributes: { "data-website-id": "id-1", defer: "" },
      },
      {
        src: "https://stats.example/script.js",
        attributes: { "data-website-id": "id-2", defer: "" },
      },
    ]);
  });

  it("Matomo: the page view queued, then the tracker's address and the site", () => {
    run("matomo", { value: "3", host: "matomo.example" });
    expect(win._paq).toEqual([
      ["trackPageView"],
      ["enableLinkTracking"],
      ["setTrackerUrl", "https://matomo.example/matomo.php"],
      ["setSiteId", "3"],
    ]);
    expect(srcs()).toEqual(["https://matomo.example/matomo.js"]);
    // Without a host there is nowhere to send to.
    loads = [];
    run("matomo", { value: "3" });
    expect(loads).toEqual([]);
  });

  it("Google Analytics and Ads share one library, configured per id", () => {
    run("ga4", { value: "G-ONE" }, { value: "G-TWO" });
    // As the real loader does: the library is in the head from then on.
    const script = document.createElement("script");
    script.src = loads[0]!.src;
    document.head.append(script);
    run("googleAds", { value: "AW-123456789" });
    expect(srcs()).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-ONE"]);
    const calls = (win.dataLayer as ArrayLike<unknown>[]).map((a) => Array.from(a));
    expect(calls.map((c) => c[0])).toEqual(["js", "config", "config", "config"]);
    expect(calls.slice(1).map((c) => c[1])).toEqual(["G-ONE", "G-TWO", "AW-123456789"]);
  });

  it("Tag Manager: the start event, then the container", () => {
    run("gtm", { value: "GTM-ABCD123" });
    expect((win.dataLayer as { event?: string }[])[0]?.event).toBe("gtm.js");
    expect(srcs()).toEqual(["https://www.googletagmanager.com/gtm.js?id=GTM-ABCD123"]);
  });

  it("the pixels queue their first calls on a stub the vendor's script takes over", () => {
    run("clarity", { value: "abcd1234ef" });
    (win.clarity as (...a: unknown[]) => void)("set", "k", "v");
    expect((win.clarity as unknown as { q: unknown[] }).q).toEqual([["set", "k", "v"]]);

    run("snapchatPixel", { value: "id" });
    expect((win.snaptr as unknown as { queue: unknown[] }).queue).toEqual([
      ["init", "id"],
      ["track", "PAGE_VIEW"],
    ]);
    run("redditPixel", { value: "a2_x" });
    expect((win.rdt as unknown as { callQueue: unknown[] }).callQueue).toEqual([
      ["init", "a2_x"],
      ["track", "PageVisit"],
    ]);
    // Once the vendor's script is there, calls go to it.
    const sent: unknown[][] = [];
    (win.rdt as unknown as Record<string, unknown>).sendEvent = (...args: unknown[]) =>
      sent.push(args);
    (win.rdt as (...a: unknown[]) => void)("track", "Purchase");
    expect(sent).toEqual([["track", "Purchase"]]);

    run("tiktokPixel", { value: "CABC" });
    const ttq = win.ttq as unknown[] & Record<string, unknown>;
    expect(win.TiktokAnalyticsObject).toBe("ttq");
    expect(Array.from(ttq)).toEqual([["page"]]);
    expect((ttq._i as Record<string, unknown>).CABC).toBeDefined();
    expect(srcs()).toContain(
      "https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=CABC&lib=ttq",
    );
  });
});
