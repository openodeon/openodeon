/** One item of the list: a row of the table, whose name cell carries what a phone shows. */
import { Button, Checkbox, cn, Td, Tr } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import type { Resource } from "../../content/resources.ts";
import {
  isCancelled,
  publicationState,
  PurgeButton,
  ST,
  StatusBadge,
} from "../../content/status.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "./strings.ts";
import { Thumbnail } from "./thumbnail.tsx";
import type { Column, DataListProps } from "./types.ts";
import type { ListState } from "./use-data-list.ts";

/** "Changed" shows where a session's seven other columns leave it room beside the sidebar. */
export const CHANGED = "hidden min-[1400px]:table-cell";

/** What the table works out once for all its rows. */
export interface RowLayout {
  withCheckbox: boolean;
  /** The columns whose facts are the line under the name on a phone. */
  summary: Column[];
  columnClass: (c: Column) => string;
}

interface RowProps {
  spec: DataListProps;
  list: ListState;
  layout: RowLayout;
  item: Resource;
}

export function ListRow({
  spec,
  list,
  layout,
  item,
  onOpen: openRow,
}: RowProps & { onOpen: (e: MouseEvent<HTMLTableRowElement>, item: Resource) => void }) {
  const t = useT();
  const f = useFormat();
  const { ops, hasStatus, canWrite } = spec;
  const { deleted, selected, selectable, pick, restore, refresh } = list;
  const { withCheckbox, columnClass } = layout;
  const name = spec.title(item) || t(DL.untitled);
  return (
    <Tr
      data-selected={selected.has(item.id)}
      // The name's link is the way in for the keyboard and screen readers; this
      // only makes the rest of the row a larger target for a pointer.
      onClick={deleted ? undefined : (e) => openRow(e, item)}
      className={
        deleted ? undefined : "cursor-pointer [&:not([data-selected=true])]:hover:bg-muted/50"
      }
    >
      {withCheckbox ? (
        // A click beside the box is not a click on the row.
        <Td data-row-own-click="">
          <Checkbox
            aria-label={t(DL.select, { name })}
            checked={selected.has(item.id)}
            disabled={!selectable(item)}
            onChange={(e) => pick(item.id, e)}
          />
        </Td>
      ) : null}
      <NameCell spec={spec} list={list} layout={layout} item={item} />
      {spec.columns.map((c) => (
        <Td key={c.id} className={columnClass(c)}>
          {c.cell(item)}
        </Td>
      ))}
      {hasStatus || deleted ? (
        // A long state ("Scheduled for …") wraps at a set width instead of widening
        // the table.
        <Td className="hidden sm:table-cell [&>span]:max-w-44">
          <StatusBadge item={item} deleted={deleted} timeZone={spec.timeZone} variant="dot" />
        </Td>
      ) : null}
      <Td className={cn(CHANGED, "whitespace-nowrap text-muted-foreground")}>
        <time dateTime={item.updatedAt} title={f.dateTime(item.updatedAt)}>
          {f.relative(item.updatedAt)}
        </time>
      </Td>
      {deleted && canWrite ? (
        <Td className="w-px whitespace-nowrap text-end">
          <span className="inline-flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => restore.mutate(item)}
              aria-label={`${t(ST.restore)}: ${name}`}
            >
              {t(ST.restore)}
            </Button>
            {ops.purge ? (
              <PurgeButton
                name={name}
                purge={() => ops.purge!(item.id)}
                onDone={refresh}
                note={spec.purgeNote}
              />
            ) : null}
          </span>
        </Td>
      ) : null}
    </Tr>
  );
}

function NameCell({ spec, list, layout, item }: RowProps) {
  const t = useT();
  const { hasStatus } = spec;
  const { deleted } = list;
  const { summary } = layout;
  const Icon = spec.icon;
  const name = spec.title(item) || t(DL.untitled);
  return (
    <Td className={spec.thumbnail ? "min-w-48 max-w-92" : "min-w-36 max-w-80"}>
      <div className={spec.thumbnail ? "flex items-center gap-3" : undefined}>
        {spec.thumbnail ? <Thumbnail media={spec.thumbnail(item)} icon={Icon} /> : null}
        <div className="min-w-0">
          {deleted ? (
            <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{name}</span>
          ) : (
            <Link
              to={spec.itemLink(item)}
              className="line-clamp-2 font-medium text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline"
            >
              {name}
            </Link>
          )}
          {spec.subtitle ? (
            <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground empty:hidden">
              {spec.subtitle(item)}
            </div>
          ) : null}
          {/* On a phone the other cells are not shown: the facts that tell the
              rows apart are a second line here, with the status unless it is the
              usual one. */}
          {summary.length || (hasStatus && !deleted) ? (
            <div
              data-row-summary=""
              className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground empty:hidden sm:hidden"
            >
              {summary.map((c) => (
                // An empty value is a dash in its column: nothing to say on this line.
                <span key={c.id} className="has-[>svg:only-child]:hidden">
                  {c.cell(item)}
                </span>
              ))}
              {hasStatus &&
              !deleted &&
              (publicationState(item) !== "published" || isCancelled(item)) ? (
                <StatusBadge item={item} timeZone={spec.timeZone} variant="dot" />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </Td>
  );
}
