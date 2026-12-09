/**
 * Buyers' mails of ticketing (G2), written in the order's locale with the site's catalog, sent
 * under the organization's mail identity by the jobs that render them (`jobs/tasks/tickets.ts`):
 *
 * - the confirmation: HTML and plain text, each ticket's QR code a PNG attached inline and named
 *   by `cid:` (multipart/related; never a `data:` address), opaque white with a quiet zone of 4
 *   modules so no dark theme makes it unreadable, a link to the order page and each ticket's share
 *   link, the receipt (each line with its session, and what a code took off), and one last line,
 *   "Built with openodeon", unless the organization is white-labeled;
 * - a refund (staff's, or automatic: money that came after the hold lapsed with no stock left, a
 *   second payment, an order cancelled meanwhile): plain text with the order's link, and for a
 *   refund that took a receipt number its receipt (the receipt it refunds, its lines and the tax
 *   reversed per rate);
 * - "find my orders": plain text with the links of the address's orders;
 * - the code that links an app install to the buyer's address, plain text and simple HTML;
 * - staff's mail to the buyers of one session (G2): their subject and text as written, then the
 *   links of the recipient's orders.
 *
 * And one to staff, in the admin's catalog: a dispute opened or closed (D10), to the members who
 * handle orders.
 */
import { ATTRIBUTION_URL } from "@openodeon/core";
import type { DeviceEmailCodeMail, MailIdentity, OrderMail } from "@openodeon/core";
import type { Receipt, RefundReceipt } from "@openodeon/schema";
import { createI18n, msg, type Translator } from "@openodeon/i18n";
import { currencyExponent } from "@openodeon/schema";
import { correction, generate } from "lean-qr";
import { toPngBuffer } from "lean-qr/extras/node_export";
import type { MailInline, MailMessage } from "./mail.ts";

const M = {
  attribution: msg("site.attribution", "Built with openodeon"),
  subject: msg("site.tickets.mail.subject", "Your tickets: {event}"),
  test: msg("site.tickets.mail.test", "Test order: these tickets admit no one."),
  intro: msg("site.tickets.mail.intro", "Thank you, {name}. Your order {code} is confirmed."),
  order: msg("site.tickets.mail.order", "Your order, its receipt and every ticket: {url}"),
  ticket: msg("site.tickets.mail.ticket", "Ticket {n}: {name}"),
  holder: msg("site.tickets.mail.holder", "Holder: {name}"),
  share: msg("site.tickets.mail.share", "Share this ticket: {url}"),
  receipt: msg("site.tickets.mail.receipt", "Receipt {number}"),
  total: msg("site.tickets.mail.total", "Total: {amount}"),
  tax: msg("site.tickets.mail.tax", "Including {rate} % tax: {amount}"),
  // The order page's own sentence.
  discount: msg(
    "site.tickets.receiptDiscount",
    "Includes a discount of {amount} with code {code}.",
  ),
  refundSubject: msg("site.tickets.mail.refund.subject", "Your payment for {event} is refunded"),
  refundLate: msg(
    "site.tickets.mail.refund.late",
    "The tickets of your order {code} were no longer available when your payment arrived, so we refunded {amount}. It can take a few days to show on your statement.",
  ),
  refundDuplicate: msg(
    "site.tickets.mail.refund.duplicate",
    "Your order {code} was paid twice, so we refunded the second payment of {amount}.",
  ),
  refundCancelled: msg(
    "site.tickets.mail.refund.cancelled",
    "Your order {code} was cancelled before your payment arrived, so we refunded {amount}.",
  ),
  refundStaff: msg(
    "site.tickets.mail.refund.staff",
    "We refunded {amount} of your order {code}. It can take a few days to show on your statement.",
  ),
  refundReceipt: msg("site.tickets.mail.refund.receipt", "Refund receipt {number}"),
  refundIssued: msg("site.tickets.mail.refund.issued", "Issued {date}"),
  refundOf: msg("site.tickets.mail.refund.of", "It refunds receipt {number}."),
  refundTotal: msg("site.tickets.mail.refund.total", "Refunded: {amount}"),
  refundTax: msg("site.tickets.mail.refund.tax", "Tax refunded at {rate} %: {amount}"),
  lookupSubject: msg("site.tickets.mail.lookup.subject", "Your orders for {event}"),
  lookupIntro: msg(
    "site.tickets.mail.lookup.intro",
    "These are the orders of this address for {event}:",
  ),
  lookupOrder: msg("site.tickets.mail.lookup.order", "Order {code}: {url}"),
  lookupIgnore: msg(
    "site.tickets.mail.lookup.ignore",
    "If you did not ask for this mail, you can ignore it.",
  ),
  deviceCodeSubject: msg("site.tickets.mail.deviceCode.subject", "{code} is your code for {event}"),
  deviceCodeIntro: msg(
    "site.tickets.mail.deviceCode.intro",
    "Enter this code in the {event} app to see the tickets of this address on your phone:",
  ),
  deviceCodeValidity: msg("site.tickets.mail.deviceCode.validity", "It is valid for ten minutes."),
  deviceCodeIgnore: msg(
    "site.tickets.mail.deviceCode.ignore",
    "If you did not ask for this code, you can ignore this email. Do not share it with anyone: it opens your tickets.",
  ),
};

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/** One line: no line break a value could add to the mail's own lines. */
const line = (s: string) => s.replace(/\s+/g, " ").trim();

