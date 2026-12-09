import { createI18n, LAUNCH_LOCALES, msg } from "@openodeon/i18n";
import nodemailer from "nodemailer";
import type { Config } from "./config.ts";
import type { Logger } from "./log.ts";

export interface SignInCode {
  email: string;
  otp: string;
  type: string;
  /** The language of the mail (`signInLocale`). English when absent. */
  locale?: string;
}

export type SendSignInCode = (msg: SignInCode) => Promise<void>;

/** An image an HTML mail shows inline: `<img src="cid:{cid}">` (multipart/related). */
export interface MailInline {
  cid: string;
  filename: string;
  contentType: "image/png";
  content: Uint8Array;
}

/**
 * A mail: plain text, and with `html` multipart/alternative with the text, its `inline` images
 * attached as multipart/related parts its HTML names by `cid:` (never a `data:` address, which
 * Gmail and Outlook strip).
 */
export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  inline?: MailInline[];
  replyTo?: string;
  /**
   * The name it goes out under, for mail sent on an organization's behalf. The
   * address stays the install's `ODEON_MAIL_FROM`, which SPF and DKIM cover.
   */
  fromName?: string;
}

/** The address of `ODEON_MAIL_FROM`, which may be `Name <address>` or the address alone. */
export function senderAddress(from: string): string {
  const m = /<([^<>]+)>\s*$/.exec(from);
  return (m ? m[1]! : from).trim();
}

/** No control character: nothing that could end a header line (the API refuses them already). */
const CONTROL = /\p{Cc}/gu;
/** One plain address, as the organization's reply address is checked when it is written. */
const PLAIN_ADDRESS = /^[^\s\p{Cc}<>(),;:"@]+@[^\s\p{Cc}<>(),;:"@]+\.[^\s\p{Cc}<>(),;:"@]+$/u;

/**
 * The `from` and `replyTo` nodemailer gets. The name is passed as a name, which nodemailer quotes
 * or encodes, never pasted into a header; a name or reply address that is not clean (it never is,
 * the database checks both) is dropped rather than sent.
 */
export function envelope(
  from: string,
  m: Pick<MailMessage, "fromName" | "replyTo">,
): { from: string | { name: string; address: string }; replyTo?: string } {
  const name = m.fromName?.replace(CONTROL, " ").trim();
  return {
    from: name ? { name, address: senderAddress(from) } : from,
    ...(m.replyTo && PLAIN_ADDRESS.test(m.replyTo) ? { replyTo: m.replyTo } : {}),
  };
}

const S = {
  subject: msg("admin.signin.mail.subject", "{code} is your openodeon sign-in code"),
  intro: msg("admin.signin.mail.intro", "Enter this code to sign in to openodeon:"),
  validity: msg("admin.signin.mail.validity", "It is valid for ten minutes."),
  ignore: msg(
    "admin.signin.mail.ignore",
    "If you did not ask for this code, you can ignore this email. Nobody can sign in without it, so do not share it with anyone.",
  ),
};

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/**
 * The language of a sign-in mail: the account's admin language when it chose one, then the first
 * launch locale of the browser's `Accept-Language`, then English.
 */
export function signInLocale(adminLocale: string | null | undefined, acceptLanguage = ""): string {
  if (adminLocale) return adminLocale;
  const wanted = acceptLanguage
    .split(",")
    .map((p) => p.split(";")[0]!.trim().toLowerCase().split("-")[0]!)
    .filter(Boolean);
  return wanted.find((l) => (LAUNCH_LOCALES as readonly string[]).includes(l)) ?? "en";
}

/**
 * The sign-in mail: the code in the subject, so a notification shows it, then the same four lines
 * as plain text and as HTML. No link and no image: the code is typed where it was asked for, and
 * a mail with nothing to click teaches nobody to click. The HTML sets no colours of its own but
 * one grey, so it reads in a light and in a dark client.
 */
export function signInCodeMessage(
  code: string,
  locale = "en",
): { subject: string; text: string; html: string } {
  const { t } = createI18n("admin", locale);
  const subject = t(S.subject, { code });
  const [intro, validity, ignore] = [t(S.intro), t(S.validity), t(S.ignore)];
  const p = 'style="margin:0 0 16px"';
  return {
    subject,
    text: [intro, "", code, "", validity, "", ignore, ""].join("\n"),
    html: [
      "<!doctype html>",
      `<html lang="${esc(locale)}">`,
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
      `<p style="margin:0 0 16px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:6px">${esc(code)}</p>`,
      `<p ${p}>${esc(validity)}</p>`,
      `<p style="margin:0;font-size:14px;color:#6b7280">${esc(ignore)}</p>`,
      "</div>",
      "</body>",
      "</html>",
      "",
    ].join("\n"),
  };
}

/**
 * What marks a mail as written by a machine, so that out-of-office and other automatic replies
 * are not sent back to it (RFC 3834; the second is what Exchange reads).
 */
const AUTOMATIC = { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" };

/**
 * The server's mail: one pooled SMTP transport for everything it sends, the sign-in codes, the
 * form notifications and the buyers' mails of ticketing. Mail sent on an organization's behalf carries its name and reply
 * address; sign-in codes are nobody's and keep the install's `ODEON_MAIL_FROM`.
 *
 * Without SMTP configured nothing is sent. A sign-in code is written to the log instead, which is
 * how a fresh install and the tests sign in; any other mail is the caller's to skip (`configured`).
 */
export interface Mailer {
  /** Whether mail leaves the server (`ODEON_SMTP_URL`). */
  readonly configured: boolean;
  /** Sends a sign-in code (`signInCodeMessage`), in the message's language. */
  sendSignInCode: SendSignInCode;
  /** Sends a mail. Throws when SMTP refuses it, or when none is configured. */
  send(message: MailMessage): Promise<void>;
}

export function createMailer(mail: Config["mail"], log: Logger): Mailer {
  if (mail.kind === "log") {
    return {
      configured: false,
      sendSignInCode: async ({ email, otp, type }) => log.info("auth.otp", { email, otp, type }),
      send: () => Promise.reject(new Error("mail is not configured")),
    };
  }
  // Pooled: a burst of confirmation mails reuses a few connections instead of one each.
  const transport = nodemailer.createTransport({ url: mail.url, pool: true, maxConnections: 5 });
  return {
    configured: true,
    async sendSignInCode({ email, otp, locale }) {
      await transport.sendMail({
        from: mail.from,
        to: email,
        headers: AUTOMATIC,
        ...signInCodeMessage(otp, locale),
      });
    },
    async send({ to, subject, text, html, inline, replyTo, fromName }) {
      await transport.sendMail({
        ...envelope(mail.from, { fromName, replyTo }),
        to,
        subject,
        text,
        ...(html ? { html } : {}),
        ...(inline?.length
          ? {
              attachments: inline.map((a) => ({
                cid: a.cid,
                filename: a.filename,
                contentType: a.contentType,
                content: Buffer.from(a.content),
                contentDisposition: "inline" as const,
              })),
            }
          : {}),
      });
    },
  };
}
