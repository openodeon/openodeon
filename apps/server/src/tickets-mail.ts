/**
 * Buyers' mails of ticketing (G2), written in the order's locale with the site's catalog, sent
 * under the organization's mail identity by the jobs that render them (`jobs/tasks/tickets.ts`).
 * Each is plain text and HTML (`mail-layout.ts`), headed by the event's name:
 *
 * - the confirmation: a button to the order page, then each ticket with its QR code, a PNG
 *   attached inline and named by `cid:` (multipart/related; never a `data:` address), opaque white
 *   with a quiet zone of 4 modules so no dark theme makes it unreadable, and its share link, the
 *   receipt (each line with its session, and what a code took off), and one last line, "Built with
 *   openodeon", unless the organization is white-labeled;
 * - a refund (staff's, or automatic: money that came after the hold lapsed with no stock left, a
 *   second payment, an order cancelled meanwhile): the order's link, and for a refund that took a
 *   receipt number its receipt (the receipt it refunds, its lines and the tax reversed per rate);
 * - "find my orders": the links of the address's orders;
 * - the code that links an app install to the buyer's address, with nothing to click;
 * - staff's mail to the buyers of one session (G2): their subject and text as written, then the
 *   links of the recipient's orders.
 *
 * And one to staff, in the admin's catalog and under openodeon's mark: a dispute opened or closed
 * (D10), to the members who handle orders.
 */
import { ATTRIBUTION_URL } from "@openodeon/core";
import type { DeviceEmailCodeMail, MailIdentity, OrderMail } from "@openodeon/core";
import type { Receipt, RefundReceipt } from "@openodeon/schema";
import { createI18n, msg, type Translator } from "@openodeon/i18n";
import { currencyExponent } from "@openodeon/schema";
import { correction, generate } from "lean-qr";
import { toPngBuffer } from "lean-qr/extras/node_export";
import { esc } from "./html.ts";
import type { MailInline, MailMessage } from "./mail.ts";
import {
  amounts,
  button,
  code,
  frame,
  line,
  lines,
  link,
  mailHtml,
  notice,
  p,
  quiet,
} from "./mail-layout.ts";

