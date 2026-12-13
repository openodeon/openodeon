/**
 * The order page (`/order/{token}`) and a ticket's page (`/ticket/{token}`). The page holds no
 * order: this script reads it with the token from `data.api`, and draws it.
 *
 * - Back from the provider, an order that is held with a checkout open or completing
 *   (`settling`) is confirmed (`POST .../confirm`, which settles it against the provider) every two
 *   seconds, for half a minute at most, under "Confirming your payment…".
 * - A paid order shows its tickets, each with its QR code while valid, a Share button (the
 *   ticket's share token: its manage token when it has one, else its view token), "Add to
 *   calendar" for a session's ticket, and the holder's name with a way to change it when the
 *   page can (a ticket with a manage token, or any ticket of the order); then the receipt, which
 *   prints, with what a code took off, and under it the receipt of each refund that went through
 *   (its number, the receipt it refunds, the tickets and the tax reversed per rate). Held,
 *   pending, expired and cancelled orders each say what that means; a cancelled order that was
 *   paid keeps its receipt and its refunds' receipts. A ticket names its session as the order does: title, time, place.
 * - A ticket's page shows that ticket alone; with a manage token its holder's name can change.
 * - On a phone, when the event's app has a URL scheme, a paid or pending order and a ticket offer
 *   "Save to the app" (G3): the answer's `saveToApp` address for this platform, which hands the
 *   link to the installed app (the app's scheme on iOS, an intent pinned to its package on
 *   Android). With `?source=app` (back from a checkout an app opened) it is the page's first
 *   action and reads "Back to the app"; otherwise it follows the tickets. A computer gets none.
 *   The button takes the width of the page.
 * - An order made in a checkout an app opened is that install's from the start (the server ties
 *   it to the install that named the checkout's claim code, `claim.ts`), which the order says
 *   (`savedInApp`). Paid, back in the app's browser, the page says the tickets are saved in the
 *   app and that it is taking the buyer back, above the button: the app closes the browser a
 *   moment after it has them. Where the app cannot (Android behind a full-screen browser), the
 *   status says after `RETURN_AFTER_MS` to tap the button. The page opens nothing by itself, and
 *   is the same on every phone. It forgets the tab's claim code once the order is paid.
 * - "Find my orders" sends an address, and always says the same thing.
 */
import { formFieldError } from "../../../schema/src/form-rules.ts";
import { readBasket, writeBasket, emptyBasket } from "./basket.ts";
import { forgetClaimCode } from "./claim.ts";
import { goApp } from "./go-app.ts";
import { ticketWhen } from "../../src/ticket-dates.ts";
import { passSection, type PassBookings } from "./pass.ts";
import { qrSvg } from "./qr.ts";
import {
  busy,
  call,
  CallError,
  dateTime,
  fieldError,
  fill,
  h,
  isBusy,
  money,
  notices,
  pageData,
} from "./ui.ts";

interface OrderData {
  kind: "order" | "ticket";
  token: string;
  eventId: string;
  locale: string;
  timeZone: string;
  api: string;
  orderBase: string;
  ticketBase: string;
  checkout: string;
  strings: Record<string, string>;
}

interface Ticket {
  id: string;
  lineId?: string;
  bookedWith?: string;
  pass?: { uses: number; maxUses?: number; usesLeft?: number };
  sessionId?: string;
  name: string;
  holderName?: string;
  state: "valid" | "cancelled" | "blocked";
  test: boolean;
  secret?: string;
  manageToken?: string;
  shareToken?: string;
}

interface SaveToApp {
  ios?: string;
  android?: string;
}

interface Session {
  id: string;
  label?: string;
  title?: string;
  startsAt?: string;
  placeName?: string;
  cancelled: boolean;
}

interface Order {
  code: string;
  state: string;
  test: boolean;
  email?: string;
  currency: string;
  total: number;
  discountCode?: string;
  settling: boolean;
  canPay: boolean;
  lines: { id: string; personalized: boolean; quantity: number; discount: number }[];
  tickets: Ticket[];
  sessions: Session[];
  receipt?: {
    number?: number;
    issuedAt: string;
    seller: { legalName: string; streetAddress: string; taxId?: string };
    lines: { description: string; session?: string; quantity: number; total: number }[];
    taxes: { rate: number; gross: number; tax: number }[];
    total: number;
    currency: string;
  };
  refunds?: {
    id: string;
    number?: number;
    refunds?: number;
    issuedAt: string;
    lines: { description: string; session?: string; quantity: number; total: number }[];
    taxes: { rate: number; gross: number; tax: number }[];
    amount: number;
    currency: string;
  }[];
  saveToApp?: SaveToApp;
  savedInApp?: boolean;
}

