/** The result of an applied import: its counts, the lists its items are in, and its rows. */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { Import } from "@openodeon/sdk";
import { Card } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useLabel } from "../forms/widget.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useBasePath } from "../routes/content.tsx";
import type { ImportTarget, TargetField } from "./fields.ts";
import { ImportItems } from "./items.tsx";
import { problemText, useResourceLabel } from "./labels.ts";
import { IM } from "./strings.ts";

export function ResultCard({
  imp,
  target,
  fields,
}: {
  imp: Import;
  target: ImportTarget;
  fields: TargetField[];
}) {
  const t = useT();
  const f = useFormat();
  const label = useLabel();
  const base = useBasePath();
  const resourceLabel = useResourceLabel();
  const c = imp.counts;
  const related = Object.entries(c).filter(([k]) => k.startsWith("related."));
  const list = (name: string) =>
    name === "lineup-entries" ? `${base}/lineup` : `${base}/c/${name}`;
  const item = (m: MessageDescriptor, n: number | undefined): ReactNode => (
    <div className="rounded-md border bg-surface p-3">
      <dt className="text-xs text-muted-foreground">{t(m)}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{f.number(n ?? 0)}</dd>
    </div>
  );
  return (
    <Card className="mb-5 flex flex-col gap-3 p-4" data-testid="import-result">
      <h2 className="text-lg font-semibold">{t(IM.resultTitle)}</h2>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {item(IM.rCreated, c.created)}
        {item(IM.rUpdated, c.updated)}
        {item(IM.rUnchanged, c.unchanged)}
        {item(IM.rFailed, c.failed)}
      </dl>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <li>
          <Link to={list(target)} className="ui-link">
            {t(IM.seeItems, { resource: resourceLabel(target) })}
          </Link>
        </li>
        {related.map(([k, n]) => {
          const name = k.slice("related.".length);
          return (
            <li key={k}>
              <Link to={list(name)} className="ui-link">
                {t(IM.rRelated, { resource: resourceLabel(name) })} ({f.number(n)})
              </Link>
            </li>
          );
        })}
      </ul>
      <ImportItems
        imp={imp}
        base={base}
        problem={(e) => {
          const m = problemText(t, e);
          const fd = e.field ? fields.find((x) => x.name === e.field) : undefined;
          return e.field ? t(IM.inField, { field: fd ? label(fd.label) : e.field, message: m }) : m;
        }}
      />
    </Card>
  );
}
