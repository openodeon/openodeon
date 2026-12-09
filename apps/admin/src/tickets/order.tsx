/**
 * One order (C8, D7, D10, I1, K8), read with `orders:read`: its buyer and answers, its tickets (or
 * its lines before it is paid), its money (payments, refunds, payment starts, disputes and the
 * ledger) and its audit trail.
 *
 * What staff do to it sits in one bar above, each action under its own permission: change the
 * buyer's address and send the confirmation again (`orders:write`), cancel it or one ticket
 * (`orders:write`), mark it paid (`orders:issue`), refund it or chosen tickets (`orders:refund`),
 * unblock the tickets of a dispute won and clear the review flag (`orders:write`), delete a test
 * order, and check a valid ticket in by hand (`checkin:scan`). A pass shows how many sessions it
 * booked, and its bookings follow it, each saying which pass booked it. An action the order's
 * state does not allow is not offered; one the role does not hold is named in a line that says so,
 * never hidden without a word.
 *
 * A refund's dialog makes a random `requestKey` when it opens, so a second click or a retry after
 * a lost answer refunds once. A refusal by Stripe gives a new key: the refused refund is a record
 * of its own, and trying again is another refund.
 */
import { Alert } from "@openodeon/ui";
import { ShieldX } from "lucide-react";
import { useOrg } from "../auth/session.tsx";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, StatePanel } from "../shell/page.tsx";
import { OR, OrderFlags, OrderStateBadge } from "./order-parts.tsx";
import { ActionBar, ReviewedButton, UnblockButton } from "./order/actions.tsx";
import { OrderDialogs } from "./order/dialogs.tsx";
import { History } from "./order/history.tsx";
import { useOrderPage } from "./order/hooks.ts";
import type { Question } from "./order/model.ts";
import { MoneyRows } from "./order/money-rows.tsx";
import { OD } from "./order/strings.ts";
import { BuyerSection, MoneySection } from "./order/summary.tsx";
import { LinesSection, TicketsSection } from "./order/tickets.tsx";
import { OL } from "./orders.tsx";

export function OrderScreen({ orderId }: { orderId: string }) {
  const t = useT();
  const { can } = useOrg();
  if (!can("orders:read")) {
    return <StatePanel icon={<ShieldX />} title={t(OR.title)} description={t(OL.forbidden)} />;
  }
  return <OrderPage orderId={orderId} />;
}

function OrderPage({ orderId }: { orderId: string }) {
  const t = useT();
  const { can } = useOrg();
  const { q, settings, dialog, setDialog, back } = useOrderPage(orderId);
  if (q.isLoading) return <Loading shape="form" />;
  if (q.error || !q.data) {
    return (
      <>
        <PageHeader back={back} title={t(OR.title)} />
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </>
    );
  }
  const d = q.data;
  const o = d.order;
  const write = can("orders:write");
  const blocked = d.tickets.some((x) => x.state === "blocked");
  const questions = (settings?.questions ?? []) as Question[];

  return (
    <>
      <PageHeader
        back={back}
        title={t(OR.one, { code: o.code })}
        badge={
          <span className="flex flex-wrap items-center gap-1">
            <OrderStateBadge order={o} />
            <OrderFlags order={o} />
          </span>
        }
      />
      <div className="flex max-w-5xl min-w-0 flex-col gap-8">
        {o.dispute ? (
          <Alert tone="danger" title={t(OD.disputedTitle)}>
            <p>{t(OD.disputedBody, { status: o.dispute })}</p>
            {blocked && write ? <UnblockButton order={d} /> : null}
          </Alert>
        ) : null}
        {o.needsReview ? (
          <Alert
            tone="warning"
            title={t(OD.reviewTitle)}
            action={write ? <ReviewedButton order={d} /> : undefined}
          >
            {t(OD.reviewBody)}
          </Alert>
        ) : null}
        {o.test ? <Alert tone="info">{t(OD.testBody)}</Alert> : null}
        {blocked && !o.dispute && write ? <UnblockButton order={d} /> : null}
        <ActionBar detail={d} setDialog={setDialog} />

        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <BuyerSection detail={d} questions={questions} />
          <MoneySection detail={d} />
        </div>

        {d.tickets.length ? (
          <TicketsSection detail={d} setDialog={setDialog} />
        ) : (
          <LinesSection detail={d} />
        )}

        <MoneyRows detail={d} />
        <History detail={d} />
      </div>

      <OrderDialogs detail={d} dialog={dialog} setDialog={setDialog} />
    </>
  );
}
