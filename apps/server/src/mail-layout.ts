/**
 * The one layout of every HTML mail the server sends, and the few pieces a mail is made of: a
 * paragraph, a quieter note, a code to type, a button, a ticket's frame, a table of amounts.
 *
 * It is the identity's, as far as a mail client lets it be: greys and graphite, no accent hue, one
 * column of text at the reader's own size. Nothing is loaded from another host (an image is a part
 * of the mail, named by `cid:`), so a mail reads the same with remote content blocked, and the
 * faces are the reader's system's: a mail client loads no web font.
 *
 * Light and dark: a mail sets its own ground and its own text colour, never one without the other,
 * so no client pairs its ground with the mail's text or the other way round. Inline they are the
 * light ones; the one `<style>` rule gives each colour its dark counterpart, for the clients that
 * read `prefers-color-scheme` (Apple Mail, Outlook for Mac). Gmail reads no such rule and darkens
 * the light colours itself. Every style a mail needs to be read is inline, since some clients drop
 * `<style>`.
 *
 * What heads a mail says whose it is: openodeon's mark on the mails to an organization's staff,
 * the event's name on the mails to its buyers, which go out in the organization's name.
 */
import type { MailInline } from "./mail.ts";
import { MARK_PNG_BASE64 } from "./mail-mark.ts";

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/** One line: no line break a value could add to the mail's own lines. */
export const line = (s: string) => s.replace(/\s+/g, " ").trim();

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif" as const;
const TEXT = `font-family:${FONT};font-size:16px;line-height:1.5`;
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" as const;
/** The column's width: a line of about 70 characters at 16 px. */
const WIDTH = 560;

/** The identity's tones a mail uses: graphite, slate, stone, chalk, and the admin's two borders. */
const GRAPHITE = "#2a2b2e";
const SLATE = "#6c6f74";
const STONE = "#9c9ea2";
const CHALK = "#f4f4f2";
const BORDER = "#dededc";
const BORDER_DARK = "#46484c";

/** The ground and the text, light then dark: the admin's surface and foreground in each theme. */
const GROUND = "#ffffff";
const GROUND_DARK = "#1b1c1e";
const INK_DARK = "#ededeb";
const PAGE = `background:${GROUND};color:${GRAPHITE}`;

const DARK = [
  "@media (prefers-color-scheme:dark){",
  `.page{background:${GROUND_DARK}!important;color:${INK_DARK}!important}`,
  `.quiet{color:${STONE}!important}`,
  `.button{background:${CHALK}!important}`,
  `.button a{color:${GRAPHITE}!important}`,
  `.frame,.rule{border-color:${BORDER_DARK}!important}`,
  "}",
].join("");

const MARK_CID = "mark@openodeon";

/** A paragraph of the mail's own words. */
export const p = (text: string) => `<p style="margin:0 0 16px">${esc(text)}</p>`;

/** A paragraph in bold: what must not be missed (a test order). */
export const notice = (text: string) =>
  `<p style="margin:0 0 16px;font-weight:600">${esc(text)}</p>`;

/** A quieter paragraph: what can be read last (who may ignore the mail, the attribution). */
export const quiet = (html: string) =>
  `<p class="quiet" style="margin:0 0 16px;font-size:14px;color:${SLATE}">${html}</p>`;

/** A link in the text's own colour, underlined: the identity has no accent hue. */
export const link = (label: string, url: string) =>
  `<a href="${esc(url)}" style="color:inherit;text-decoration:underline">${esc(label)}</a>`;

/**
 * A code to type, alone on its line and written as one run of characters, which is what a mail
 * client's "copy code" and a system's code autofill look for: the spacing is the font's, not
 * spaces between the digits.
 */
export const code = (value: string) =>
  `<p style="margin:0 0 16px;font-family:${MONO};font-size:32px;font-weight:700;letter-spacing:6px">${esc(value)}</p>`;

/**
 * The one thing a mail asks to do. A table cell carries the ground and the link its padding, so
 * the whole button is the link in every client, Outlook's Word engine included.
 */
