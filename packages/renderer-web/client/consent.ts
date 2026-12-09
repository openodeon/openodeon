/**
 * The visitor's consent: what they allowed, kept in `localStorage`, and the banner
 * that asks. Nothing here loads a tracker. `trackers-entry.ts` does, from what this file says.
 *
 * - The same rule everywhere: a category is off until the visitor turns it on. The site has no
 *   way to know where a visitor is, and the strictest rule is the one that is right everywhere.
 * - A browser that sends Global Privacy Control has already refused advertising. That category
 *   is then never asked for and never on.
 * - A choice holds for six months, then the banner asks again.
 * - No cookie is set, and nothing is sent anywhere: the choice stays in the browser. The server
 *   keeps no consent log, so nothing here can prove a consent to a regulator. A site that needs
 *   proof needs a consent platform, which a tag manager can carry.
 */
import { all, closest, type Root } from "./dom.ts";
import {
  CONSENT,
  CONSENT_ACTION_ATTR,
  CONSENT_CATEGORY_ATTR,
  CONSENT_CHOICES,
  CONSENT_KEY,
  CONSENT_OPEN,
} from "./hooks.ts";
import { readJson, write } from "./storage.ts";

export type Category = "analytics" | "marketing";
export type Choice = Partial<Record<Category, boolean>>;

/** Six months, as the French authority recommends for a remembered choice. */
export const CONSENT_TTL_MS = 180 * 24 * 60 * 60 * 1000;

interface Stored extends Choice {
  v: 1;
  /** When the choice was made, in milliseconds. */
  at: number;
}

/** The choice the visitor made, when it is still good. Otherwise none was made. */
export function storedChoice(now: number): Choice {
  const s = readJson("local", CONSENT_KEY) as Partial<Stored> | null;
  if (!s || s.v !== 1 || typeof s.at !== "number" || s.at > now || now - s.at > CONSENT_TTL_MS) {
    return {};
  }
  const out: Choice = {};
  if (typeof s.analytics === "boolean") out.analytics = s.analytics;
  if (typeof s.marketing === "boolean") out.marketing = s.marketing;
  return out;
}

export function storeChoice(choice: Choice, now: number): void {
  write("local", CONSENT_KEY, JSON.stringify({ v: 1, at: now, ...choice } satisfies Stored));
}

/** Whether the browser sends Global Privacy Control. */
export function globalPrivacyControl(nav: Navigator | undefined): boolean {
  return (nav as { globalPrivacyControl?: unknown } | undefined)?.globalPrivacyControl === true;
}

/** The categories the banner asks about: the site's, without advertising under GPC. */
export function askedCategories(site: readonly Category[], gpc: boolean): Category[] {
  return site.filter((c) => !(gpc && c === "marketing"));
}

/** Whether a category is on: the visitor turned it on, and GPC does not forbid it. */
export function granted(category: Category, choice: Choice, gpc: boolean): boolean {
  return choice[category] === true && !(gpc && category === "marketing");
}

/** Whether a choice is still to be made about one of the categories asked. */
export function undecided(asked: readonly Category[], choice: Choice): boolean {
  return asked.some((c) => choice[c] === undefined);
}

export interface ConsentBanner {
  /** Shows the banner when a choice is left to make. */
  start(): void;
}

/**
 * Wires the banner and the footer's "Privacy choices" button. `onChoice` is called with every
 * choice the visitor makes, after it is stored.
 */
export function consentBanner(
  root: Root & ParentNode,
  options: {
    asked: readonly Category[];
    choice: () => Choice;
    onChoice: (choice: Choice) => void;
  },
): ConsentBanner {
  const banner = root.querySelector<HTMLElement>(CONSENT);
  const choices = banner?.querySelector<HTMLElement>(CONSENT_CHOICES) ?? null;
  const boxes = () =>
    all<HTMLInputElement>(banner ?? root, `input[${CONSENT_CATEGORY_ATTR}]`).filter((box) =>
      options.asked.includes(box.getAttribute(CONSENT_CATEGORY_ATTR) as Category),
    );
  const action = (name: string) =>
    banner?.querySelector<HTMLElement>(`[${CONSENT_ACTION_ATTR}="${name}"]`) ?? null;

  /** The banner, with the list of categories open or closed. */
  const show = (detailed: boolean) => {
    if (!banner) return;
    const current = options.choice();
    for (const box of all<HTMLInputElement>(banner, `input[${CONSENT_CATEGORY_ATTR}]`)) {
      const category = box.getAttribute(CONSENT_CATEGORY_ATTR) as Category;
      const asked = options.asked.includes(category);
      // A category that is not asked (advertising under GPC) is not offered.
      const row = box.closest("li");
      if (row) row.hidden = !asked;
      box.checked = asked && current[category] === true;
    }
    if (choices) choices.hidden = !detailed;
    const choose = action("choose");
    const save = action("save");
    if (choose) choose.hidden = detailed;
    if (save) save.hidden = !detailed;
    banner.hidden = false;
  };
  const decide = (choice: Choice) => {
    if (banner) banner.hidden = true;
    options.onChoice(choice);
  };
  const every = (value: boolean): Choice =>
    Object.fromEntries(options.asked.map((c) => [c, value]));

  if (banner && options.asked.length) {
    banner.addEventListener("click", (e) => {
      const name = closest(e.target, `[${CONSENT_ACTION_ATTR}]`)?.getAttribute(CONSENT_ACTION_ATTR);
      if (name === "accept") decide(every(true));
      else if (name === "refuse") decide(every(false));
      else if (name === "choose") show(true);
      else if (name === "save") {
        decide(
          Object.fromEntries(
            boxes().map((box) => [box.getAttribute(CONSENT_CATEGORY_ATTR), box.checked]),
          ),
        );
      }
    });
    for (const open of all(root, CONSENT_OPEN)) {
      open.hidden = false;
      open.addEventListener("click", () => {
        show(true);
        banner.querySelector<HTMLElement>("input,button")?.focus();
      });
    }
  }
  return {
    start() {
      if (options.asked.length && undecided(options.asked, options.choice())) show(false);
    },
  };
}
