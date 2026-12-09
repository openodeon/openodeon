/** The money of an order, row by row: payments, refunds, disputes, payment starts and the ledger. */
import type { OrderDetail } from "@openodeon/sdk";
import { Badge, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useMoney } from "../shared.tsx";
import { Section } from "./section.tsx";
import { OD } from "./strings.ts";

/** Payments, refunds, payment starts, disputes and the ledger: each a table when it has rows. */
export function MoneyRows({ detail: d }: { detail: OrderDetail }) {
  return (
    <>
      {d.payments.length ? <Payments detail={d} /> : null}
      {d.refunds.length ? <Refunds detail={d} /> : null}
      {d.disputes.length ? <Disputes detail={d} /> : null}
      {d.attempts.length ? <Attempts detail={d} /> : null}
      {d.ledger.length ? <Ledger detail={d} /> : null}
    </>
  );
}

/** What was paid, by whom and how it stands. */
function Payments({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const money = useMoney();
  return (
    <Section id="payments" title={t(OD.payments)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.when)}</Th>
            <Th>{t(OD.by)}</Th>
            <Th className="text-end">{t(OD.amount)}</Th>
            <Th>{t(OD.status)}</Th>
          </Tr>
        </THead>
        <TBody>
          {d.payments.map((p) => (
            <Tr key={p.id}>
              <Td className="text-sm whitespace-nowrap">{at(p.confirmedAt ?? p.createdAt)}</Td>
              <Td className="text-sm">
                {t(p.provider === "stripe" ? OD.providerStripe : OD.providerManual)}
                {p.paymentIntentId ? (
                  <span className="block font-mono text-xs text-muted-foreground">
                    {p.paymentIntentId}
                  </span>
                ) : null}
              </Td>
              <Td className="text-end tabular-nums">{money(p.amount, p.currency)}</Td>
              <Td>
                <Badge
                  tone={
                    p.state === "confirmed"
                      ? "success"
                      : p.state === "pending"
                        ? "warning"
                        : "danger"
                  }
                >
                  {t(
                    p.state === "confirmed"
                      ? OD.paymentConfirmed
                      : p.state === "pending"
                        ? OD.paymentPending
                        : OD.paymentFailed,
                  )}
                </Badge>
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}

/** What was given back, by whom, for which tickets and why. */
function Refunds({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const money = useMoney();
  const sourceOf = (s: string) =>
    t(
      s === "provider"
        ? OD.refundSourceProvider
        : s === "automatic"
          ? OD.refundSourceAutomatic
          : OD.refundSourceStaff,
    );
  return (
    <Section id="refunds" title={t(OD.refunds)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.when)}</Th>
            <Th>{t(OD.by)}</Th>
            <Th className="text-end">{t(OD.amount)}</Th>
            <Th>{t(OD.tickets)}</Th>
            <Th>{t(OD.status)}</Th>
            <Th>{t(OD.reason)}</Th>
          </Tr>
        </THead>
        <TBody>
          {d.refunds.map((r) => (
            <Tr key={r.id}>
              <Td className="text-sm whitespace-nowrap">{at(r.createdAt)}</Td>
              <Td className="text-sm">
                {sourceOf(r.source)}
                {r.manual ? (
                  <span className="block text-xs text-muted-foreground">{t(OD.refundByHand)}</span>
                ) : null}
              </Td>
              <Td className="text-end tabular-nums">{money(r.amount, r.currency)}</Td>
              <Td className="text-sm">{t(OD.refundTickets, { count: r.ticketIds.length })}</Td>
              <Td>
                <Badge
                  tone={
                    r.state === "succeeded"
                      ? "success"
                      : r.state === "pending"
                        ? "warning"
                        : "danger"
                  }
                >
                  {t(
                    r.state === "succeeded"
                      ? OD.refundSucceeded
                      : r.state === "pending"
                        ? OD.refundStatePending
                        : r.state === "failed"
                          ? OD.refundFailed
                          : OD.refundCanceled,
                  )}
                </Badge>
                {r.receiptNumber !== undefined ? (
                  <span className="block text-xs text-muted-foreground">
                    {t(OD.receipt)} {f.number(r.receiptNumber)}
                  </span>
                ) : null}
              </Td>
              <Td className="text-sm">{r.reason ?? ""}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}

/** The disputes of the order's payments. */
function Disputes({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const money = useMoney();
  return (
    <Section id="disputes" title={t(OD.disputes)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.when)}</Th>
            <Th className="text-end">{t(OD.amount)}</Th>
            <Th>{t(OD.status)}</Th>
            <Th>{t(OD.reason)}</Th>
          </Tr>
        </THead>
        <TBody>
          {d.disputes.map((x) => (
            <Tr key={x.id}>
              <Td className="text-sm whitespace-nowrap">{at(x.createdAt)}</Td>
              <Td className="text-end tabular-nums">{money(x.amount, x.currency)}</Td>
              <Td>
                <code className="font-mono text-xs">{x.status}</code>
              </Td>
              <Td className="text-sm">{x.reason ?? ""}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}

/** Each start of a payment, and why a failed one failed. */
function Attempts({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  return (
    <Section id="attempts" title={t(OD.attempts)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.number)}</Th>
            <Th>{t(OD.when)}</Th>
            <Th>{t(OD.status)}</Th>
            {d.attempts.some((a) => a.state === "failed") ? <Th>{t(OD.attemptFailure)}</Th> : null}
          </Tr>
        </THead>
        <TBody>
          {d.attempts.map((a) => (
            <Tr key={a.id}>
              <Td className="tabular-nums">{a.number}</Td>
              <Td className="text-sm whitespace-nowrap">{at(a.createdAt)}</Td>
              <Td>
                <code className="font-mono text-xs">{a.state}</code>
              </Td>
              {d.attempts.some((x) => x.state === "failed") ? (
                <Td className="text-sm">
                  {a.state === "failed" ? (
                    a.failureCode || a.failureMessage ? (
                      <>
                        {a.failureCode ? (
                          <code className="font-mono text-xs">{a.failureCode}</code>
                        ) : null}
                        {a.failureCode && a.failureMessage ? " " : null}
                        {a.failureMessage}
                      </>
                    ) : (
                      t(OD.attemptNoAnswer)
                    )
                  ) : null}
                </Td>
              ) : null}
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}

/** The ledger's rows of the order. */
function Ledger({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const money = useMoney();
  const cur = d.order.currency;
  const typeName = (id: string | undefined) =>
    d.tickets.find((x) => x.ticketTypeId === id)?.name ??
    d.lines.find((l) => l.ticketTypeId === id)?.name ??
    "";
  return (
    <Section id="ledger" title={t(OD.ledger)} help={t(OD.ledgerHelp)}>
      <Table>
        <THead>
          <Tr>
            <Th>{t(OD.when)}</Th>
            <Th>{t(OD.kind)}</Th>
            <Th>{t(OD.type)}</Th>
            <Th className="text-end">{t(OD.amount)}</Th>
            <Th className="text-end">{t(OD.tax)}</Th>
          </Tr>
        </THead>
        <TBody>
          {d.ledger.map((l) => (
            <Tr key={l.id}>
              <Td className="text-sm whitespace-nowrap">{at(l.createdAt)}</Td>
              <Td className="text-sm">
                {t(
                  l.kind === "sold"
                    ? OD.ledgerSold
                    : l.kind === "cancelled"
                      ? OD.ledgerCancelled
                      : OD.ledgerRefunded,
                )}
              </Td>
              <Td className="text-sm">
                {l.ticketTypeId ? typeName(l.ticketTypeId) : t(OD.noTicketRow)}
              </Td>
              <Td className="text-end tabular-nums">{money(l.amount, cur)}</Td>
              <Td className="text-end tabular-nums">{money(l.tax, cur)}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Section>
  );
}