/** An amount in minor units in the locale's way of writing money. */
export function money(amount: number, currency: string, locale: string): string {
  const e = currencyExponent(currency);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: e,
      maximumFractionDigits: e,
    }).format(amount / 10 ** e);
  } catch {
    return `${(amount / 10 ** e).toFixed(e)} ${currency}`;
  }
}

/**
 * A ticket's QR code as a PNG: black on opaque white, a quiet zone of 4 modules, at error
 * correction L (a secret fits version 5 there).
 */
export function qrPng(secret: string, scale = 6): Uint8Array {
  const code = generate(secret, { minCorrectionLevel: correction.L });
  return toPngBuffer(code, {
    on: [0, 0, 0, 255],
    off: [255, 255, 255, 255],
    pad: 4,
    scale,
  });
}

/** The confirmation mail of a paid order. */
export function confirmationMail(m: OrderMail, identity: MailIdentity): MailMessage {
  const { t } = createI18n("site", m.locale);
  const event = line(m.eventName);
  const subject = t(M.subject, { event });
  const intro = t(M.intro, { name: line(m.name ?? ""), code: m.code });
  const text: string[] = [];
  const html: string[] = [];
  const inline: MailInline[] = [];
  const p = 'style="margin:0 0 12px"';
  if (m.test) {
    text.push(t(M.test), "");
    html.push(`<p ${p}><strong>${esc(t(M.test))}</strong></p>`);
  }
  text.push(intro, "");
  html.push(`<p ${p}>${esc(intro)}</p>`);
  if (m.orderUrl) {
    text.push(t(M.order, { url: m.orderUrl }), "");
    const [before, after] = t(M.order, { url: "\u0000" }).split("\u0000");
    html.push(
      `<p ${p}>${esc(before ?? "")}<a href="${esc(m.orderUrl)}">${esc(m.orderUrl)}</a>${esc(after ?? "")}</p>`,
    );
  }
  m.tickets.forEach((ticket, i) => {
    const title = t(M.ticket, { n: String(i + 1), name: line(ticket.name) });
    text.push(title);
    html.push(
      `<div style="margin:0 0 24px;padding:16px;border:1px solid #d1d5db;border-radius:8px">`,
      `<p style="margin:0 0 8px;font-weight:600">${esc(title)}</p>`,
    );
    if (ticket.holderName) {
      const holder = t(M.holder, { name: line(ticket.holderName) });
      text.push(holder);
      html.push(`<p style="margin:0 0 8px">${esc(holder)}</p>`);
    }
    if (ticket.secret) {
      const cid = `ticket-${i + 1}@openodeon`;
      inline.push({
        cid,
        filename: `ticket-${i + 1}.png`,
        contentType: "image/png",
        content: qrPng(ticket.secret),
      });
      html.push(
        `<div style="background:#ffffff;display:inline-block;padding:0;margin:0 0 8px">`,
        `<img src="cid:${cid}" width="246" height="246" alt="${esc(title)}" style="display:block;background:#ffffff;width:246px;height:246px">`,
        `</div>`,
      );
    }
    if (ticket.shareUrl) {
      text.push(t(M.share, { url: ticket.shareUrl }));
      const [before, after] = t(M.share, { url: "\u0000" }).split("\u0000");
      html.push(
        `<p style="margin:0">${esc(before ?? "")}<a href="${esc(ticket.shareUrl)}">${esc(ticket.shareUrl)}</a>${esc(after ?? "")}</p>`,
      );
    }
    text.push("");
    html.push(`</div>`);
  });
  const receipt = m.view.receipt;
  if (receipt) {
    const head =
      receipt.number !== undefined ? t(M.receipt, { number: String(receipt.number) }) : "";
    const seller = [receipt.seller.legalName, receipt.seller.streetAddress, receipt.seller.taxId]
      .filter(Boolean)
      .map((s) => line(s!));
    const rows = receipt.lines.map(
      (l) =>
        `${l.quantity} × ${line(l.description)}${l.session ? ` (${line(l.session)})` : ""}  ${money(l.total, receipt.currency, m.locale)}`,
    );
    // What a code took off, as the order page says it.
    const off = m.view.lines.reduce((n, l) => n + l.discount * l.quantity, 0);
    const discount =
      off > 0 && m.view.discountCode
        ? t(M.discount, {
            amount: money(off, receipt.currency, m.locale),
            code: line(m.view.discountCode),
          })
        : null;
    const taxes = receipt.taxes
      .filter((x) => x.tax > 0)
      .map((x) =>
        t(M.tax, { rate: String(x.rate), amount: money(x.tax, receipt.currency, m.locale) }),
      );
    const total = t(M.total, { amount: money(receipt.total, receipt.currency, m.locale) });
    text.push(
      ...(head ? [head] : []),
      ...seller,
      "",
      ...rows,
      total,
      ...(discount ? [discount] : []),
      ...taxes,
      "",
    );
    html.push(
      `<div style="margin:24px 0 0;font-size:14px">`,
      ...(head ? [`<p style="margin:0 0 4px;font-weight:600">${esc(head)}</p>`] : []),
      ...seller.map((s) => `<p style="margin:0">${esc(s)}</p>`),
      `<p style="margin:12px 0 0">${rows.map(esc).join("<br>")}</p>`,
      `<p style="margin:8px 0 0;font-weight:600">${esc(total)}</p>`,
      ...(discount ? [`<p style="margin:0">${esc(discount)}</p>`] : []),
      ...taxes.map((x) => `<p style="margin:0">${esc(x)}</p>`),
      `</div>`,
    );
  }
  // The author attribution every confirmation carries unless the organization is white-labeled
  // under the install's commercial license.
  if (m.attribution) {
    const built = t(M.attribution);
    text.push(`${built}: ${ATTRIBUTION_URL}`, "");
    html.push(
      `<p style="margin:32px 0 0;font-size:12px;opacity:.6"><a href="${esc(ATTRIBUTION_URL)}" style="color:inherit;text-decoration:none">${esc(built)}</a></p>`,
    );
  }
  return {
    to: [m.email!],
    subject,
    text: `${text.join("\n")}\n`,
    html: [
      "<!doctype html>",
      `<html lang="${esc(m.locale)}">`,
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="color-scheme" content="light dark">',
      '<meta name="supported-color-schemes" content="light dark">',
      `<title>${esc(subject)}</title>`,
      "</head>",
      "<body style=\"margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5\">",
      '<div style="max-width:560px;margin:0 auto">',
      ...html,
      "</div>",
      "</body>",
      "</html>",
      "",
    ].join("\n"),
    inline,
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
    ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
  };
}

