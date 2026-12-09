/**
 * A session's buyers, under its Tickets part in the session's screen, for who reads orders: a link
 * to the session's orders, its door list (CSV, or a page to print), and, with `orders:write`, a
 * mail to everyone holding a valid ticket for it (G2), for a move or a cancellation. The mail goes
 * to each buyer's address once, with the links of their orders; the dialog says how many addresses
 * it goes to before sending, and the server allows three per session in a day. On an install that
 * sends no mail the button is off and says why.
 */
import { msg } from "@openodeon/i18n";
import { SESSION_MAIL_BODY_MAX, SESSION_MAIL_SUBJECT_MAX } from "@openodeon/schema";
import { Alert, Button, Field, Input, Textarea } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Mail } from "lucide-react";
import { useState } from "react";
import { api, errorCode, OdeonApiError } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { F } from "../forms/schema-form.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useNow } from "../shell/now.ts";
import { useTicketPaths } from "./paths.ts";
import { orderKeys } from "./queries.ts";
import { DoorLists } from "./reports.tsx";
import { ActionDialog, TK, useSendsMail } from "./shared.tsx";

export const SO = {
  heading: msg("admin.tickets.session_orders.heading", "Buyers"),
  orders: msg("admin.tickets.session_orders.orders", "Orders for this session"),
  door: msg("admin.tickets.session_orders.door", "Door list"),
  mail: msg("admin.tickets.session_orders.mail", "Mail the ticket holders"),
  mailHelp: msg(
    "admin.tickets.session_orders.mail_help",
    "For a move or a cancellation: one mail to each buyer of a valid ticket, with the links to their orders. At most 3 mails per session in 24 hours.",
  ),
  mailTitle: msg("admin.tickets.session_orders.mail_title", "Mail the ticket holders"),
  mailBody: msg(
    "admin.tickets.session_orders.mail_body",
    "Goes now to every address of a paid order with a valid ticket for this session, once per address, from your organization's mail address. Test orders are left out. A session can be mailed 3 times in 24 hours.",
  ),
  subject: msg("admin.tickets.session_orders.subject", "Subject"),
  text: msg("admin.tickets.session_orders.text", "Message"),
  textHelp: msg(
    "admin.tickets.session_orders.text_help",
    "Plain text. Each buyer's order links are added under it.",
  ),
  send: msg("admin.tickets.session_orders.send", "Send"),
  recipients: msg(
    "admin.tickets.session_orders.recipients",
    "{count, plural, =0 {No one holds a valid ticket for this session yet: the mail would go to no one.} one {It goes to # address.} other {It goes to # addresses.}}",
  ),
  sent: msg(
    "admin.tickets.session_orders.sent",
    "{count, plural, =0 {No one holds a ticket for this session: no mail was sent.} one {Mail on its way to # address.} other {Mail on its way to # addresses.}}",
  ),
  required: msg("admin.form.error.required", "Fill in this field."),
  limited: msg(
    "admin.tickets.session_orders.limited",
    "This session was mailed 3 times in the last 24 hours. Try again {when}.",
  ),
  later: msg("admin.tickets.session_orders.later", "later"),
  cancel: msg("admin.tickets.cancel", "Cancel"),
};

export function SessionOrdersCard({ sessionId }: { sessionId: string }) {
  const t = useT();
  const { can } = useOrg();
  const paths = useTicketPaths();
  const sendsMail = useSendsMail();
  const [mailing, setMailing] = useState(false);
  if (!can("orders:read")) return null;
  return (
    <section
      aria-labelledby="session-orders-heading"
      className="flex flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-6"
      data-testid="session-orders"
    >
      <h2 id="session-orders-heading" className="text-base font-semibold">
        {t(SO.heading)}
      </h2>
      <div>
        <Link
          to={paths.orders}
          search={{ session: sessionId } as never}
          className="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
        >
          {t(SO.orders)}
          <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
        </Link>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t(SO.door)}</h3>
        <DoorLists session={sessionId} />
      </div>
      {can("orders:write") ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">{t(SO.mailHelp)}</p>
          <Button variant="outline" onClick={() => setMailing(true)} disabled={!sendsMail}>
            <Mail aria-hidden="true" />
            {t(SO.mail)}
          </Button>
          {sendsMail ? null : <p className="text-sm text-muted-foreground">{t(TK.noMail)}</p>}
          {mailing ? (
            <MailHoldersDialog sessionId={sessionId} onClose={() => setMailing(false)} />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function MailHoldersDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const count = useQuery({
    queryKey: orderKeys.mailHolders(org.id, sessionId),
    queryFn: () => api.sessions.mailHoldersCount(sessionId),
  });
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [tried, setTried] = useState(false);
  const w = useWrite({
    run: () => api.sessions.mailHolders(sessionId, { subject: subject.trim(), body: body.trim() }),
    done: (r) => ({
      title: t(SO.sent, { count: r.recipients }),
      tone: r.recipients ? "success" : "info",
    }),
    after: onClose,
    failure: "inline",
  });
  const subjectBad = subject.trim() === "";
  const bodyBad = body.trim() === "";
  const retryAfter =
    w.error instanceof OdeonApiError && typeof w.error.details.retryAfter === "number"
      ? w.error.details.retryAfter
      : null;
  // When the limit lifts, counted from the refusal's arrival and not from each drawing of it.
  const now = useNow();
  const [limit, setLimit] = useState<{ error: unknown; until: number | null } | null>(null);
  if ((w.error ?? null) !== (limit?.error ?? null)) {
    setLimit(
      w.error
        ? { error: w.error, until: retryAfter !== null ? now + retryAfter * 1000 : null }
        : null,
    );
  }
  const until = limit?.until ?? null;
  const failure =
    w.error && errorCode(w.error) === "rate_limited"
      ? t(SO.limited, {
          when: until !== null ? f.relative(new Date(until).toISOString()) : t(SO.later),
        })
      : w.error
        ? errorMessage(t, w.error)
        : null;
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={t(SO.mailTitle)}
      description={t(SO.mailBody)}
      actionLabel={t(SO.send)}
      cancelLabel={t(SO.cancel)}
      busy={w.isPending}
      disabled={count.data?.recipients === 0}
      onAction={() => {
        setTried(true);
        if (!subjectBad && !bodyBad) w.mutate();
      }}
    >
      <div className="flex flex-col gap-4">
        {count.data ? (
          <p className="text-sm font-medium" role="status">
            {t(SO.recipients, { count: count.data.recipients })}
          </p>
        ) : null}
        <Field
          label={t(SO.subject)}
          error={tried && subjectBad ? t(SO.required) : undefined}
          requiredLabel={t(F.required)}
        >
          <Input
            value={subject}
            maxLength={SESSION_MAIL_SUBJECT_MAX}
            onChange={(e) => setSubject(e.target.value)}
          />
        </Field>
        <Field
          label={t(SO.text)}
          help={tried && bodyBad ? undefined : t(SO.textHelp)}
          error={tried && bodyBad ? t(SO.required) : undefined}
          requiredLabel={t(F.required)}
        >
          <Textarea
            rows={8}
            value={body}
            maxLength={SESSION_MAIL_BODY_MAX}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </div>
    </ActionDialog>
  );
}
