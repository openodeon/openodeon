/**
 * `ticket_click`: a click on a link to one of the addresses tickets are sold at. The
 * shop is another site, so this click is the last thing the festival's own tools can see of a
 * sale. It goes to what is loaded, which consent already decided: the data layer, gtag, the Meta
 * Pixel, the TikTok Pixel, and Plausible, Umami and Matomo as a custom event. The link is
 * followed as usual.
 */
import { closest } from "./dom.ts";

type Fn = (...args: unknown[]) => void;
type Win = Window & Record<string, unknown>;

/**
 * Whether `href` leads into a ticket shop: the host of one of `tickets` and, when that shop is
 * on the page's own host, under its path.
 */
export function isTicketLink(href: string, tickets: readonly string[], base: string): boolean {
  let url: URL;
  let page: URL;
  try {
    page = new URL(base);
    url = new URL(href, page);
  } catch {
    return false;
  }
  return tickets.some((ticket) => {
    let shop: URL;
    try {
      shop = new URL(ticket);
    } catch {
      return false;
    }
    if (url.host !== shop.host) return false;
    return shop.host !== page.host || url.pathname.startsWith(shop.pathname);
  });
}

/** Tells every loaded tool about a click to a ticket shop. `google` says gtag was configured. */
export function reportTicketClick(win: Win, url: string, google: boolean): void {
  const call = (name: string, ...args: unknown[]) => {
    const fn = win[name];
    if (typeof fn === "function") (fn as Fn)(...args);
  };
  if (Array.isArray(win.dataLayer)) win.dataLayer.push({ event: "ticket_click", link_url: url });
  if (google) call("gtag", "event", "ticket_click", { link_url: url, transport_type: "beacon" });
  call("fbq", "trackCustom", "TicketClick", { link_url: url });
  const ttq = win.ttq as { track?: Fn } | undefined;
  if (typeof ttq?.track === "function") ttq.track("ClickButton", { content_name: "tickets" });
  call("plausible", "Ticket click", { props: { url } });
  const umami = win.umami as { track?: Fn } | undefined;
  if (typeof umami?.track === "function") umami.track("ticket_click", { url });
  if (Array.isArray(win._paq)) win._paq.push(["trackEvent", "Tickets", "Click", url]);
}

/** Listens for clicks to ticket shops, middle clicks included. */
export function watchTicketClicks(
  doc: Document,
  tickets: readonly string[],
  google: () => boolean,
): void {
  const win = doc.defaultView as Win | null;
  if (!win || !tickets.length) return;
  const onClick = (e: MouseEvent) => {
    if (e.type === "auxclick" && e.button !== 1) return;
    const a = closest<HTMLAnchorElement>(e.target, "a[href]");
    if (a && isTicketLink(a.href, tickets, win.location.href)) {
      reportTicketClick(win, a.href, google());
    }
  };
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("auxclick", onClick, true);
}