interface TicketPageAnswer {
  capability: "view" | "manage";
  ticket: Ticket;
  personalized: boolean;
  session?: Session;
  pass?: PassBookings;
  saveToApp?: SaveToApp;
}

const CONFIRM_EVERY_MS = 2000;
const CONFIRM_FOR_MS = 30_000;
/**
 * How long the page says the app is coming before it says to tap the button: longer than the
 * app's slowest return, one ask (4 seconds), its answer and the moment it leaves the page up.
 */
export const RETURN_AFTER_MS = 8000;

export function startOrder(doc: Document): void {
  const found = pageData<OrderData>(doc, "order") ?? pageData<OrderData>(doc, "ticket");
  if (!found) return;
  const data: OrderData = found;
  const s = data.strings;
  const say = notices(doc);
  const root = doc.querySelector<HTMLElement>("[data-tp-order]");
  const title = doc.querySelector<HTMLElement>("[data-tp-title]");
  if (!root) return;
  const origin = doc.location.origin;

  const sessionText = (sessions: Session[], id: string | undefined) => {
    const own = id ? sessions.find((x) => x.id === id) : undefined;
    if (!own) return null;
    const when = own.startsAt ? ticketWhen(data.locale, data.timeZone, own.startsAt) : undefined;
    return [own.title ?? own.label, when, own.placeName].filter(Boolean).join(" · ") || null;
  };

  const shareUrl = (token: string) => `${origin}${data.ticketBase}/${token}`;

  /** Back from a checkout an app (or openodeon Go) opened: saving to the app comes first. */
  const source = new URLSearchParams(doc.location.search).get("source");
  const fromApp = source === "app" || source === "go";

  const ua = navigator.userAgent;
  const platform =
    /\b(iPhone|iPad|iPod)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && navigator.maxTouchPoints > 1)
      ? "ios"
      : /\bAndroid\b/.test(ua)
        ? "android"
        : null;

  /**
   * "Save to the app" for this phone, or null on a computer or without the app's address. Back from
   * a checkout openodeon Go opened (`?source=go`), it opens Go, not the event's app. `returning`:
   * the app holds the tickets and takes the buyer back, which a status above the button says.
   */
  function saveToApp(app: SaveToApp | undefined, returning = false): HTMLElement | null {
    const target = source === "go" ? goApp(data.kind, data.token, doc.location.href) : app;
    const href = platform ? target?.[platform] : undefined;
    if (!href) return null;
    return h(
      "div",
      { class: "tp-save tp-noprint" },
      returning
        ? h(
            "p",
            { class: "tp-returning", role: "status", "data-tp-returning": "" },
            h("span", { class: "tp-spinner", "aria-hidden": "true" }),
            h("span", {}, s.returningToApp!),
          )
        : null,
      h("a", { class: "cta", href }, fromApp ? s.backToApp! : s.saveToApp!),
      h("p", { class: "tp-muted" }, fromApp ? s.backToAppNote! : s.saveToAppNote!),
    );
  }

  async function share(ticket: Ticket, button: HTMLButtonElement) {
    if (!ticket.shareToken) return;
    const url = shareUrl(ticket.shareToken);
    const text = fill(s.shareText!, { type: ticket.name });
    try {
      if (navigator.share) {
        await navigator.share({ title: text, url });
        return;
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      say.say(s.copied!);
      return;
    } catch {
      // Shown to copy by hand.
    }
    const field = h("input", {
      class: "tp-share-url",
      readonly: true,
      value: url,
      "aria-label": s.shareLink!,
    });
    button.after(field);
    field.select();
    field.focus();
  }

  /** The holder's name, and a form to change it when `save` can. */
  function holder(ticket: Ticket, save: ((name: string) => Promise<Ticket>) | null): HTMLElement {
    const box = h("div", { class: "tp-holder" });
    const draw = (t: Ticket) => {
      const text = t.holderName
        ? h("p", { class: "tp-muted" }, fill(s.ticketHolder!, { name: t.holderName }))
        : null;
      if (!save || t.state === "cancelled") {
        box.replaceChildren(...(text ? [text] : []));
        return;
      }
      const edit = h(
        "button",
        { type: "button", class: "tp-ghost tp-noprint", "aria-expanded": "false" },
        s.editHolder!,
      );
      edit.addEventListener("click", () => {
        const id = `tp-holder-${t.id}`;
        const input = h("input", {
          type: "text",
          id,
          maxlength: "200",
          autocomplete: "name",
          required: true,
          value: t.holderName ?? "",
        });
        const field = h(
          "div",
          { class: "form-field" },
          h("label", { for: id }, s.holderName!),
          input,
        );
        const ok = h("button", { type: "submit", class: "cta" }, s.save!);
        const cancel = h("button", { type: "button", class: "tp-ghost" }, s.cancel!);
        const form = h(
          "form",
          { class: "tp-field-row form-fields tp-noprint", novalidate: true },
          field,
          h("p", { class: "tp-actions" }, ok, cancel),
        );
        cancel.addEventListener("click", () => {
          draw(t);
          box.querySelector<HTMLElement>("button")?.focus();
        });
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          if (isBusy(ok)) return;
          const name = input.value.trim();
          if (!name) {
            fieldError(field, s.required!);
            input.focus();
            return;
          }
          busy(ok, true);
          try {
            const next = await save(name);
            draw(next);
            say.say(s.saved!);
            box.querySelector<HTMLElement>("button")?.focus();
          } catch (err) {
            busy(ok, false);
            say.alert(err instanceof CallError && err.status === 0 ? s.offline! : s.failed!);
          }
        });
        box.replaceChildren(...(text ? [text] : []), form);
        input.focus();
      });
      box.replaceChildren(...(text ? [text] : []), h("p", { class: "tp-actions" }, edit));
    };
    draw(ticket);
    return box;
  }

  function ticketCard(
    ticket: Ticket,
    sessions: Session[],
    opts: {
      share: boolean;
      calendar: string | null;
      save: ((name: string) => Promise<Ticket>) | null;
      /** A booking's cancel button; a pass's link to its page and its bookings. */
      cancel?: HTMLButtonElement | null;
      extra?: (HTMLElement | null)[];
      /** Its place among the order's tickets: "Ticket 2 of 3", to count them at the door. */
      of?: [number, number];
    },
  ): HTMLElement {
    const when = sessionText(sessions, ticket.sessionId);
    const qr =
      ticket.state === "valid" && ticket.secret
        ? h(
            "div",
            { class: "tp-qr" },
            qrSvg(doc, ticket.secret, fill(s.qrLabel!, { type: ticket.name })),
          )
        : null;
    const status =
      ticket.state === "cancelled"
        ? h("p", { class: "tp-note" }, s.ticketCancelled!)
        : ticket.state === "blocked"
          ? h("p", { class: "tp-note" }, s.ticketBlocked!)
          : null;
    const shareButton =
      opts.share && ticket.shareToken
        ? h("button", { type: "button", class: "tp-ghost" }, s.share!)
        : null;
    shareButton?.addEventListener("click", () => void share(ticket, shareButton));
    return h(
      "article",
      { class: "tp-ticket", "aria-label": ticket.name },
      qr,
      opts.of && opts.of[1] > 1
        ? h("p", { class: "tp-ticket-of" }, fill(s.ticketOf!, { n: opts.of[0], count: opts.of[1] }))
        : null,
      h("h3", {}, ticket.name),
      when ? h("p", { class: "tp-muted" }, when) : null,
      ticket.test ? h("p", {}, h("span", { class: "tp-badge" }, s.testTicket!)) : null,
      status,
      holder(ticket, opts.save),
      shareButton || opts.calendar || opts.cancel
        ? h(
            "p",
            { class: "tp-actions" },
            shareButton,
            opts.calendar
              ? h("a", { class: "tp-ghost", href: opts.calendar, download: "" }, s.calendar!)
              : null,
            opts.cancel,
          )
        : null,
      opts.extra,
    );
  }

  /** On the order page, a pass's link to its own page and the sessions it booked. */
  function passExtra(pass: Ticket, order: Order): (HTMLElement | null)[] {
    if (!pass.pass) return [];
    const booked = order.tickets.filter((b) => b.bookedWith === pass.id && b.state !== "cancelled");
    return [
      pass.manageToken && pass.state === "valid"
        ? h(
            "p",
            { class: "tp-actions" },
            h("a", { class: "cta", href: `${data.ticketBase}/${pass.manageToken}` }, s.passManage!),
          )
        : null,
      booked.length
        ? h(
            "section",
            { class: "tp-bookings", "aria-labelledby": `tp-booked-${pass.id}` },
            h("h4", { id: `tp-booked-${pass.id}` }, s.passBookedWith!),
            booked.map((b) =>
              ticketCard(b, order.sessions, { share: true, calendar: null, save: null }),
            ),
          )
        : null,
    ];
  }

  function receipt(order: Order): HTMLElement | null {
    const r = order.receipt;
    if (!r) return null;
    const m = (n: number) => (n === 0 ? s.free! : money(data.locale, n, r.currency));
    const off = order.lines.reduce((n, l) => n + l.discount * l.quantity, 0);
    const print = h("button", { type: "button", class: "tp-ghost" }, s.print!);
    print.addEventListener("click", () => window.print());
    return h(
      "section",
      { class: "tp-card tp-receipt", "aria-labelledby": "tp-receipt-title" },
      h("h2", { id: "tp-receipt-title" }, s.receipt!),
      r.number !== undefined ? h("p", {}, fill(s.receiptNumber!, { number: r.number })) : null,
      h(
        "p",
        { class: "tp-muted" },
        fill(s.receiptDate!, { date: dateTime(data.locale, data.timeZone, r.issuedAt) }),
      ),
      h(
        "p",
        {},
        h("strong", {}, s.receiptSeller!),
        h("br"),
        r.seller.legalName,
        h("br"),
        r.seller.streetAddress,
        r.seller.taxId ? h("br") : null,
        r.seller.taxId ? fill(s.receiptTaxId!, { id: r.seller.taxId }) : null,
      ),
      h(
        "table",
        { class: "tp-lines" },
        h(
          "tbody",
          {},
          r.lines.map((l) =>
            h(
              "tr",
              {},
              h(
                "th",
                { scope: "row" },
                fill(s.line!, { quantity: l.quantity, type: l.description }),
                l.session ? h("br") : null,
                l.session ? h("span", { class: "tp-muted" }, l.session) : null,
              ),
              h("td", {}, m(l.total)),
            ),
          ),
        ),
        h("tfoot", {}, h("tr", {}, h("th", { scope: "row" }, s.total!), h("td", {}, m(r.total)))),
      ),
      off > 0 && order.discountCode
        ? h(
            "p",
            {},
            fill(s.receiptDiscount!, {
              amount: money(data.locale, off, r.currency),
              code: order.discountCode,
            }),
          )
        : null,
      r.taxes
        .filter((t) => t.tax > 0)
        .map((t) =>
          h(
            "p",
            { class: "tp-muted" },
            fill(s.receiptTax!, {
              rate: new Intl.NumberFormat(data.locale).format(t.rate),
              tax: m(t.tax),
              gross: m(t.gross),
            }),
          ),
        ),
      h("p", { class: "tp-actions" }, print),
    );
  }

  /** The receipts of the refunds that went through, under the order's own (E4). */
  function refundReceipts(order: Order): HTMLElement[] {
    return (order.refunds ?? []).map((r) => {
      const m = (n: number) => money(data.locale, n, r.currency);
      const id = `tp-refund-${r.id}`;
      return h(
        "section",
        { class: "tp-card tp-receipt", "aria-labelledby": id },
        h("h2", { id }, s.refundReceipt!),
        r.number !== undefined ? h("p", {}, fill(s.receiptNumber!, { number: r.number })) : null,
        h(
          "p",
          { class: "tp-muted" },
          fill(s.receiptDate!, { date: dateTime(data.locale, data.timeZone, r.issuedAt) }),
        ),
        r.refunds !== undefined ? h("p", {}, fill(s.refundOf!, { number: r.refunds })) : null,
        h(
          "table",
          { class: "tp-lines" },
          r.lines.length
            ? h(
                "tbody",
                {},
                r.lines.map((l) =>
                  h(
                    "tr",
                    {},
                    h(
                      "th",
                      { scope: "row" },
                      fill(s.line!, { quantity: l.quantity, type: l.description }),
                      l.session ? h("br") : null,
                      l.session ? h("span", { class: "tp-muted" }, l.session) : null,
                    ),
                    h("td", {}, m(l.total)),
                  ),
                ),
              )
            : null,
          h(
            "tfoot",
            {},
            h("tr", {}, h("th", { scope: "row" }, s.refundTotal!), h("td", {}, m(r.amount))),
          ),
        ),
        r.taxes
          .filter((t) => t.tax > 0)
          .map((t) =>
            h(
              "p",
              { class: "tp-muted" },
              fill(s.refundTax!, {
                rate: new Intl.NumberFormat(data.locale).format(t.rate),
                tax: m(t.tax),
                gross: m(t.gross),
              }),
            ),
          ),
      );
    });
  }

  function drawOrder(order: Order) {
    if (title) title.textContent = fill(s.orderCode!, { code: order.code });
    const parts: (HTMLElement | null)[] = [];
    if (order.test) parts.push(h("p", { class: "tp-note tp-test" }, s.testMode!));
    const back = h(
      "p",
      { class: "tp-actions" },
      h(
        "a",
        { class: "cta", href: data.checkout + (fromApp ? `?source=${source}` : "") },
        s.backToTickets!,
      ),
    );
    // Made in a checkout the app opened, the order is that install's: its tickets are in the app.
    const returning = fromApp && order.state === "paid" && order.savedInApp === true;
    const save =
      order.state === "paid" || order.state === "pending"
        ? saveToApp(order.saveToApp, returning)
        : null;
    // The confirmation first; opened from an app, then the way back to it.
    if (order.state === "paid" && order.email) {
      parts.push(h("p", {}, fill(s.paidIntro!, { email: order.email })));
    }
    if (order.state === "pending") parts.push(h("p", { class: "tp-note" }, s.statePending!));
    // The checkout's claim code has done its work.
    if (fromApp && order.state === "paid") forgetClaimCode(doc, data.eventId);
    if (returning) {
      // The app closes this page once it has the tickets. Still here after a while, it cannot
      // (Android behind a full-screen browser): the button is the way back.
      const status = save?.querySelector<HTMLElement>("[data-tp-returning]");
      if (status) {
        setTimeout(() => status.replaceChildren(h("span", {}, s.returnByButton!)), RETURN_AFTER_MS);
      }
    }
    if (fromApp) parts.push(save);
    if (order.state === "paid") {
      // The basket that made it is done with.
      const basket = readBasket(data.eventId);
      if (basket.order?.token === data.token) writeBasket(data.eventId, emptyBasket());
      const named = new Set(order.lines.filter((l) => l.personalized).map((l) => l.id));
      parts.push(
        h(
          "section",
          { class: "tp-card", "aria-labelledby": "tp-tickets-title" },
          h("h2", { id: "tp-tickets-title" }, s.ticketsTitle!),
          order.tickets
            .filter((t) => !t.bookedWith)
            .map((t, i, all) =>
              ticketCard(t, order.sessions, {
                of: [i + 1, all.length],
                extra: passExtra(t, order),
                share: true,
                calendar: t.sessionId
                  ? `${data.api}/orders/${data.token}/calendar?session=${encodeURIComponent(t.sessionId)}`
                  : null,
                save:
                  t.lineId && named.has(t.lineId) && t.state !== "cancelled"
                    ? async (name) => {
                        const next = await call<Order>(`${data.api}/orders/${data.token}`, {
                          method: "PATCH",
                          body: { holders: [{ ticketId: t.id, name }] },
                        });
                        return (
                          next.tickets.find((x) => x.id === t.id) ?? { ...t, holderName: name }
                        );
                      }
                    : null,
              }),
            ),
        ),
        fromApp ? null : save,
        receipt(order),
        ...refundReceipts(order),
      );
    } else if (order.state === "pending") {
      parts.push(fromApp ? null : save);
    } else if (order.state === "held") {
      parts.push(h("p", { class: "tp-note" }, s.stateHeld!), order.canPay ? back : null);
    } else if (order.state === "expired") {
      parts.push(h("p", { class: "tp-note" }, s.stateExpired!), back);
    } else if (order.state === "cancelled") {
      // Paid before it was cancelled: its receipt and the refunds of its money.
      parts.push(
        h("p", { class: "tp-note" }, s.stateCancelled!),
        receipt(order),
        ...refundReceipts(order),
      );
    }
    root!.replaceChildren(...parts.filter((p): p is HTMLElement => p !== null));
    root!.removeAttribute("aria-busy");
  }

  function drawTicket(page: TicketPageAnswer) {
    const sessions = page.session ? [page.session] : [];
    const save =
      page.capability === "manage"
        ? async (name: string) =>
            (
              await call<TicketPageAnswer>(`${data.api}/tickets/${data.token}`, {
                method: "PATCH",
                body: { holderName: name },
              })
            ).ticket
        : null;
    const app = saveToApp(page.saveToApp);
    root!.replaceChildren(
      ...(page.ticket.test ? [h("p", { class: "tp-note tp-test" }, s.testMode!)] : []),
      ...(app && fromApp ? [app] : []),
      ticketCard(page.ticket, sessions, { share: false, calendar: null, save }),
      ...(app && !fromApp ? [app] : []),
      ...(page.pass
        ? passSection<Ticket>(
            {
              url: `${data.api}/tickets/${data.token}`,
              locale: data.locale,
              timeZone: data.timeZone,
              strings: s,
              manage: page.capability === "manage" && page.ticket.state === "valid",
              say,
              card: (b, all, cancel) =>
                ticketCard(b, all, { share: false, calendar: null, save: null, cancel }),
              redraw: (next) => {
                drawTicket(next as TicketPageAnswer);
                doc.getElementById("tp-bookings-title")?.focus();
              },
            },
            page.pass,
          )
        : []),
    );
    root!.removeAttribute("aria-busy");
  }

  function failed(e: unknown) {
    root!.removeAttribute("aria-busy");
    if (e instanceof CallError && e.status === 404) {
      root!.replaceChildren(h("p", { class: "tp-note" }, s.notFound!));
      // The way to the right link: "Find my orders", open.
      doc.querySelector("[data-tp-find-box]")?.setAttribute("open", "");
      return;
    }
    root!.replaceChildren();
    say.alert(e instanceof CallError && e.status === 0 ? s.offline! : s.failed!);
  }

  const locale = `locale=${encodeURIComponent(data.locale)}`;

  async function loadOrder() {
    let order: Order;
    try {
      order = await call<Order>(`${data.api}/orders/${data.token}?${locale}`);
    } catch (e) {
      failed(e);
      return;
    }
    if ((order.state === "held" || order.state === "pending") && order.settling) {
      root!.replaceChildren(h("p", { class: "tp-muted" }, s.confirming!));
      say.say(s.confirming!);
      const until = Date.now() + CONFIRM_FOR_MS;
      while (Date.now() < until) {
        try {
          order = await call<Order>(`${data.api}/orders/${data.token}/confirm?${locale}`, {
            method: "POST",
          });
        } catch (e) {
          if (!(e instanceof CallError) || (e.status !== 429 && e.status !== 0)) {
            failed(e);
            return;
          }
        }
        if (!order.settling || order.state === "paid") break;
        await new Promise((r) => setTimeout(r, CONFIRM_EVERY_MS));
      }
    }
    drawOrder(order);
    if (order.state === "paid") say.say(fill(s.orderCode!, { code: order.code }));
  }

  async function loadTicket() {
    try {
      drawTicket(await call<TicketPageAnswer>(`${data.api}/tickets/${data.token}?${locale}`));
    } catch (e) {
      failed(e);
    }
  }

  // "Find my orders".
  const find = doc.querySelector<HTMLFormElement>("[data-tp-find]");
  const findStatus = doc.querySelector<HTMLElement>("[data-tp-find-status]");
  find?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = find.querySelector<HTMLButtonElement>("button[type=submit]");
    if (isBusy(button)) return;
    const input = find.querySelector<HTMLInputElement>("input[type=email]")!;
    const wrapper = input.closest(".form-field");
    const code = formFieldError({ key: "email", type: "email", required: true }, [input.value]);
    fieldError(wrapper, code ? s.invalidEmail! : null);
    if (code) {
      input.focus();
      return;
    }
    busy(button, true);
    try {
      await call(`${data.api}/orders/lookup`, {
        method: "POST",
        body: { email: input.value.trim(), locale: data.locale },
      });
      if (findStatus) findStatus.textContent = s.findSent!;
    } catch (err) {
      if (findStatus) {
        findStatus.textContent =
          err instanceof CallError && err.status === 429
            ? s.findRate!
            : err instanceof CallError && err.status === 0
              ? s.offline!
              : s.failed!;
      }
    } finally {
      busy(button, false);
    }
  });

  void (data.kind === "order" ? loadOrder() : loadTicket());
}
