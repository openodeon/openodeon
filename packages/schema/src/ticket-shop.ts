/**
 * A ticket shop shown inside the page: the checkout of a ticketing provider in a frame
 * the renderer builds. What is stored is one https address of a provider this file knows, with
 * the parameters it knows. An organizer pastes the provider's snippet or address, and
 * `parseTicketShop` keeps that address and drops the rest: pasted markup is never rendered and
 * no script of a provider runs on the site.
 *
 * - Weezevent: the ticketing module's address (`widget.weezevent.com/ticket/E123`, the module
 *   named by a UUID, or the older `widget_billeterie.php?id_evenement=`).
 * - Notikumi: the `_ntk.push({ type: 1, content, channel, layout })` snippet of a sell session,
 *   or the `checkout.notikumi.com` address it builds.
 *
 * Any other shop that offers a frame goes in an `embed` block.
 */

export const TICKET_SHOP_PROVIDERS = ["weezevent", "notikumi"] as const;
export type TicketShopProvider = (typeof TICKET_SHOP_PROVIDERS)[number];

/** The name of each provider, as it writes it. Not translated. */
export const TICKET_SHOP_NAMES: Record<TicketShopProvider, string> = {
  weezevent: "Weezevent",
  notikumi: "Notikumi",
};

const URL_MAX = 2048;
const INPUT_MAX = 8192;

function httpsUrl(input: string): URL | null {
  if (input.length > URL_MAX || /[\s\\]/.test(input)) return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash
      ? url
      : null;
  } catch {
    return null;
  }
}

/** Every parameter is known, appears once and holds a value of its shape. */
function allowedParams(url: URL, rules: Record<string, RegExp>): boolean {
  const seen = new Set<string>();
  let valid = true;
  url.searchParams.forEach((value, key) => {
    if (seen.has(key) || !rules[key]?.test(value)) valid = false;
    seen.add(key);
  });
  return valid;
}

// Weezevent

const positiveId = /^[1-9]\d{0,14}$/;
const color = /^[a-f\d]{6}$/i;
const bit = /^[01]$/;
const WEEZEVENT_PARAMS: Record<string, RegExp> = {
  id_evenement: positiveId,
  code: /^[a-z\d_-]{1,100}$/i,
  widget_key: /^E[1-9]\d{0,14}$/,
  color_primary: color,
  color,
  locale: /^(?:en[-_](?:gb|us)|fr[-_]fr|es[-_]es)$/i,
  lg_billetterie: /^[12]$/,
  width_auto: bit,
  width: /^(?:100%|[1-9]\d{1,3})$/,
  height: /^[1-9]\d{1,3}$/,
  resize: bit,
  neo: bit,
  multi: /^0$/,
};
const WEEZEVENT_UUID_PATH =
  /^\/ticket\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\/?$/i;

/** The address when it is a Weezevent ticketing module with known parameters, else null. */
function weezevent(input: string): string | null {
  const url = httpsUrl(input);
  if (!url || !allowedParams(url, WEEZEVENT_PARAMS)) return null;
  const widget = url.hostname === "widget.weezevent.com";
  // The module named by a UUID has no event id to check the id parameters against.
  if (widget && WEEZEVENT_UUID_PATH.test(url.pathname)) {
    return url.searchParams.has("id_evenement") || url.searchParams.has("widget_key")
      ? null
      : url.href;
  }
  const current = widget && /^\/ticket\/E[1-9]\d{0,14}\/?$/.test(url.pathname);
  const legacy =
    ["www.weezevent.com", "widget.weezevent.com"].includes(url.hostname) &&
    url.pathname === "/widget_billeterie.php" &&
    positiveId.test(url.searchParams.get("id_evenement") ?? "");
  if (!current && !legacy) return null;
  const id = current ? /E(\d+)/.exec(url.pathname)?.[1] : url.searchParams.get("id_evenement");
  if (url.searchParams.has("id_evenement") && url.searchParams.get("id_evenement") !== id) {
    return null;
  }
  if (url.searchParams.has("widget_key") && url.searchParams.get("widget_key") !== `E${id}`) {
    return null;
  }
  return url.href;
}

// Notikumi

const NOTIKUMI_HOST = "checkout.notikumi.com";
const NOTIKUMI_LAYOUTS = ["checkout", "sell-grid", "checkout-express"];
const NOTIKUMI_LANGS = ["es", "en", "ca", "gl", "eu", "fr", "it", "de", "pt"];
const NOTIKUMI_REF = /^[a-z\d](?:[a-z\d_.-]|\/(?!\/))*$/i;
const NOTIKUMI_CSS = /^https:\/\/cdn\.notikumi\.com\/css\/[\w./-]+\.css$/;
const NOTIKUMI_PATH = /^\/(?:[a-z]{2}\/)?sell-session(?:\/checkout(?:-express)?)?\/?$/;

interface NotikumiShop {
  content: string | null;
  channel: string;
  layout: string;
  customCss?: string | null;
  headless?: boolean;
}

const notikumiRef = (value: string | null): value is string =>
  value !== null && value.length <= 200 && NOTIKUMI_REF.test(value) && !value.includes("..");

