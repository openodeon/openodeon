/** The dialogs of an order's page: which one is open, and each but the refund's. */
import type { OrderDetail, Ticket } from "@openodeon/sdk";
import { Alert, Field, Input } from "@openodeon/ui";
import { api } from "../../api/client.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { AdmitTicketDialog } from "../checkin.tsx";
import { ActionDialog, FieldCheckbox, TK, useMoney } from "../shared.tsx";
import { useCancel, useEmailForm, useRemoveOrder, useSimpleAction } from "./hooks.ts";
import { refundable, type Dialog } from "./model.ts";
import { RefundDialog } from "./refund-dialog.tsx";
import { OD } from "./strings.ts";

/** The dialog open over the order's page, if any. */
export function OrderDialogs({
  detail: d,
  dialog,
  setDialog,
}: {
  detail: OrderDetail;
  dialog: Dialog | null;
  setDialog: (dialog: Dialog | null) => void;
}) {
  const t = useT();
  const money = useMoney();
  const o = d.order;
  const cur = o.currency;
  const stripePaid = d.payments.some((p) => p.provider === "stripe" && p.state === "confirmed");
  return dialog?.kind === "email" ? (
    <EmailDialog detail={d} onClose={() => setDialog(null)} />
  ) : dialog?.kind === "resend" ? (
    <SimpleAction
      detail={d}
      title={t(OD.resendTitle)}
      body={t(OD.resendBody, { email: o.email ?? "" })}
      label={t(OD.resend)}
      done={t(OD.resent)}
      run={() => api.orders.resend(o.id)}
      onClose={() => setDialog(null)}
    />
  ) : dialog?.kind === "markPaid" ? (
    <SimpleAction
      detail={d}
      title={t(OD.markPaidTitle)}
      body={t(OD.markPaidBody, { amount: money(Math.max(0, o.total - o.paid), cur) })}
      label={t(OD.markPaid)}
      done={t(OD.markedPaid)}
      run={() => api.orders.markPaid(o.id)}
      onClose={() => setDialog(null)}
    />
  ) : dialog?.kind === "cancel" ? (
    <CancelDialog detail={d} onClose={() => setDialog(null)} />
  ) : dialog?.kind === "cancelTicket" ? (
    <CancelDialog detail={d} ticket={dialog.ticket} onClose={() => setDialog(null)} />
  ) : dialog?.kind === "refund" ? (
    <RefundDialog
      detail={d}
      only={dialog.ticket}
      stripe={stripePaid}
      tickets={d.tickets.filter(refundable)}
      onClose={() => setDialog(null)}
    />
  ) : dialog?.kind === "remove" ? (
    <RemoveDialog detail={d} onClose={() => setDialog(null)} />
  ) : dialog?.kind === "checkIn" ? (
    <AdmitTicketDialog ticket={dialog.ticket} onClose={() => setDialog(null)} />
  ) : null;
}

/** A question, then a write that answers the order, closing on success. */
function SimpleAction({
  title,
  body,
  label,
  done,
  run,
  onClose,
  destructive,
}: {
  detail: OrderDetail;
  title: string;
  body: string;
  label: string;
  done: string;
  run: () => Promise<unknown>;
  onClose: () => void;
  destructive?: boolean;
}) {
  const t = useT();
  const w = useSimpleAction({ run, done, onClose });
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={title}
      description={body}
      actionLabel={label}
      cancelLabel={t(OD.close)}
      busy={w.isPending}
      destructive={destructive}
      onAction={() => w.mutate()}
    >
      {w.error ? <Alert tone="danger">{errorMessage(t, w.error)}</Alert> : null}
    </ActionDialog>
  );
}

function EmailDialog({ detail, onClose }: { detail: OrderDetail; onClose: () => void }) {
  const t = useT();
  const o = detail.order;
  const {
    email,
    setEmail,
    revoke,
    setRevoke,
    sendsMail,
    resend,
    setResend,
    tried,
    setTried,
    bad,
    w,
  } = useEmailForm(detail, onClose);
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={t(OD.emailTitle)}
      description={t(OD.emailBody)}
      actionLabel={t(OD.save)}
      cancelLabel={t(OD.close)}
      busy={w.isPending}
      onAction={() => {
        setTried(true);
        if (!bad) w.mutate();
      }}
    >
      <div className="flex flex-col gap-4">
        <Field label={t(OD.newEmail)} error={tried && bad ? t(OD.emailInvalid) : undefined}>
          <Input
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label={t(OD.revoke)} help={t(OD.revokeHelp)} inline>
          <FieldCheckbox checked={revoke} onChange={setRevoke} />
        </Field>
        {o.state === "paid" ? (
          <Field
            label={t(OD.resendNew)}
            help={sendsMail ? t(OD.resendNewHelp) : t(TK.noMail)}
            inline
          >
            <FieldCheckbox checked={resend} onChange={setResend} disabled={!sendsMail} />
          </Field>
        ) : null}
        {revoke && !resend ? <Alert tone="warning">{t(OD.revokeAlone)}</Alert> : null}
        {w.error ? <Alert tone="danger">{errorMessage(t, w.error)}</Alert> : null}
      </div>
    </ActionDialog>
  );
}

/** Cancel the order, or one of its tickets, with or without giving their stock back. */
function CancelDialog({
  detail,
  ticket,
  onClose,
}: {
  detail: OrderDetail;
  ticket?: Ticket;
  onClose: () => void;
}) {
  const t = useT();
  const o = detail.order;
  const { release, setRelease, w } = useCancel(detail, ticket, onClose);
  const pending = !ticket && o.state === "pending";
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={ticket ? t(OD.cancelTicketTitle) : t(OD.cancelOrderTitle, { code: o.code })}
      description={
        ticket
          ? t(OD.cancelTicketBody, { name: ticket.holderName ?? ticket.name })
          : pending
            ? t(OD.cancelPendingBody)
            : t(OD.cancelOrderBody)
      }
      actionLabel={ticket ? t(OD.cancelTicket) : t(OD.cancelOrder)}
      cancelLabel={t(OD.keep)}
      destructive
      busy={w.isPending}
      onAction={() => w.mutate()}
    >
      {pending ? null : (
        <Field label={t(OD.releaseStock)} help={t(OD.releaseStockHelp)} inline>
          <FieldCheckbox checked={release} onChange={setRelease} />
        </Field>
      )}
      {w.error ? <Alert tone="danger">{errorMessage(t, w.error)}</Alert> : null}
    </ActionDialog>
  );
}

function RemoveDialog({ detail, onClose }: { detail: OrderDetail; onClose: () => void }) {
  const t = useT();
  const o = detail.order;
  const w = useRemoveOrder(detail);
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={t(OD.removeTitle, { code: o.code })}
      description={t(OD.removeBody)}
      actionLabel={t(OD.remove)}
      cancelLabel={t(OD.keep)}
      destructive
      busy={w.isPending}
      onAction={() => w.mutate()}
    >
      {w.error ? <Alert tone="danger">{errorMessage(t, w.error)}</Alert> : null}
    </ActionDialog>
  );
}
