/**
 * What each tracker kind needs to start: the stub its vendor's script expects to find,
 * the script's address, and the first calls. These are the vendors' own snippets, written as
 * code of ours, because the page's policy runs no inline script. The tests pin the stubs, the
 * addresses and the order of calls. None has run against its vendor's live service, and the
 * Umami and Matomo loaders have run nowhere.
 *
 * Every function is called at most once per page and kind, with every id of that kind, so a page
 * view is counted once. `load` adds a `<script async>` to the head.
 */
import type { TRACKER_KINDS, TrackerKind } from "@openodeon/schema";
import type { Category } from "./consent.ts";

export interface TrackerConfig {
  kind: string;
  value: string;
  host?: string;
}

/**
 * What a kind asks before it loads, as the schema says. `none` loads for everyone, `both` is the
 * tag manager.
 */
export const VENDOR_CONSENT: Readonly<Record<string, "none" | Category | "both">> = {
  plausible: "none",
  umami: "none",
  matomo: "analytics",
  ga4: "analytics",
  clarity: "analytics",
  gtm: "both",
  googleAds: "marketing",
  metaPixel: "marketing",
  tiktokPixel: "marketing",
  snapchatPixel: "marketing",
  redditPixel: "marketing",
} satisfies { [K in TrackerKind]: (typeof TRACKER_KINDS)[K]["consent"] };

type Fn = (...args: unknown[]) => void;
type Queue = Fn & Record<string, unknown>;
type Win = Window & Record<string, unknown>;
export type Load = (src: string, attributes?: Record<string, string>) => void;
type Loader = (win: Win, trackers: TrackerConfig[], load: Load) => void;

/** `window.dataLayer` and `gtag`, as Google's snippet defines them. `gtag` pushes `arguments`. */
export function gtag(win: Win): Fn {
  win.dataLayer ??= [];
  if (typeof win.gtag !== "function") {
    win.gtag = function () {
      // Google's library tells a command from data by this being an `Arguments` object.
      // oxlint-disable-next-line prefer-rest-params
      (win.dataLayer as unknown[]).push(arguments);
    };
  }
  return win.gtag as Fn;
}

const state = (on: boolean) => (on ? "granted" : "denied");

/** Google's consent mode, version 2: the four signals from the two categories. */
export function googleConsent(
  win: Win,
  command: "default" | "update",
  on: Record<Category, boolean>,
): void {
  gtag(win)("consent", command, {
    analytics_storage: state(on.analytics),
    ad_storage: state(on.marketing),
    ad_user_data: state(on.marketing),
    ad_personalization: state(on.marketing),
    ...(command === "default" ? { wait_for_update: 500 } : {}),
  });
}

/** Whether a kind is one of Google's: consent mode has to be set before its script loads. */
export const isGoogle = (kind: string): boolean =>
  kind === "gtm" || kind === "ga4" || kind === "googleAds";

/** A function that queues its calls on itself until the vendor's script replaces it. */
function queue(win: Win, name: string, field: string, method?: string): Queue {
  const existing = win[name] as Queue | undefined;
  if (existing) return existing;
  const fn = function (...args: unknown[]) {
    const handler = method ? (fn[method] as Fn | undefined) : undefined;
    if (handler) handler.apply(fn, args);
    else (fn[field] as unknown[]).push(args);
  } as Queue;
  fn[field] = [];
  win[name] = fn;
  return fn;
}

const origin = (host: string | undefined, vendor: string) => `https://${host ?? vendor}`;