/**
 * The plain-text mail of a refund: staff's, or an automatic one with its reason. A refund that
 * took a receipt (E4) carries it: its number and date, the seller, the receipt it refunds, the
 * tickets whose money went back and their tax per rate.
 */
export function refundMail(
  r: {
    email: string;
    code: string;
    amount: number;
    currency: string;
    reason: string | null;
    source: string;
  },
  o: {
    eventName: string;
    locale: string;
    timeZone: string;
    orderUrl: string | null;
    receipt?: RefundReceipt | undefined;
    seller?: Receipt["seller"] | undefined;
  },
  identity: MailIdentity,
): MailMessage {
  const { t } = createI18n("site", o.locale);
  const amount = money(r.amount, r.currency, o.locale);
  const body =
    r.source === "staff"
      ? M.refundStaff
      : r.reason === "duplicate"
        ? M.refundDuplicate
        : r.reason === "cancelled"
          ? M.refundCancelled
          : M.refundLate;
  return {
    to: [r.email],
    subject: t(M.refundSubject, { event: line(o.eventName) }),
    text: [
      t(body, { code: r.code, amount }),
      "",
      ...(o.receipt ? [...refundReceiptText(o.receipt, o, t), ""] : []),
      ...(o.orderUrl ? [o.orderUrl, ""] : []),
    ].join("\n"),
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
    ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
  };
}

