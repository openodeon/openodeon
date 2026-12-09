/**
 * Analytics and advertising trackers of a website. An organizer picks a kind and types
 * the id its vendor gives. No script text is ever stored: the client loads each vendor's own
 * script from the address this file names, so an id is never a way to put markup on a page.
 *
 * Each kind asks the visitor for a category of consent, or for none:
 *
 * - `none`: the tool sets no cookie and keeps no identifier (Plausible, Umami). It loads for
 *   every visitor.
 * - `analytics`, `marketing`: nothing loads before the visitor allows that category.
 * - `both` (Google Tag Manager): the container loads with Google's consent mode set to denied,
 *   and is told when the visitor allows a category. What the container then runs is the
 *   organizer's to configure.
 *
 * `sources` are the hosts a kind needs in the page's Content-Security-Policy: where its scripts
 * come from and where they send. The site allows exactly those of the trackers a site has.
 */
import { z } from "zod";
import { itemId } from "./blocks/shared.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";

export const CONSENT_CATEGORIES = ["analytics", "marketing"] as const;
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

/** What a tracker kind asks of the visitor before it loads. */
export type TrackerConsent = "none" | ConsentCategory | "both";

export interface TrackerSources {
  /** `script-src`: where the vendor's scripts are loaded from. */
  script: readonly string[];
  /** `connect-src`: where they send what they measure. */
  connect: readonly string[];
}

export interface TrackerKindInfo {
  /** The product's name, as its vendor writes it. Not translated. */
  name: string;
  consent: TrackerConsent;
  /** What the organizer types, as an example. */
  example: string;
  pattern: RegExp;
  /** The id is stored in upper case. */
  upper?: boolean;
  /**
   * The tool can run on a host of the organizer's own (`optional`, with the vendor's host
   * otherwise) or always does (`required`).
   */
  host?: "optional" | "required";
  /** The vendor's own host, for a kind whose `host` is optional. */
  vendorHost?: string;
  /** The hosts the kind needs, given the tracker's host when it has one. */
  sources(host: string | undefined): TrackerSources;
  /**
   * The kind runs scripts the page cannot name ahead: tags of a tag manager. A site with one has
   * a script policy that allows inline script and any https host.
   */
  open?: boolean;
}

const GOOGLE: TrackerSources = {
  script: ["https://www.googletagmanager.com"],
  connect: [
    "https://www.googletagmanager.com",
    "https://*.google-analytics.com",
    "https://*.analytics.google.com",
    "https://*.g.doubleclick.net",
    "https://*.google.com",
  ],
};
const fixed = (sources: TrackerSources) => () => sources;
const own = (vendor: string | undefined) => (host: string | undefined) => {
  const origin = `https://${host ?? vendor}`;
  return { script: [origin], connect: [origin] };
};

export const TRACKER_KINDS = {
  plausible: {
    name: "Plausible",
    consent: "none",
    example: "festival.example",
    pattern: /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    host: "optional",
    vendorHost: "plausible.io",
    sources: own("plausible.io"),
  },
  umami: {
    name: "Umami",
    consent: "none",
    example: "b59e9c65-ae32-47f1-8400-119fcf4861c4",
    pattern: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
    host: "optional",
    vendorHost: "cloud.umami.is",
    sources: own("cloud.umami.is"),
  },
  matomo: {
    name: "Matomo",
    consent: "analytics",
    example: "1",
    pattern: /^[1-9]\d{0,8}$/,
    host: "required",
    sources: own(undefined),
  },
  ga4: {
    name: "Google Analytics 4",
    consent: "analytics",
    example: "G-XXXXXXXXXX",
    pattern: /^G-[A-Z0-9]{4,16}$/,
    upper: true,
    sources: fixed(GOOGLE),
  },
  clarity: {
    name: "Microsoft Clarity",
    consent: "analytics",
    example: "abcd1234ef",
    pattern: /^[a-z0-9]{6,20}$/,
    sources: fixed({ script: ["https://*.clarity.ms"], connect: ["https://*.clarity.ms"] }),
  },
  gtm: {
    name: "Google Tag Manager",
    consent: "both",
    example: "GTM-XXXXXXX",
    pattern: /^GTM-[A-Z0-9]{4,12}$/,
    upper: true,
    sources: fixed(GOOGLE),
    open: true,
  },
  googleAds: {
    name: "Google Ads",
    consent: "marketing",
    example: "AW-123456789",
    pattern: /^AW-\d{6,14}$/,
    upper: true,
    sources: fixed({
      script: [
        ...GOOGLE.script,
        "https://www.googleadservices.com",
        "https://googleads.g.doubleclick.net",
      ],
      connect: [...GOOGLE.connect, "https://www.googleadservices.com"],
    }),
  },
  metaPixel: {
    name: "Meta Pixel",
    consent: "marketing",
    example: "123456789012345",
    pattern: /^\d{10,20}$/,
    sources: fixed({
      script: ["https://connect.facebook.net"],
      connect: ["https://connect.facebook.net", "https://www.facebook.com"],
    }),
  },
  tiktokPixel: {
    name: "TikTok Pixel",
    consent: "marketing",
    example: "CXXXXXXXXXXXXXXXXXXX",
    pattern: /^[A-Z0-9]{15,30}$/,
    upper: true,
    sources: fixed({
      script: ["https://analytics.tiktok.com"],
      connect: ["https://analytics.tiktok.com"],
    }),
  },
  snapchatPixel: {
    name: "Snapchat Pixel",
    consent: "marketing",
    example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    pattern: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
    sources: fixed({
      script: ["https://sc-static.net"],
      connect: ["https://tr.snapchat.com", "https://sc-static.net"],
    }),
  },
  redditPixel: {
    name: "Reddit Pixel",
    consent: "marketing",
    example: "a2_xxxxxxxxxx",
    pattern: /^[at]2_[a-z0-9]{4,20}$/,
    sources: fixed({
      script: ["https://www.redditstatic.com"],
      connect: ["https://www.redditstatic.com", "https://*.reddit.com"],
    }),
  },
} as const satisfies Record<string, TrackerKindInfo>;

