/** The list's table: its header, and a row per item shown. */
import { Checkbox, cn, Table, TBody, Th, THead, Tr } from "@openodeon/ui";
import { useNavigate } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import type { Resource } from "../../content/resources.ts";
import { useT } from "../../i18n/i18n.tsx";
import { CHANGED, ListRow, type RowLayout } from "./row.tsx";
import { DL } from "./strings.ts";
import type { Column, DataListProps } from "./types.ts";
import type { ListState } from "./use-data-list.ts";

export function ListTable({
  spec,
  list,
  withCheckbox,
}: {
  spec: DataListProps;
  list: ListState;
  withCheckbox: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { hasStatus, canWrite } = spec;
  const { shown, deleted, allSelected, pickable, setSelected } = list;
  // Opens the item from a click anywhere on its row, except on what the row holds that does
  // something of its own (the name's link, the checkbox, a button), and except when the click
  // ends a text selection or asks for a new tab or a range.
  const openRow = (e: MouseEvent<HTMLTableRowElement>, item: Resource) => {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target as Element;
    if (target.closest("a, button, input, select, textarea, label, [data-row-own-click]")) return;
    if (window.getSelection()?.toString()) return;
    void navigate({ to: spec.itemLink(item) });
  };
  // Which columns give way as the screen narrows: "Changed" first, then the columns that are not
  // the summary; the status and the summary columns stay down to a tablet, and a phone shows the
  // name alone, with the summary under it. A hidden column hides its header and its cells alike, so the
  // table stays a table for a screen reader at every width.
  const marked = spec.columns.filter((c) => c.summary);
  const summary = marked.length ? marked : spec.columns.slice(0, 2);
  const columnClass = (c: Column) =>
    cn(summary.includes(c) ? "hidden sm:table-cell" : "hidden xl:table-cell", c.className);
  const layout: RowLayout = { withCheckbox, summary, columnClass };
  return (
    <Table>
      <THead>
        <Tr>
          {withCheckbox ? (
            <Th className="w-10">
              <Checkbox
                aria-label={t(DL.selectAll)}
                checked={allSelected}
                onChange={() =>
                  setSelected(allSelected ? new Set() : new Set(pickable.map((i) => i.id)))
                }
              />
            </Th>
          ) : null}
          <Th>{spec.titleHeader ?? t(DL.name)}</Th>
          {spec.columns.map((c) => (
            <Th key={c.id} className={columnClass(c)}>
              {c.header}
            </Th>
          ))}
          {hasStatus || deleted ? <Th className="hidden sm:table-cell">{t(DL.status)}</Th> : null}
          <Th className={CHANGED}>{t(DL.updated)}</Th>
          {deleted && canWrite ? (
            <Th>
              <span className="sr-only">{t(DL.actions)}</span>
            </Th>
          ) : null}
        </Tr>
      </THead>
      <TBody>
        {shown.map((item) => (
          <ListRow
            key={item.id}
            spec={spec}
            list={list}
            layout={layout}
            item={item}
            onOpen={openRow}
          />
        ))}
      </TBody>
    </Table>
  );
}
