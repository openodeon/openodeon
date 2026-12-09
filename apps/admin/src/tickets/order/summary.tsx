/** The two summaries at the top of an order's page: its buyer and their answers, and its money. */
import type { OrderDetail } from "@openodeon/sdk";
import type { ReactNode } from "react";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useSourceText } from "../order-parts.tsx";
import { useMoney } from "../shared.tsx";
import { discountCodeOf, type Question } from "./model.ts";
import { Facts, Section } from "./section.tsx";
import { OD } from "./strings.ts";

/** Who bought, when and how, and what they answered. */
export function BuyerSection({
  detail: d,
  questions,
}: {
  detail: OrderDetail;
  questions: Question[];
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const sourceText = useSourceText();
  const { locale: ui } = useI18n();
  const o = d.order;
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  /** An answer in words: a choice by its label, as the buyer read it. */
  const answerText = (key: string, v: unknown) => {
    const options = questions.find((x) => x.key === key)?.options ?? [];
    const one = (x: unknown) =>
      pickText(options.find((op) => op.value === x)?.label, ctx.locales) ?? String(x);
    return Array.isArray(v) ? v.map(one).join(", ") : one(v);
  };
  const answers = Object.entries(o.answers ?? {});
  return (
    <Section id="buyer" title={t(OD.buyer)}>
      {o.anonymizedAt ? (
        <p className="text-sm text-muted-foreground">
          {t(OD.erasedAt, { date: at(o.anonymizedAt) })}
        </p>
      ) : null}
      <Facts
        items={[
          [t(OD.name), o.name ?? "—"],
          [t(OD.email), o.email ?? "—"],
          ...(o.locale
            ? ([[t(OD.language), languageName(o.locale, ui)]] as [string, ReactNode][])
            : []),
          [t(OD.made), `${at(o.createdAt)} · ${sourceText(o.source)}`],
          ...(o.paidAt ? ([[t(OD.paidAt), at(o.paidAt)]] as [string, ReactNode][]) : []),
          ...(o.heldUntil && o.state === "held"
            ? ([[t(OD.heldUntil), at(o.heldUntil)]] as [string, ReactNode][])
            : []),
          ...(o.consent !== undefined
            ? ([[t(OD.consent), t(o.consent ? OD.yes : OD.no)]] as [string, ReactNode][])
            : []),
        ]}
      />
      {answers.length ? (
        <>
          <h3 className="mt-2 text-sm font-medium">{t(OD.answers)}</h3>
          <Facts
            items={answers.map(([key, v]) => {
              const qn = questions.find((x) => x.key === key);
              return [(qn?.label && pickText(qn.label, ctx.locales)) || key, answerText(key, v)];
            })}
          />
        </>
      ) : null}
    </Section>
  );
}

/** The order's sums. */
export function MoneySection({ detail: d }: { detail: OrderDetail }) {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const o = d.order;
  const cur = o.currency;
  const sum = (amount: number) => <span className="tabular-nums">{money(amount, cur)}</span>;
  const discountCode = discountCodeOf(d);
  const codeText = <span className="font-mono">{discountCode}</span>;
  return (
    <Section id="money" title={t(OD.money)}>
      <Facts
        items={[
          [t(OD.total), sum(o.total)],
          [t(OD.paidSum), sum(o.paid)],
          [t(OD.refundedSum), sum(o.refunded)],
          [t(OD.refundable), sum(o.refundable)],
          ...(o.receiptNumber !== undefined
            ? ([[t(OD.receipt), f.number(o.receiptNumber)]] as [string, ReactNode][])
            : []),
          ...(discountCode ? ([[t(OD.code), codeText]] as [string, ReactNode][]) : []),
        ]}
      />
    </Section>
  );
}
