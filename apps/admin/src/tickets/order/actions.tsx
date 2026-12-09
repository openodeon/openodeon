/** What staff do to an order: the bar of its actions, and the two buttons its alerts carry. */
import type { OrderDetail } from "@openodeon/sdk";
import { Button } from "@openodeon/ui";
import { Ban, CircleDollarSign, Eye, LockOpen, Mail, Pencil, Trash2, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { TK, useSendsMail } from "../shared.tsx";
import { useReviewed, useUnblock } from "./hooks.ts";
import { canRefundState as refundState, type Dialog } from "./model.ts";
import { OD } from "./strings.ts";

/** The actions the order's state and the role allow, and a line naming those the role does not hold. */
export function ActionBar({
  detail: d,
  setDialog,
}: {
  detail: OrderDetail;
  setDialog: (dialog: Dialog) => void;
}) {
  const t = useT();
  const sendsMail = useSendsMail();
  const f = useFormat();
  const { can } = useOrg();
  const o = d.order;
  const write = can("orders:write");
  const issue = can("orders:issue");
  const refund = can("orders:refund");
  const canRefundState = refundState(o);
  const missing = [
    !write ? t(OD.cannotWrite) : null,
    !issue && ["held", "pending", "expired"].includes(o.state) ? t(OD.cannotIssue) : null,
    !refund && canRefundState ? t(OD.cannotRefund) : null,
  ].filter((x): x is string => Boolean(x));

  const actions: ReactNode[] = [];
  if (write && !o.anonymizedAt)
    actions.push(
      <Button key="email" variant="outline" onClick={() => setDialog({ kind: "email" })}>
        <Pencil aria-hidden="true" />
        {t(OD.editEmail)}
      </Button>,
    );
  if (write && o.state === "paid")
    actions.push(
      <Button
        key="resend"
        variant="outline"
        disabled={!o.email || !sendsMail}
        title={!sendsMail ? t(TK.noMail) : o.email ? undefined : t(OD.noEmail)}
        onClick={() => setDialog({ kind: "resend" })}
      >
        <Mail aria-hidden="true" />
        {t(OD.resend)}
      </Button>,
    );
  if (issue && ["held", "pending", "expired"].includes(o.state))
    actions.push(
      <Button key="paid" variant="outline" onClick={() => setDialog({ kind: "markPaid" })}>
        <CircleDollarSign aria-hidden="true" />
        {t(OD.markPaid)}
      </Button>,
    );
  if (refund && canRefundState)
    actions.push(
      <Button key="refund" variant="outline" onClick={() => setDialog({ kind: "refund" })}>
        <Undo2 aria-hidden="true" />
        {t(OD.refund)}
      </Button>,
    );
  if (write && (o.state === "paid" || o.state === "pending"))
    actions.push(
      <Button key="cancel" variant="outline" onClick={() => setDialog({ kind: "cancel" })}>
        <Ban aria-hidden="true" />
        {t(OD.cancelOrder)}
      </Button>,
    );
  if (write && o.test)
    actions.push(
      <Button key="remove" variant="ghost" onClick={() => setDialog({ kind: "remove" })}>
        <Trash2 aria-hidden="true" />
        {t(OD.remove)}
      </Button>,
    );

  return actions.length || missing.length ? (
    <section aria-label={t(OD.actions)} className="flex flex-col gap-2">
      {actions.length ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      {missing.length ? (
        <p className="text-sm text-muted-foreground">
          {t(OD.cannot)} {f.list(missing)}.
        </p>
      ) : null}
    </section>
  ) : null;
}

export function ReviewedButton({ order }: { order: OrderDetail }) {
  const t = useT();
  const w = useReviewed(order);
  return (
    <Button size="sm" variant="outline" onClick={() => w.mutate()} disabled={w.isPending}>
      <Eye aria-hidden="true" />
      {t(OD.reviewed)}
    </Button>
  );
}

export function UnblockButton({ order }: { order: OrderDetail }) {
  const t = useT();
  const { latest, won, w } = useUnblock(order);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        onClick={() => w.mutate()}
        disabled={!won || w.isPending}
        aria-describedby={won ? undefined : "unblock-why"}
      >
        <LockOpen aria-hidden="true" />
        {t(OD.unblock)}
      </Button>
      {!won && latest ? (
        <span id="unblock-why" className="text-sm">
          {t(OD.unblockWait, { status: latest.status })}
        </span>
      ) : null}
    </div>
  );
}