export const button = (label: string, url: string) =>
  [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">',
    `<tr><td class="button" bgcolor="${GRAPHITE}" style="background:${GRAPHITE};border-radius:8px">`,
    `<a href="${esc(url)}" style="display:inline-block;padding:11px 20px;font-weight:600;color:#ffffff;text-decoration:none">${esc(label)}</a>`,
    "</td></tr>",
    "</table>",
  ].join("\n");

/** A frame around what belongs together: one ticket. */
export const frame = (html: string[]) =>
  [
    `<div class="frame" style="margin:0 0 16px;padding:16px;border:1px solid ${BORDER};border-radius:8px">`,
    ...html,
    "</div>",
  ].join("\n");

/**
 * Amounts under one another: each row a description and its amount, the amount at the end of the
 * line and never wrapped. A `total` row is in bold under a rule.
 */
export function amounts(rows: readonly { label: string; amount: string; total?: boolean }[]) {
  return [
    '<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 16px;border-collapse:collapse;font-size:14px">',
    ...rows.map((r) => {
      const cell = r.total
        ? `class="rule" style="padding:8px 0 4px;border-top:1px solid ${BORDER};font-weight:600`
        : `style="padding:4px 0`;
      return `<tr><td ${cell};vertical-align:top">${esc(r.label)}</td><td align="right" ${cell};padding-left:16px;vertical-align:top;text-align:right;white-space:nowrap">${esc(r.amount)}</td></tr>`;
    }),
    "</table>",
  ].join("\n");
}

/** Lines of smaller text with no space between them: a seller's name and address. */
export const lines = (values: readonly string[], bold?: string) =>
  `<p style="margin:0 0 12px;font-size:14px">${[
    ...(bold ? [`<strong>${esc(bold)}</strong>`] : []),
    ...values.map(esc),
  ].join("<br>")}</p>`;

/** Whose mail it is: openodeon's, or the named event's or organization's. */
export type MailHead = "openodeon" | { name: string };

export interface MailPage {
  locale: string;
  subject: string;
  head: MailHead;
  /** The mail's pieces, in order. */
  body: string[];
  /** The images the body names by `cid:`. */
  inline?: MailInline[];
}

/** The HTML of a mail and the images it shows inline. */
export function mailHtml(page: MailPage): { html: string; inline: MailInline[] } {
  const own = page.head === "openodeon";
  const head =
    page.head === "openodeon"
      ? `<img src="cid:${MARK_CID}" width="40" height="40" alt="openodeon" style="display:block;margin:0 0 24px;border:0;width:40px;height:40px">`
      : `<p style="margin:0 0 24px;font-size:18px;font-weight:600">${esc(line(page.head.name))}</p>`;
  return {
    html: [
      "<!doctype html>",
      `<html lang="${esc(page.locale)}">`,
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="color-scheme" content="light dark">',
      '<meta name="supported-color-schemes" content="light dark">',
      `<title>${esc(page.subject)}</title>`,
      `<style>${DARK}</style>`,
      "</head>",
      // The text's face, size and colours are on the column as well: some clients keep no style
      // of <body>.
      `<body class="page" style="margin:0;padding:24px;${PAGE};${TEXT}">`,
      // Outlook's Word engine knows no max-width: a table of that width holds the column there.
      `<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${WIDTH}" align="center"><tr><td><![endif]-->`,
      `<div class="page" style="max-width:${WIDTH}px;margin:0 auto;${PAGE};${TEXT}">`,
      head,
      ...page.body,
      "</div>",
      "<!--[if mso]></td></tr></table><![endif]-->",
      "</body>",
      "</html>",
      "",
    ].join("\n"),
    inline: [
      ...(own
        ? [
            {
              cid: MARK_CID,
              filename: "openodeon.png",
              contentType: "image/png" as const,
              content: Buffer.from(MARK_PNG_BASE64, "base64"),
            },
          ]
        : []),
      ...(page.inline ?? []),
    ],
  };
}
