/** The preview of an import: what applying would do in total, the items rows would create, and each row's result. */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { Import, ImportProblem } from "@openodeon/sdk";
import { Badge, Checkbox, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useLabel } from "../forms/widget.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { FilterBar } from "../shell/page.tsx";
import type { TargetField } from "./fields.ts";
import { problemText, useResourceLabel } from "./labels.ts";
import { IM, RES_TONE } from "./strings.ts";

export function PreviewView({
  imp,
  fields,
  onlyErrors,
  setOnlyErrors,
}: {
  imp: Import;
  fields: TargetField[];
  onlyErrors: boolean;
  setOnlyErrors: (v: boolean) => void;
}) {
  const t = useT();
  const f = useFormat();
  const label = useLabel();
  const resourceLabel = useResourceLabel();
  const p = imp.preview!;
  const fieldName = (n: string) => {
    const fd = fields.find((x) => x.name === n);
    return fd ? label(fd.label) : n;
  };
  const rows = onlyErrors ? p.rows.filter((r) => r.result === "error") : p.rows;
  const total = (m: MessageDescriptor, n: number, tone?: string) => (
    <div className="rounded-md border bg-surface p-3">
      <dt className="text-xs text-muted-foreground">{t(m)}</dt>
      <dd className={`text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{f.number(n)}</dd>
    </div>
  );
  const msgOf = (e: ImportProblem) => {
    const m = problemText(t, e);
    return e.field ? t(IM.inField, { field: fieldName(e.field), message: m }) : m;
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="mb-2 font-semibold">{t(IM.totals)}</h3>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="import-totals">
          {total(IM.tRows, p.totals.rows)}
          {total(IM.tCreate, p.totals.create, "text-success")}
          {total(IM.tUpdate, p.totals.update, "text-info")}
          {total(IM.tUnchanged, p.totals.unchanged)}
          {total(IM.tError, p.totals.error, p.totals.error ? "text-destructive" : "")}
        </dl>
      </div>
      {p.related.length ? (
        <div>
          <h3 className="mb-1 font-semibold">{t(IM.related)}</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {p.related.map((r) => (
              <li key={r.resource}>
                <span className="font-medium">
                  {t(IM.relatedCount, {
                    resource: resourceLabel(r.resource),
                    count: f.number(r.count),
                  })}
                </span>
                {": "}
                {f.list(r.items.map((x) => x.name))}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <FilterBar bleed={false} className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t(IM.rowResults)}</h3>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} />
            {t(IM.onlyErrors)}
          </label>
        </FilterBar>
        <Table>
          <THead>
            <Tr>
              <Th className="w-16">{t(IM.row)}</Th>
              <Th className="w-28">{t(IM.rowResult)}</Th>
              <Th>{t(IM.details)}</Th>
            </Tr>
          </THead>
          <TBody>
            {rows.slice(0, 500).map((r) => (
              <Tr key={r.row} data-testid="import-row">
                <Td className="tabular-nums">{f.number(r.row)}</Td>
                <Td>
                  <Badge tone={RES_TONE[r.result]}>{t(IM.results[r.result])}</Badge>
                </Td>
                <Td className="text-sm">
                  {[...(r.errors ?? []), ...(r.warnings ?? [])].length ? (
                    <ul className="flex flex-col gap-0.5">
                      {(r.errors ?? []).map((e, i) => (
                        <li key={`e${i}`} className="text-destructive">
                          {msgOf(e)}
                        </li>
                      ))}
                      {(r.warnings ?? []).map((e, i) => (
                        <li key={`w${i}`} className="text-warning">
                          {msgOf(e)}
                        </li>
                      ))}
                    </ul>
                  ) : r.ref ? (
                    <span className="font-mono text-xs text-muted-foreground">{r.ref}</span>
                  ) : null}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {p.rowsTruncated ? (
          <p className="mt-1 text-xs text-muted-foreground">{t(IM.truncated)}</p>
        ) : null}
      </div>
      {p.samples.length ? (
        <details className="rounded-md border bg-surface p-3">
          <summary className="cursor-pointer text-sm font-medium">{t(IM.samplesDocs)}</summary>
          <pre className="mt-2 max-h-96 overflow-auto rounded bg-muted p-2 text-xs">
            {JSON.stringify(p.samples, null, 2)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}
