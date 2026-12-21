/**
 * What a form's submissions of a period say (`GET /v1/forms/{id}/summary`): how many came and how
 * many wait, a bar per day with the same numbers as a table for screen readers, then every
 * question with its answers counted (choices as bars, a checkbox as yes and no, a number as its
 * lowest, average and highest, text as the latest answers), and where and in which language they
 * were sent. The text answers and an empty period lead to the form's submissions in the inbox
 * (inbox.tsx). An email address or a phone number says nothing to read side by side: those questions
 * share one card that only counts how many answered each. The days are those of the edition's
 * time zone.
 */
import { Button, cn, EmptyState } from "@openodeon/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { FormSummary } from "@openodeon/sdk";
import { ArrowRight, Inbox } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { submissionSummaryQuery } from "./queries.ts";
import type { Resource } from "../../content/resources.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { lastDays } from "../../insights/model.ts";
import { Tiles } from "../../insights/parts.tsx";
import { DayChart } from "../../insights/sections.tsx";
import { IN } from "../../insights/strings.ts";
import { Segmented } from "../../lists/segmented.tsx";
import { Loading, LoadError } from "../../shell/page.tsx";
import type { SubmissionField } from "./submissions-model.ts";
import { SUB, useAnswer, useSourceLabel } from "./submissions-shared.tsx";

const PERIODS = ["7", "14", "30", "90"] as const;
type Period = (typeof PERIODS)[number];

type SummaryField = FormSummary["fields"][number];

/** Where every submission of the form is read: the inbox, narrowed to it. */
interface InboxLink {
  to: string;
  search: { form: string; status: "all" };
}

/** A question whose answers are contact details: counted, never listed. */
const isContact = (x: SummaryField) => x.type === "email" || x.type === "phone";