/** Starts every tracker of one kind. Unknown kinds do nothing. */
export const VENDORS: Readonly<Record<string, Loader>> = {
  plausible(_win, trackers, load) {
    // One script per host, with every site of that host.
    const byHost = new Map<string, string[]>();
    for (const t of trackers) {
      const at = origin(t.host, "plausible.io");
      byHost.set(at, [...(byHost.get(at) ?? []), t.value]);
    }
    for (const [at, domains] of byHost) {
      load(`${at}/js/script.js`, { "data-domain": domains.join(","), defer: "" });
    }
  },
  umami(_win, trackers, load) {
    for (const t of trackers) {
      load(`${origin(t.host, "cloud.umami.is")}/script.js`, {
        "data-website-id": t.value,
        defer: "",
      });
    }
  },
  matomo(win, trackers, load) {
    const first = trackers[0];
    if (!first?.host) return;
    const base = `https://${first.host}/`;
    const paq = (win._paq ??= []) as unknown[][];
    paq.push(["trackPageView"], ["enableLinkTracking"]);
    paq.push(["setTrackerUrl", `${base}matomo.php`], ["setSiteId", first.value]);
    // A second site of the same installation is a second tracker of the same script.
    for (const t of trackers.slice(1)) {
      if (t.host) paq.push(["addTracker", `https://${t.host}/matomo.php`, t.value]);
    }
    load(`${base}matomo.js`);
  },
  ga4: google,
  googleAds: google,
  gtm(win, trackers, load) {
    const layer = (win.dataLayer ??= []) as unknown[];
    layer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    for (const t of trackers) {
      load(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(t.value)}`);
    }
  },
  clarity(win, trackers, load) {
    queue(win, "clarity", "q");
    for (const t of trackers) load(`https://www.clarity.ms/tag/${encodeURIComponent(t.value)}`);
  },
  metaPixel(win, trackers, load) {
    if (win.fbq) return;
    const fbq = queue(win, "fbq", "queue", "callMethod");
    win._fbq ??= fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    load("https://connect.facebook.net/en_US/fbevents.js");
    for (const t of trackers) fbq("init", t.value);
    fbq("track", "PageView");
  },
  tiktokPixel(win, trackers, load) {
    win.TiktokAnalyticsObject = "ttq";
    const ttq = (win.ttq ??= []) as unknown[] & Record<string, unknown>;
    const methods = [
      "page",
      "track",
      "identify",
      "instances",
      "debug",
      "on",
      "off",
      "once",
      "ready",
      "alias",
      "group",
      "enableCookie",
      "disableCookie",
      "holdConsent",
      "revokeConsent",
      "grantConsent",
    ];
    const defer = (target: unknown[] & Record<string, unknown>, method: string) => {
      target[method] = (...args: unknown[]) => {
        target.push([method, ...args]);
      };
    };
    for (const method of methods) defer(ttq, method);
    // TikTok's script reads these three off the stub.
    ttq.methods = methods;
    ttq.setAndDefer = defer;
    ttq.instance = (id: string) => {
      const instance = (instances[id] ?? []) as unknown[] & Record<string, unknown>;
      for (const method of methods) defer(instance, method);
      return instance;
    };
    const src = "https://analytics.tiktok.com/i18n/pixel/events.js";
    const instances = (ttq._i ??= {}) as Record<string, unknown[] & Record<string, unknown>>;
    const times = (ttq._t ??= {}) as Record<string, number>;
    const options = (ttq._o ??= {}) as Record<string, unknown>;
    for (const t of trackers) {
      const instance = [] as unknown as unknown[] & Record<string, unknown>;
      instance._u = src;
      instances[t.value] = instance;
      times[t.value] = Date.now();
      options[t.value] = {};
      load(`${src}?sdkid=${encodeURIComponent(t.value)}&lib=ttq`);
    }
    (ttq.page as Fn)();
  },
  snapchatPixel(win, trackers, load) {
    if (win.snaptr) return;
    const snaptr = queue(win, "snaptr", "queue", "handleRequest");
    load("https://sc-static.net/scevent.min.js");
    for (const t of trackers) snaptr("init", t.value);
    snaptr("track", "PAGE_VIEW");
  },
  redditPixel(win, trackers, load) {
    if (win.rdt) return;
    const rdt = queue(win, "rdt", "callQueue", "sendEvent");
    load("https://www.redditstatic.com/ads/pixel.js");
    for (const t of trackers) rdt("init", t.value);
    rdt("track", "PageVisit");
  },
} satisfies Record<TrackerKind, Loader>;

const GTAG = "https://www.googletagmanager.com/gtag/js";

/** gtag.js once for the page, then one `config` per id: Analytics and Ads share the library. */
function google(win: Win, trackers: TrackerConfig[], load: Load): void {
  const tag = gtag(win);
  if (!win.document.querySelector(`script[src^="${GTAG}"]`)) {
    tag("js", new Date());
    load(`${GTAG}?id=${encodeURIComponent(trackers[0]?.value ?? "")}`);
  }
  for (const t of trackers) tag("config", t.value);
}