const M = {
  attribution: msg("site.attribution", "Built with openodeon"),
  subject: msg("site.tickets.mail.subject", "Your tickets: {event}"),
  test: msg("site.tickets.mail.test", "Test order: these tickets admit no one."),
  intro: msg("site.tickets.mail.intro", "Thank you, {name}. Your order {code} is confirmed."),
  order: msg("site.tickets.mail.order", "Your order, its receipt and every ticket: {url}"),
  viewOrder: msg("site.tickets.mail.viewOrder", "View your order"),
  // The order page's own words.
  orderCode: msg("site.tickets.orderCode", "Order {code}"),
  shareTicket: msg("site.tickets.share", "Share this ticket"),
  totalLabel: msg("site.tickets.total", "Total"),
  refundedLabel: msg("site.tickets.refundTotal", "Refunded"),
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

/** One line of a receipt as the text says it: what was bought, then its amount. */
const bought = (l: { quantity: number; description: string; session?: string | undefined }) =>
  `${l.quantity} × ${line(l.description)}${l.session ? ` (${line(l.session)})` : ""}`;

/** The organization's name and reply address on a mail, when it set them. */
const from = (identity: MailIdentity) => ({
  ...(identity.fromName ? { fromName: identity.fromName } : {}),
  ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
});

/** The confirmation mail of a paid order. */
export function confirmationMail(m: OrderMail, identity: MailIdentity): MailMessage {
  const { t } = createI18n("site", m.locale);
  const event = line(m.eventName);
  const subject = t(M.subject, { event });
  const intro = t(M.intro, { name: line(m.name ?? ""), code: m.code });
  const text: string[] = [];
  const html: string[] = [];
  const inline: MailInline[] = [];
  if (m.test) {
    text.push(t(M.test), "");
    html.push(notice(t(M.test)));
  }
  text.push(intro, "");
  html.push(p(intro));
  if (m.orderUrl) {
    text.push(t(M.order, { url: m.orderUrl }), "");
    html.push(button(t(M.viewOrder), m.orderUrl));
  }
  m.tickets.forEach((ticket, i) => {
    const title = t(M.ticket, { n: String(i + 1), name: line(ticket.name) });
    text.push(title);
    const card = [`<p style="margin:0 0 8px;font-weight:600">${esc(title)}</p>`];
    if (ticket.holderName) {
      const holder = t(M.holder, { name: line(ticket.holderName) });
      text.push(holder);
      card.push(`<p style="margin:0 0 8px">${esc(holder)}</p>`);
    }
    if (ticket.secret) {
      const cid = `ticket-${i + 1}@openodeon`;
      inline.push({
        cid,
        filename: `ticket-${i + 1}.png`,
        contentType: "image/png",
        content: qrPng(ticket.secret),
      });
      card.push(
        `<img src="cid:${cid}" width="246" height="246" alt="${esc(title)}" style="display:block;margin:0 0 8px;border:0;background:#ffffff;width:246px;height:246px">`,
      );
    }
    if (ticket.shareUrl) {
      text.push(t(M.share, { url: ticket.shareUrl }));
      card.push(
        `<p style="margin:0;font-size:14px">${link(t(M.shareTicket), ticket.shareUrl)}</p>`,
      );
    }
    text.push("");
    html.push(frame(card));
  });
  const receipt = m.view.receipt;
  if (receipt) {
    const amount = (n: number) => money(n, receipt.currency, m.locale);
    const head =
      receipt.number !== undefined ? t(M.receipt, { number: String(receipt.number) }) : "";
    const seller = [receipt.seller.legalName, receipt.seller.streetAddress, receipt.seller.taxId]
      .filter(Boolean)
      .map((s) => line(s!));
    // What a code took off, as the order page says it.
    const off = m.view.lines.reduce((n, l) => n + l.discount * l.quantity, 0);
    const discount =
      off > 0 && m.view.discountCode
        ? t(M.discount, { amount: amount(off), code: line(m.view.discountCode) })
        : null;
    const taxes = receipt.taxes
      .filter((x) => x.tax > 0)
      .map((x) => t(M.tax, { rate: String(x.rate), amount: amount(x.tax) }));
    const notes = [...(discount ? [discount] : []), ...taxes];
    text.push(
      ...(head ? [head] : []),
      ...seller,
      "",
      ...receipt.lines.map((l) => `${bought(l)}  ${amount(l.total)}`),
      t(M.total, { amount: amount(receipt.total) }),
      ...notes,
      "",
    );
    html.push(
      `<div style="margin:32px 0 0">`,
      ...(head || seller.length ? [lines(seller, head || undefined)] : []),
      amounts([
        ...receipt.lines.map((l) => ({ label: bought(l), amount: amount(l.total) })),
        { label: t(M.totalLabel), amount: amount(receipt.total), total: true },
      ]),
      ...(notes.length ? [quiet(notes.map(esc).join("<br>"))] : []),
      `</div>`,
    );
  }
  // The author attribution every confirmation carries unless the organization is white-labeled
  // under the install's commercial license.
  if (m.attribution) {
    const built = t(M.attribution);
    text.push(`${built}: ${ATTRIBUTION_URL}`, "");
    html.push(
      `<p class="quiet" style="margin:32px 0 0;font-size:12px;color:#6c6f74"><a href="${esc(ATTRIBUTION_URL)}" style="color:inherit;text-decoration:none">${esc(built)}</a></p>`,
    );
  }
  return {
    to: [m.email!],
    subject,
    text: `${text.join("\n")}\n`,
    ...mailHtml({ locale: m.locale, subject, head: { name: event }, body: html, inline }),
    ...from(identity),
  };
}

/**
 * The mail of a refund: staff's, or an automatic one with its reason. A refund that took a
 * receipt (E4) carries it: its number and date, the seller, the receipt it refunds, the tickets
 * whose money went back and their tax per rate.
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
  const event = line(o.eventName);
  const subject = t(M.refundSubject, { event });
  const body =
    r.source === "staff"
      ? M.refundStaff
      : r.reason === "duplicate"
        ? M.refundDuplicate
        : r.reason === "cancelled"
          ? M.refundCancelled
          : M.refundLate;
  const said = t(body, { code: r.code, amount: money(r.amount, r.currency, o.locale) });
  const receipt = o.receipt ? refundReceipt(o.receipt, o, t) : null;
  return {
    to: [r.email],
    subject,
    text: [
      said,
      "",
      ...(receipt ? [...receipt.text, ""] : []),
      ...(o.orderUrl ? [o.orderUrl, ""] : []),
    ].join("\n"),
    ...mailHtml({
      locale: o.locale,
      subject,
      head: { name: event },
      body: [
        p(said),
        ...(o.orderUrl ? [button(t(M.viewOrder), o.orderUrl)] : []),
        ...(receipt ? [`<div style="margin:32px 0 0">`, ...receipt.html, `</div>`] : []),
      ],
    }),
    ...from(identity),
  };
}

/** A refund's receipt, as the lines of the text and as the pieces of the HTML. */
function refundReceipt(
  r: RefundReceipt,
  o: { locale: string; timeZone: string; seller?: Receipt["seller"] | undefined },
  t: Translator["t"],
): { text: string[]; html: string[] } {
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
  const number = r.number !== undefined ? t(M.refundReceipt, { number: String(r.number) }) : "";
  const about = [
    t(M.refundIssued, { date }),
    ...(r.refunds !== undefined ? [t(M.refundOf, { number: String(r.refunds) })] : []),
    ...seller,
  ];
  const taxes = r.taxes
    .filter((x) => x.tax > 0)
    .map((x) => t(M.refundTax, { rate: String(x.rate), amount: m(x.tax) }));
  return {
    text: [
      ...(number ? [number] : []),
      ...about,
      "",
      ...r.lines.map((l) => `${bought(l)}  ${m(l.total)}`),
      t(M.refundTotal, { amount: m(r.amount) }),
      ...taxes,
    ],
    html: [
      lines(about, number || undefined),
      amounts([
        ...r.lines.map((l) => ({ label: bought(l), amount: m(l.total) })),
        { label: t(M.refundedLabel), amount: m(r.amount), total: true },
      ]),
      ...(taxes.length ? [quiet(taxes.map(esc).join("<br>"))] : []),
    ],
  };
}

/**
 * The code that links an app install to an address (My tickets): the code in the subject, so a
 * notification shows it, then the same lines as plain text and as HTML, the code first and alone
 * on its line, with no link to click, as the sign-in mail.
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
  return {
    to: [m.to],
    subject,
    text: [intro, "", m.code, "", validity, "", ignore, ""].join("\n"),
    ...mailHtml({
      locale: m.locale,
      subject,
      head: { name: event },
      body: [p(intro), code(m.code), p(validity), quiet(esc(ignore))],
    }),
    ...from(m.identity),
  };
}

/** The links of a buyer's orders, one a line, each named by its order's code. */
const orderLinks = (orders: readonly { code: string; url: string }[], t: Translator["t"]) =>
  `<p style="margin:0 0 16px">${orders
    .map((o) => link(t(M.orderCode, { code: o.code }), o.url))
    .join("<br>")}</p>`;

/** The mail of "find my orders". */
export function lookupMail(
  orders: readonly { code: string; url: string }[],
  o: { email: string; eventName: string; locale: string },
  identity: MailIdentity,
): MailMessage {
  const { t } = createI18n("site", o.locale);
  const event = line(o.eventName);
  const subject = t(M.lookupSubject, { event });
  return {
    to: [o.email],
    subject,
    text: [
      t(M.lookupIntro, { event }),
      "",
      ...orders.map((x) => t(M.lookupOrder, { code: x.code, url: x.url })),
      "",
      t(M.lookupIgnore),
      "",
    ].join("\n"),
    ...mailHtml({
      locale: o.locale,
      subject,
      head: { name: event },
      body: [p(t(M.lookupIntro, { event })), orderLinks(orders, t), quiet(esc(t(M.lookupIgnore)))],
    }),
    ...from(identity),
  };
}

/**
 * Staff's mail to a buyer of one session's tickets: the subject and text they wrote (one line for
 * the subject), then the links of the recipient's orders. The HTML keeps their paragraphs and
 * line breaks and nothing else: what they typed is text, never markup.
 */
export function holderMail(
  m: { email: string; subject: string; body: string; locale: string; eventName: string },
  orders: readonly { code: string; url: string }[],
  identity: MailIdentity,
): MailMessage {
  const { t } = createI18n("site", m.locale);
  const subject = line(m.subject);
  const body = m.body.replace(/\r\n?/g, "\n").trimEnd();
  return {
    to: [m.email],
    subject,
    text: [
      body,
      "",
      ...(orders.length ? ["--", ...orders.map((o) => t(M.lookupOrder, o)), ""] : []),
    ].join("\n"),
    ...mailHtml({
      locale: m.locale,
      subject,
      head: { name: m.eventName },
      body: [
        ...body
          .split(/\n{2,}/)
          .map((part) => `<p style="margin:0 0 16px">${esc(part).replace(/\n/g, "<br>")}</p>`),
        ...(orders.length ? [orderLinks(orders, t)] : []),
      ],
    }),
    ...from(identity),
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
  openButton: msg("admin.mail.open", "Open in openodeon"),
};

/** The mail to staff of a dispute opened or closed. */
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
  const subject = t(d.change === "created" ? D.createdSubject : D.closedSubject, vars);
  const said = t(d.change === "created" ? D.created : D.closed, vars);
  return {
    to: d.to,
    subject,
    text: [said, "", t(D.open, { url: d.url }), ""].join("\n"),
    ...mailHtml({
      locale: d.locale,
      subject,
      head: "openodeon",
      body: [p(said), button(t(D.openButton), d.url)],
    }),
    ...from(identity),
  };
}