export function SubmissionsSummary({
  form,
  fields,
  inbox,
}: {
  form: Resource;
  /** The form's fields that take an answer. */
  fields: readonly SubmissionField[];
  inbox: InboxLink;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  const sourceLabel = useSourceLabel();
  const answer = useAnswer();
  const [period, setPeriod] = useState<Period>("14");
  const range = lastDays(ctx.timeZone, Number(period));
  const q = useQuery({
    ...submissionSummaryQuery(org.id, form.id, range, ctx.timeZone),
    placeholderData: keepPreviousData,
  });
  const s = q.data;
  const share = (count: number, of: number) =>
    of > 0 ? t(SUB.share, { count: f.number(count), share: f.percent(count / of) }) : f.number(0);

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="form-summary">
      <Segmented
        label={t(SUB.period)}
        value={period}
        onChange={setPeriod}
        className="self-start"
        options={[
          { value: "7", label: t(IN.last7) },
          { value: "14", label: t(SUB.last14) },
          { value: "30", label: t(IN.last30) },
          { value: "90", label: t(IN.last90) },
        ]}
      />
      {!s && q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !s ? (
        <Loading shape="cards" />
      ) : s.total === 0 ? (
        <EmptyState
          icon={<Inbox aria-hidden="true" />}
          title={t(SUB.summaryEmpty)}
          description={t(SUB.summaryEmptyHelp)}
          action={
            <Button asChild variant="outline">
              <Link to={inbox.to} search={inbox.search as never}>
                {t(SUB.openInbox)}
              </Link>
            </Button>
          }
        />
      ) : (
        <div
          className={cn("flex min-w-0 flex-col gap-5", q.isPlaceholderData && "opacity-60")}
          aria-busy={q.isPlaceholderData || undefined}
        >
          <Tiles
            className="sm:grid-cols-2 lg:grid-cols-2"
            tiles={[
              {
                id: "form-total",
                label: t(SUB.received),
                value: f.number(s.total),
                help: f.dateRange(s.from, s.to),
              },
              {
                id: "form-open",
                label: t(SUB.open),
                value: f.number(s.open),
                help: t(SUB.openHelp),
              },
            ]}
          />
          <div className="rounded-lg border bg-surface p-4 sm:p-6">
            <DayChart
              label={t(SUB.perDay)}
              days={s.perDay.map((d) => ({ day: d.day, value: d.count }))}
            />
            {/* In a box: a table is not clipped by its own size, and its caption would show. */}
            <div className="sr-only">
              <table data-testid="form-summary-days">
                <caption>{t(SUB.perDay)}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t(IN.day)}</th>
                    <th scope="col">{t(SUB.received)}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.perDay.map((d) => (
                    <tr key={d.day}>
                      <th scope="row">{f.date(d.day)}</th>
                      <td>{f.number(d.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <section className="flex flex-col gap-3" aria-labelledby="form-summary-questions">
            <h2 id="form-summary-questions" className="text-base leading-tight font-semibold">
              {t(SUB.questions)}
            </h2>
            {s.fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t(SUB.noQuestions)}</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {s.fields
                  .filter((x) => !isContact(x))
                  .map((x) => (
                    <Question
                      key={x.key}
                      summary={x}
                      field={fields.find((y) => y.key === x.key)}
                      total={s.total}
                      inbox={inbox}
                    />
                  ))}
                {s.fields.some(isContact) ? (
                  <Card title={t(SUB.contact)} testId="form-summary-contact">
                    <ul className="flex flex-col divide-y">
                      {s.fields.filter(isContact).map((x) => {
                        const field = fields.find((y) => y.key === x.key);
                        return (
                          <li
                            key={x.key}
                            className="flex items-baseline justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0"
                          >
                            <bdi className="min-w-0 wrap-anywhere">
                              {field ? answer.label(field) : x.key}
                            </bdi>
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              {t(SUB.answered, {
                                answered: f.number(x.answered),
                                total: f.number(s.total),
                              })}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                ) : null}
              </div>
            )}
          </section>
          <div className="grid items-start gap-3 md:grid-cols-2">
            <Card title={t(SUB.sources)} testId="form-summary-sources">
              <Bars
                rows={s.bySource.map((x) => ({
                  key: x.source,
                  label: sourceLabel(x.source),
                  value: x.count,
                  said: share(x.count, s.total),
                }))}
                of={s.total}
              />
            </Card>
            <Card title={t(SUB.languages)} testId="form-summary-languages">
              <Bars
                rows={s.byLocale.map((x) => ({
                  key: x.locale,
                  label: languageName(x.locale, ui),
                  value: x.count,
                  said: share(x.count, s.total),
                }))}
                of={s.total}
              />
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

/** One question: how many answered it, and what they said, by the field's type. */
function Question({
  summary: x,
  field,
  total,
  inbox,
}: {
  summary: SummaryField;
  field: SubmissionField | undefined;
  total: number;
  inbox: InboxLink;
}) {
  const t = useT();
  const f = useFormat();
  const answer = useAnswer();
  const share = (count: number, of: number) =>
    of > 0 ? t(SUB.share, { count: f.number(count), share: f.percent(count / of) }) : f.number(0);
  const decimal = (n: number) =>
    new Intl.NumberFormat(f.locale, { maximumFractionDigits: 2 }).format(n);
  let body: ReactNode;
  if (x.choices) {
    body = (
      <Bars
        rows={x.choices.map((c) => ({
          key: c.value,
          label: answer.option(field, c.value),
          value: c.count,
          said: share(c.count, x.answered),
        }))}
        of={x.answered}
      />
    );
  } else if (x.checked) {
    const of = x.checked.yes + x.checked.no;
    body = (
      <Bars
        rows={[
          { key: "yes", label: t(SUB.yes), value: x.checked.yes, said: share(x.checked.yes, of) },
          { key: "no", label: t(SUB.no), value: x.checked.no, said: share(x.checked.no, of) },
        ]}
        of={of}
      />
    );
  } else if (x.number) {
    body = (
      <dl className="grid grid-cols-3 gap-3">
        {(
          [
            [t(SUB.lowest), x.number.min],
            [t(SUB.average), x.number.avg],
            [t(SUB.highest), x.number.max],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col gap-1">
            <dt className="ui-label">{label}</dt>
            <dd className="ui-display text-2xl tabular-nums">{decimal(value)}</dd>
          </div>
        ))}
      </dl>
    );
  } else if (x.latest?.length) {
    body = (
      <div className="flex flex-col gap-2">
        <p className="ui-label">{t(SUB.latest)}</p>
        <ul className="flex flex-col divide-y">
          {x.latest.map((said, i) => (
            // The same answer can come twice: the position tells them apart.
            // eslint-disable-next-line react/no-array-index-key
            <li key={i} className="py-1.5 text-sm first:pt-0 last:pb-0">
              <span className="line-clamp-2 break-words" dir="auto" title={said}>
                {x.type === "date" ? f.date(said) : said}
              </span>
            </li>
          ))}
        </ul>
        <Link
          to={inbox.to}
          search={inbox.search as never}
          className="ui-link inline-flex items-center gap-1 self-start rounded-sm text-[0.8125rem]"
        >
          {t(SUB.readAll)}
          <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
        </Link>
      </div>
    );
  } else {
    body = <p className="text-sm text-muted-foreground">{t(SUB.noAnswer)}</p>;
  }
  return (
    <Card
      title={<bdi>{field ? answer.label(field) : x.key}</bdi>}
      note={t(SUB.answered, { answered: f.number(x.answered), total: f.number(total) })}
      testId={`form-summary-field-${x.key}`}
    >
      {body}
    </Card>
  );
}

function Card({
  title,
  note,
  testId,
  children,
}: {
  title: ReactNode;
  /** Under the title: how many answered. */
  note?: string;
  testId?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h3 id={id} className="text-sm leading-snug font-semibold wrap-anywhere">
          {title}
        </h3>
        {note ? <p className="text-xs text-muted-foreground tabular-nums">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

interface BarRow {
  key: string;
  label: string;
  value: number;
  /** The count and its share, in words. */
  said: string;
}

/** Counts side by side as horizontal bars, each a share of `of`, with the number beside it. */
function Bars({ rows, of }: { rows: readonly BarRow[]; of: number }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate" title={r.label} dir="auto">
              {r.label}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{r.said}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: of > 0 ? `${Math.min(100, (r.value / of) * 100)}%` : 0 }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