/** The one address a Notikumi shop is stored as, or null when a value is not of its shape. */
function notikumiUrl(shop: NotikumiShop): string | null {
  if (!notikumiRef(shop.content) || !notikumiRef(shop.channel)) return null;
  if (!NOTIKUMI_LAYOUTS.includes(shop.layout)) return null;
  const css = shop.customCss || undefined;
  if (css && (css.length > 300 || !NOTIKUMI_CSS.test(css) || css.includes(".."))) return null;
  const url = new URL(`https://${NOTIKUMI_HOST}/sell-session/checkout`);
  url.searchParams.set("content", shop.content);
  url.searchParams.set("channel", shop.channel);
  url.searchParams.set("layout", shop.layout);
  if (css) url.searchParams.set("customCss", css);
  if (shop.headless) url.searchParams.set("headless", "true");
  return url.href;
}

function notikumiFromUrl(input: string): string | null {
  const url = httpsUrl(input);
  if (!url || url.hostname !== NOTIKUMI_HOST || !NOTIKUMI_PATH.test(url.pathname)) return null;
  return notikumiUrl({
    content: url.searchParams.get("content"),
    channel: url.searchParams.get("channel") ?? "notikumi",
    layout: url.searchParams.get("layout") ?? "checkout",
    customCss: url.searchParams.get("customCss"),
    headless: url.searchParams.get("headless") === "true",
  });
}

/** One `key: value` of the `_ntk.push({...})` object, quoted or not. */
function snippetValue(input: string, key: string): string | null {
  const m = new RegExp(`["']?\\b${key}\\b["']?\\s*:\\s*(?:(["'])([^"'\\n]*)\\1|(\\d+))`).exec(
    input,
  );
  return m ? (m[2] ?? m[3] ?? null) : null;
}

function notikumiFromSnippet(input: string): string | null {
  const type = snippetValue(input, "type");
  if (type !== null && type !== "1") return null;
  return notikumiUrl({
    content: snippetValue(input, "content"),
    channel: snippetValue(input, "channel") ?? "notikumi",
    layout: snippetValue(input, "layout") ?? "checkout",
    customCss: snippetValue(input, "customCss"),
    headless: /\bheadless\b["']?\s*:\s*true\b/.test(input),
  });
}

/** One quoted attribute of the only `<tag>` in a snippet. */
function snippetAttr(input: string, tag: string, attribute: string): string | null {
  const tags = [...input.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gi"))];
  if (tags.length !== 1) return null;
  const attrs = [
    ...(tags[0]?.[0] ?? "").matchAll(new RegExp(`\\s${attribute}\\s*=\\s*(["'])(.*?)\\1`, "gi")),
  ];
  return attrs.length === 1 ? (attrs[0]?.[2]?.replace(/&amp;|&#38;|&#x26;/gi, "&") ?? null) : null;
}

/**
 * What an organizer pasted, a provider's snippet or an address, as the address to store. Null
 * when it is not a shop of a provider this file knows.
 */
export function parseTicketShop(raw: string): string | null {
  if (raw.length > INPUT_MAX) return null;
  const input = raw.trim();
  if (input.includes("_ntk")) return notikumiFromSnippet(input);
  const address = input.startsWith("<")
    ? (snippetAttr(input, "iframe", "src") ?? snippetAttr(input, "a", "data-src"))
    : input;
  if (!address) return null;
  return weezevent(address) ?? notikumiFromUrl(address);
}

/** The provider of a stored address, or null when it is not one `parseTicketShop` gives. */
export function ticketShopProvider(url: string): TicketShopProvider | null {
  if (weezevent(url) === url) return "weezevent";
  if (notikumiFromUrl(url) === url) return "notikumi";
  return null;
}

/** Whether a string is a stored ticket shop: an address `parseTicketShop` gives, unchanged. */
export function isTicketShop(url: string): boolean {
  return ticketShopProvider(url) !== null;
}

/**
 * The address of a shop in the page's language. Only stored values go in, never the page's query.
 * `framed: false` gives the same shop to open on its own, in a new tab. Null for an address that
 * is not a stored shop.
 */
export function ticketShopSrc(
  shop: string,
  locale: string,
  { framed = true }: { framed?: boolean } = {},
): string | null {
  const provider = ticketShopProvider(shop);
  if (!provider) return null;
  const lang = locale.split("-")[0]?.toLowerCase() ?? "en";
  const url = new URL(shop);
  if (provider === "weezevent") {
    const current = url.pathname.startsWith("/ticket/");
    const tags: Record<string, [string, string]> = {
      en: ["en-gb", "en_GB"],
      fr: ["fr-fr", "fr_FR"],
      es: ["es-es", "es_ES"],
    };
    const tag = tags[lang];
    if (tag) url.searchParams.set("locale", current ? tag[0] : tag[1]);
    if (url.searchParams.has("lg_billetterie") && (lang === "en" || lang === "fr")) {
      url.searchParams.set("lg_billetterie", lang === "fr" ? "1" : "2");
    }
    url.searchParams.set("width_auto", "1");
    // What Weezevent's own script adds to the current module: the checkout that reports its size
    // and hands payment redirects to the page. The client runtime answers both.
    if (current && framed) {
      url.searchParams.set("v", "2");
      url.searchParams.set("neo", "1");
      url.searchParams.set("jsintegration", "1");
    }
    return url.href;
  }
  const express = url.searchParams.get("layout") === "checkout-express";
  url.pathname = `/${NOTIKUMI_LANGS.includes(lang) ? lang : "en"}/sell-session/${express ? "checkout-express" : "checkout"}`;
  if (!framed) url.searchParams.delete("headless");
  return url.href;
}
