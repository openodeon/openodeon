/** The dialog that refunds an order or chosen tickets of it. */
import type { OrderDetail, Ticket } from "@openodeon/sdk";
import { Alert, Checkbox, Field, Input } from "@openodeon/ui";
import { CircleAlert } from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";
import { ActionDialog, FieldCheckbox, Radios, useMoney } from "../shared.tsx";
import { useRefundForm } from "./hooks.ts";
import { OD } from "./strings.ts";

/**
 * A refund of the whole order or chosen tickets, through Stripe or recorded by hand. Its key is
 * made when the dialog opens and kept across retries of the same refund.
 */
export function RefundDialog({
  detail,
  only,
  stripe,
  tickets,
  onClose,
}: {
  detail: OrderDetail;
  only?: Ticket;
  stripe: boolean;
  tickets: Ticket[];
  onClose: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const o = detail.order;
  const {
    scope,
    setScope,
    chosen,
    setChosen,
    manual,
    setManual,
    release,
    setRelease,
    reason,
    setReason,
    amount,
    w,
    failure,
    nothing,
  } = useRefundForm({ detail, only, stripe, tickets, onClose });
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={t(OD.refundTitle, { code: o.code })}
      description={t(OD.refundCancels)}
      actionLabel={t(OD.refundAmount, { amount: money(amount, o.currency) })}
      cancelLabel={t(OD.close)}
      busy={w.isPending}
      disabled={nothing}
      destructive
      onAction={() => w.mutate()}
    >
      <div className="flex max-h-[60vh] flex-col gap-5 overflow-y-auto pe-1">
        <Radios
          label={t(OD.refundWhat)}
          name="refund-what"
          value={scope}
          onChange={setScope}
          options={[
            { value: "all", label: t(OD.refundAll) },
            { value: "chosen", label: t(OD.refundChosen) },
          ]}
        />
        {scope === "chosen" ? (
          <fieldset className="flex flex-col gap-1.5 ps-6">
            <legend className="sr-only">{t(OD.refundChosen)}</legend>
            {tickets.map((x) => (
              <label key={x.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={chosen.includes(x.id)}
                  onChange={(e) =>
                    setChosen((c) =>
                      e.target.checked ? [...c, x.id] : c.filter((y) => y !== x.id),
                    )
                  }
                />
                <span>
                  {x.name}
                  {x.holderName ? ` · ${x.holderName}` : ""} · {money(x.price, o.currency)}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {nothing ? <p className="text-sm text-destructive">{t(OD.refundNothing)}</p> : null}
        <Radios
          label={t(OD.refundHow)}
          name="refund-how"
          value={manual ? "manual" : "stripe"}
          onChange={(v) => setManual(v === "manual")}
          options={[
            {
              value: "stripe",
              label: t(OD.refundStripe),
              help: stripe ? t(OD.refundStripeHelp) : t(OD.refundNoStripe),
              disabled: !stripe,
            },
            { value: "manual", label: t(OD.refundManual), help: t(OD.refundManualHelp) },
          ]}
        />
        <Field label={t(OD.releaseStock)} help={t(OD.releaseStockHelp)} inline>
          <FieldCheckbox checked={release} onChange={setRelease} />
        </Field>
        <Field label={t(OD.refundReason)} help={t(OD.refundReasonHelp)}>
          <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {failure ? (
          <Alert tone="danger">
            <span className="flex items-start gap-2">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {failure}
            </span>
          </Alert>
        ) : null}
      </div>
    </ActionDialog>
  );
}