/** A refund's receipt as plain-text lines. */
function refundReceiptText(
  r: RefundReceipt,
  o: { locale: string; timeZone: string; seller?: Receipt["seller"] | undefined },
  t: Translator["t"],
): string[] {
  const m = (n: number) => money(n, r.currency, o.locale);
  let date: string;
  try {
    date = new Intl.DateTimeFormat(o.locale, { dateStyle: "long", timeZone: o.timeZone }).format(
      new Date(r.issuedAt),
    );
  } catch {
    date = r.issuedAt.slice(0, 10);
  }
  const seller = o.seller
    ? [o.seller.legalName, o.seller.streetAddress, o.seller.taxId]
        .filter(Boolean)
        .map((s) => line(s!))
    : [];
  return [
    ...(r.number !== undefined ? [t(M.refundReceipt, { number: String(r.number) })] : []),
    t(M.refundIssued, { date }),
    ...(r.refunds !== undefined ? [t(M.refundOf, { number: String(r.refunds) })] : []),
    ...seller,
    "",
    ...r.lines.map(
      (l) =>
        `${l.quantity} × ${line(l.description)}${l.session ? ` (${line(l.session)})` : ""}  ${m(l.total)}`,
    ),
    t(M.refundTotal, { amount: m(r.amount) }),
    ...r.taxes
      .filter((x) => x.tax > 0)
      .map((x) => t(M.refundTax, { rate: String(x.rate), amount: m(x.tax) })),
  ];
}

/**
 * The code that links an app install to an address (My tickets): the code in the subject, so a
 * notification shows it, then the same lines as plain text and simple HTML, with no link to click,
 * as the sign-in mail.
 */
