/**
 * Trackers, built as `trackers.{hash}.js` and loaded only by a page of a site that has
 * some. It reads `script#odeon-trackers`, asks for consent where a tracker needs it
 * (`consent.ts`), and starts each kind once its category is on (`vendors.ts`).
 *
 * - A kind that needs no consent starts at once.
 * - Google's consent mode is set to the visitor's choice before any script of Google's loads,
 *   and updated when the choice changes. Tag Manager loads at once under it.
 * - A category turned on starts its trackers there and then. One turned off after it ran reloads
 *   the page: a script that is running cannot be taken back.
 * - A framed page (the editor's preview) tracks nothing.
 */
import {
  askedCategories,
  consentBanner,
  globalPrivacyControl,
  granted,
  storeChoice,
  storedChoice,
  type Category,
  type Choice,
} from "./consent.ts";
import { framed } from "./dom.ts";
import { TRACKERS } from "./hooks.ts";
import { watchTicketClicks } from "./ticket-click.ts";
import { googleConsent, isGoogle, VENDOR_CONSENT, VENDORS, type TrackerConfig } from "./vendors.ts";

interface Config {
  trackers: TrackerConfig[];
  categories: Category[];
  tickets: string[];
}

/** The page's data block, or null without a usable one. */
export function readConfig(doc: Document): Config | null {
  try {
    const data = JSON.parse(doc.querySelector(TRACKERS)?.textContent ?? "null") as Config | null;
    return data && Array.isArray(data.trackers) ? data : null;
  } catch {
    return null;
  }
}

export function startTrackers(doc: Document, now: () => number = Date.now): void {
  const win = doc.defaultView as (Window & Record<string, unknown>) | null;
  const config = readConfig(doc);
  if (!win || !config?.trackers.length || framed(doc)) return;

  const gpc = globalPrivacyControl(win.navigator);
  const asked = askedCategories(config.categories ?? [], gpc);
  let choice: Choice = storedChoice(now());
  const on = (category: Category) => granted(category, choice, gpc);
  const signals = () => ({ analytics: on("analytics"), marketing: on("marketing") });

  const load = (src: string, attributes: Record<string, string> = {}) => {
    const script = doc.createElement("script");
    script.async = true;
    for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
    script.src = src;
    doc.head.append(script);
  };

  const byKind = new Map<string, TrackerConfig[]>();
  for (const t of config.trackers) byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t]);
  const started = new Set<string>();
  const allowed = (kind: string) => {
    const needs = VENDOR_CONSENT[kind];
    return needs === "none" || needs === "both" || (needs !== undefined && on(needs));
  };
  const start = () => {
    for (const [kind, trackers] of byKind) {
      if (started.has(kind) || !allowed(kind)) continue;
      started.add(kind);
      try {
        VENDORS[kind]?.(win, trackers, load);
      } catch (error) {
        // One vendor failing must not stop the others. The error is still reported.
        setTimeout(() => {
          throw error;
        });
      }
    }
  };

  const google = [...byKind.keys()].some(isGoogle);
  if (google) googleConsent(win, "default", signals());
  start();
  watchTicketClicks(
    doc,
    config.tickets ?? [],
    () => started.has("ga4") || started.has("googleAds"),
  );

  consentBanner(doc, {
    asked,
    choice: () => choice,
    onChoice(next) {
      const before = signals();
      choice = { ...choice, ...next };
      storeChoice(choice, now());
      const after = signals();
      const ran = (c: Category) =>
        [...started].some((kind) => VENDOR_CONSENT[kind] === c || VENDOR_CONSENT[kind] === "both");
      if ((["analytics", "marketing"] as const).some((c) => before[c] && !after[c] && ran(c))) {
        win.location.reload();
        return;
      }
      if (google) googleConsent(win, "update", after);
      start();
    },
  }).start();
}
