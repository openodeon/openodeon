/* oxlint-disable no-console -- CLI output */
/**
 * Sends one of every mail (`samples.ts`) to the local inbox, to look at a template without making
 * the order, the refund or the dispute that sends it:
 *
 *   pnpm mail:samples                    # every mail, in English
 *   pnpm mail:samples --locale fr        # in another language
 *   pnpm mail:samples --only refund      # the mails whose name has this in it
 *   pnpm mail:samples --smtp smtp://...  # to another SMTP server than the local inbox
 *
 * The inbox is Mailpit, started when it does not run (`@openodeon/demo/inbox`, needs Docker). For
 * each mail it prints how much of its HTML mail clients support, by Mailpit's check, and what a
 * tenth of them or more do not have at all; the inbox's page has the whole check, and shows each
 * mail's HTML, text and headers, on a phone's width too.
 */
import { parseArgs } from "node:util";
import { ensureInbox, htmlCheck, mailsFrom } from "@openodeon/demo/inbox";
import { createLogger } from "../../src/log.ts";
import { createMailer } from "../../src/mail.ts";
import { samples } from "./samples.ts";

const { values } = parseArgs({
  options: {
    locale: { type: "string", default: "en" },
    only: { type: "string" },
    smtp: { type: "string" },
  },
});

const inbox = values.smtp ? undefined : await ensureInbox((s) => console.error(`mail: ${s}`));
const address = "samples@demo.test";
const mailer = createMailer(
  { kind: "smtp", url: values.smtp ?? inbox!.smtpUrl, from: `openodeon samples <${address}>` },
  createLogger(),
);

const wanted = samples(values.locale).filter((s) => !values.only || s.name.includes(values.only));
if (!wanted.length) {
  console.error(`mail: no sample named ${values.only}`);
  process.exit(2);
}
for (const s of wanted) await mailer.send(s.mail);

if (!inbox) {
  console.log(`sent ${wanted.length} mails to ${values.smtp}`);
  process.exit(0);
}
// The inbox lists a mail a moment after it took it.
await new Promise((r) => setTimeout(r, 500));
const sent = (await mailsFrom(inbox, address, wanted.length)).slice(-wanted.length);
for (const [i, s] of wanted.entries()) {
  const mail = sent[i];
  if (!mail) continue;
  const check = await htmlCheck(inbox, mail.ID);
  console.log(`${s.name.padEnd(20)} ${check.supported.toFixed(1)} % supported   ${mail.Subject}`);
  for (const w of check.missing) console.log(`${" ".repeat(20)} ${w}`);
}
console.log(`\n${wanted.length === 1 ? "1 mail" : `${wanted.length} mails`} in ${inbox.url}`);
process.exit(0);