export function deviceEmailCodeMail(m: DeviceEmailCodeMail): MailMessage {
  const { t } = createI18n("site", m.locale);
  const event = line(m.eventName);
  const subject = t(M.deviceCodeSubject, { code: m.code, event });
  const [intro, validity, ignore] = [
    t(M.deviceCodeIntro, { event }),
    t(M.deviceCodeValidity),
    t(M.deviceCodeIgnore),
  ];
  const p = 'style="margin:0 0 16px"';
  return {
    to: [m.to],
    subject,
    text: [intro, "", m.code, "", validity, "", ignore, ""].join("\n"),
    html: [
      "<!doctype html>",
      `<html lang="${esc(m.locale)}">`,
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="color-scheme" content="light dark">',
      '<meta name="supported-color-schemes" content="light dark">',
      `<title>${esc(subject)}</title>`,
      "</head>",
      "<body style=\"margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5\">",
      '<div style="max-width:480px;margin:0 auto">',
      `<p ${p}>${esc(intro)}</p>`,
      `<p style="margin:0 0 16px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:6px">${esc(m.code)}</p>`,
      `<p ${p}>${esc(validity)}</p>`,
      `<p style="margin:0;font-size:14px;color:#6b7280">${esc(ignore)}</p>`,
      "</div>",
      "</body>",
      "</html>",
      "",
    ].join("\n"),
    ...(m.identity.fromName ? { fromName: m.identity.fromName } : {}),
    ...(m.identity.replyTo ? { replyTo: m.identity.replyTo } : {}),
  };
}

/** The plain-text mail of "find my orders". */
export function lookupMail(
  orders: readonly { code: string; url: string }[],
  o: { email: string; eventName: string; locale: string },
  identity: MailIdentity,
): MailMessage {
  const { t } = createI18n("site", o.locale);
  const event = line(o.eventName);
  return {
    to: [o.email],
    subject: t(M.lookupSubject, { event }),
    text: [
      t(M.lookupIntro, { event }),
      "",
      ...orders.map((x) => t(M.lookupOrder, { code: x.code, url: x.url })),
      "",
      t(M.lookupIgnore),
      "",
    ].join("\n"),
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
    ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
  };
}

/**
 * Staff's mail to a buyer of one session's tickets: the subject and text they wrote (one line for
 * the subject), then the links of the recipient's orders.
 */
export function holderMail(
  m: { email: string; subject: string; body: string; locale: string },
  orders: readonly { code: string; url: string }[],
  identity: MailIdentity,
): MailMessage {
  const { t } = createI18n("site", m.locale);
  return {
    to: [m.email],
    subject: line(m.subject),
    text: [
      m.body.replace(/\r\n?/g, "\n").trimEnd(),
      "",
      ...(orders.length ? ["--", ...orders.map((o) => t(M.lookupOrder, o)), ""] : []),
    ].join("\n"),
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
    ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
  };
}

const D = {
  createdSubject: msg(
    "admin.tickets.mail.dispute.created.subject",
    "A payment was disputed: order {code}",
  ),
  created: msg(
    "admin.tickets.mail.dispute.created",
    "The buyer's bank disputed the payment of {amount} for order {code} of {event}. Its tickets are blocked: no scanner admits them. Answer the dispute in your Stripe dashboard.",
  ),
  closedSubject: msg(
    "admin.tickets.mail.dispute.closed.subject",
    "A dispute was closed: order {code}",
  ),
  closed: msg(
    "admin.tickets.mail.dispute.closed",
    "The dispute of order {code} of {event} is closed: {status}. When it is won, unblock the order's tickets from the order.",
  ),
  open: msg("admin.tickets.mail.dispute.open", "Open the order in openodeon: {url}"),
};

/** The plain-text mail to staff of a dispute opened or closed. */
export function disputeMail(
  d: {
    to: string[];
    locale: string;
    change: "created" | "closed";
    code: string;
    event: string;
    amount: number;
    currency: string;
    status: string;
    url: string;
  },
  identity: MailIdentity,
): MailMessage {
  const { t } = createI18n("admin", d.locale);
  const vars = {
    code: d.code,
    event: line(d.event),
    amount: money(d.amount, d.currency, d.locale),
    status: line(d.status),
  };
  return {
    to: d.to,
    subject: t(d.change === "created" ? D.createdSubject : D.closedSubject, vars),
    text: [
      t(d.change === "created" ? D.created : D.closed, vars),
      "",
      t(D.open, { url: d.url }),
      "",
    ].join("\n"),
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
  };
}
