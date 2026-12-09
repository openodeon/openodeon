/** The audit trail of an order. */
import type { OrderDetail } from "@openodeon/sdk";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useMoney } from "../shared.tsx";
import { Section } from "./section.tsx";
import { OD } from "./strings.ts";

const ACTIONS: Record<string, (typeof OD)[keyof typeof OD]> = {
  "order.create": OD.aCreate,
  "order.update_email": OD.aEmail,
  "order.resend": OD.aResend,
  "order.revoke_links": OD.aRevoke,
  "order.cancel": OD.aCancel,
  "ticket.cancel": OD.aTicketCancel,
  "order.mark_paid": OD.aMarkPaid,
  "order.unblock": OD.aUnblock,
  "order.review": OD.aReview,
  "order.refund": OD.aRefund,
  "order.refund_refused": OD.aRefundRefused,
  "order.refund_retrying": OD.aRefundRetrying,
  "order.erase": OD.aErase,
};

/** The order's audit trail, oldest first: what was done, by whom, when. */
export function History({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const ctx = useEventCtx();
  return (
    <Section id="history" title={t(OD.history)}>
      {d.audit.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(OD.noHistory)}</p>
      ) : (
        <ol className="flex flex-col divide-y rounded-lg border bg-surface">
          {d.audit.map((a) => {
            const m = ACTIONS[a.action];
            const s = a.summary as Record<string, unknown>;
            const notes = [
              s.revokeLinks === true && a.action !== "order.revoke_links" ? t(OD.revoked) : null,
              s.releaseStock === false ? t(OD.withoutStock) : null,
            ].filter(Boolean);
            return (
              <li key={a.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                <span className="text-sm font-medium">
                  {m ? (
                    t(m, {
                      amount: money(Number(s.amount ?? 0), d.order.currency),
                    })
                  ) : (
                    <code className="font-mono text-xs">{a.action}</code>
                  )}
                  {notes.length ? (
                    <span className="font-normal text-muted-foreground"> · {notes.join(", ")}</span>
                  ) : null}
                </span>
                <span className="text-sm text-muted-foreground">
                  {a.userName ?? t(OD.system)} · {f.dateTime(a.at, ctx.timeZone)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
