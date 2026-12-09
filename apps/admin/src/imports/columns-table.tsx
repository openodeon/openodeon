/** The columns the file has, with sample values and how many rows fill each. */
import type { Import } from "@openodeon/sdk";
import { Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { IM } from "./strings.ts";

export function ColumnsTable({ imp }: { imp: Import }) {
  const t = useT();
  const f = useFormat();
  const ins = imp.inspection;
  if (!ins) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {t(IM.rows, { count: ins.rows })}
        {ins.dialect
          ? ` · ${t(IM.dialect, {
              delimiter: ins.dialect.delimiter === "\t" ? "⇥" : ins.dialect.delimiter,
              quote: ins.dialect.quote,
              bom: String(ins.dialect.bom),
            })}`
          : ""}
      </p>
      <details className="rounded-md border bg-surface" open>
        <summary className="cursor-pointer p-3 text-sm font-medium">{t(IM.columns)}</summary>
        <Table className="border-0">
          <THead>
            <Tr>
              <Th>{t(IM.column)}</Th>
              <Th>{t(IM.samples)}</Th>
              <Th className="w-24">{t(IM.filled)}</Th>
            </Tr>
          </THead>
          <TBody>
            {ins.columns.map((c) => (
              <Tr key={c.name}>
                <Td className="font-medium">
                  <bdi>{c.name}</bdi>
                </Td>
                <Td className="text-muted-foreground">
                  <span className="line-clamp-2">
                    {c.samples.map((s, i) => (
                      <span key={i}>
                        {i ? " · " : ""}
                        <bdi>{s}</bdi>
                      </span>
                    ))}
                  </span>
                </Td>
                <Td className="tabular-nums">{f.percent(ins.rows ? c.filled / ins.rows : 0)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </details>
    </div>
  );
}