export type TrackerKind = keyof typeof TRACKER_KINDS;
export const TRACKER_KIND_LIST = Object.keys(TRACKER_KINDS) as [TrackerKind, ...TrackerKind[]];

export const TRACKERS_MAX = 20;

/** A host name, lower case, without a scheme, a port or a path. */
const HOST = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const info = (kind: TrackerKind): TrackerKindInfo => TRACKER_KINDS[kind];

/**
 * What an organizer typed as the id of a kind, as it is stored: trimmed, in the kind's case. A
 * Plausible site is a bare domain, so a pasted address keeps only its host.
 */
export function normalizeTrackerValue(kind: TrackerKind, value: string): string {
  let v = value.trim();
  if (kind === "plausible") {
    v = v
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/[/?#].*$/, "");
  }
  return info(kind).upper ? v.toUpperCase() : v;
}

/** What an organizer typed as a host, as it is stored: a bare lower-case host name. */
export function normalizeTrackerHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "");
}

/** One tracker of a site. `host` only on a kind that can run on the organizer's own host. */
export const trackerSchema = named(
  "Tracker",
  z
    .object({
      id: itemId,
      kind: field(named("TrackerKind", z.enum(TRACKER_KIND_LIST)), {
        kind: "enum",
        label: msg("field.tracker.kind.label", "Tool"),
        // Product names: the same in every language.
        options: [
          { value: "plausible", label: msg("enum.TrackerKind.plausible", "Plausible") },
          { value: "umami", label: msg("enum.TrackerKind.umami", "Umami") },
          { value: "matomo", label: msg("enum.TrackerKind.matomo", "Matomo") },
          { value: "ga4", label: msg("enum.TrackerKind.ga4", "Google Analytics 4") },
          { value: "clarity", label: msg("enum.TrackerKind.clarity", "Microsoft Clarity") },
          { value: "gtm", label: msg("enum.TrackerKind.gtm", "Google Tag Manager") },
          { value: "googleAds", label: msg("enum.TrackerKind.googleAds", "Google Ads") },
          { value: "metaPixel", label: msg("enum.TrackerKind.metaPixel", "Meta Pixel") },
          { value: "tiktokPixel", label: msg("enum.TrackerKind.tiktokPixel", "TikTok Pixel") },
          {
            value: "snapchatPixel",
            label: msg("enum.TrackerKind.snapchatPixel", "Snapchat Pixel"),
          },
          { value: "redditPixel", label: msg("enum.TrackerKind.redditPixel", "Reddit Pixel") },
        ],
      }),
      value: field(z.string().min(1).max(200), {
        kind: "text",
        label: msg("field.tracker.value.label", "Identifier"),
      }),
      host: field(z.string().regex(HOST).optional(), {
        kind: "text",
        label: msg("field.tracker.host.label", "Host"),
        help: msg(
          "field.tracker.host.help",
          "Where your own installation answers, without https://.",
        ),
      }),
    })
    .refine((t) => info(t.kind).pattern.test(t.value), { path: ["value"] })
    .refine((t) => (info(t.kind).host === undefined ? t.host === undefined : true), {
      path: ["host"],
    })
    .refine((t) => info(t.kind).host !== "required" || t.host !== undefined, { path: ["host"] }),
);
export type Tracker = z.infer<typeof trackerSchema>;

/** The categories a set of trackers asks the visitor about, in the banner's order. */
export function consentCategories(trackers: readonly Pick<Tracker, "kind">[]): ConsentCategory[] {
  const asked = new Set(trackers.map((t) => info(t.kind).consent));
  return CONSENT_CATEGORIES.filter((c) => asked.has(c) || asked.has("both"));
}

/** What the trackers of a site add to its Content-Security-Policy. */
export interface TrackerPolicy {
  script: string[];
  connect: string[];
  /** A tag manager is among them: scripts the page cannot name ahead. */
  open: boolean;
}

export function trackerPolicy(trackers: readonly Tracker[] | undefined): TrackerPolicy {
  const script = new Set<string>();
  const connect = new Set<string>();
  let open = false;
  for (const t of trackers ?? []) {
    const kind = TRACKER_KINDS[t.kind] as TrackerKindInfo | undefined;
    if (!kind) continue;
    const sources = kind.sources(t.host);
    for (const s of sources.script) script.add(s);
    for (const s of sources.connect) connect.add(s);
    open ||= kind.open === true;
  }
  return { script: [...script].sort(), connect: [...connect].sort(), open };
}
