/**
 * The generic list of stored items: text search on the server (`q`: what names an item,
 * in every locale, accents and case ignored; sent once typing pauses, a newer search aborting the
 * older request), filters by status and tag, sort, cursor pagination ("load more"), bulk publish,
 * publish at a time and unpublish (one write for the whole selection: all or none) and delete,
 * the deleted items with restore, and a reorder mode (drag, keyboard or
 * buttons) for entities with a position. The search, the filters, the sort and the deleted items
 * switch are in the address (`list-search.ts`).
 *
 * A row opens its item wherever it is clicked (its name stays the link, for the keyboard, a
 * middle click and screen readers); the selection's actions float at the bottom of the screen.
 * "New" is the screen's primary action, in the top bar (`TopBarActions`), and an empty list
 * offers it too.
 */
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useT } from "../i18n/i18n.tsx";
import { PrimaryActionButton, TopBarActions } from "../shell/page.tsx";
import { ListBody } from "./data-list/body.tsx";
import { BulkDialogs } from "./data-list/bulk-dialogs.tsx";
import { ReorderView } from "./data-list/reorder-view.tsx";
import { SelectionBar } from "./data-list/selection-bar.tsx";
import { DL } from "./data-list/strings.ts";
import { ListToolbar } from "./data-list/toolbar.tsx";
import type { DataListProps } from "./data-list/types.ts";
import { useDataList } from "./data-list/use-data-list.ts";

export { ListError, ListFooter } from "./data-list/body.tsx";
export { DL } from "./data-list/strings.ts";
export type { Column, Filter } from "./data-list/types.ts";
export { forgetListViews } from "./data-list/use-list-address.ts";

export function DataList(props: DataListProps) {
  const t = useT();
  const list = useDataList(props);
  const { reordering } = list;

  if (reordering) {
    return <ReorderView spec={props} list={list} reordering={reordering} />;
  }

  const canCreate = Boolean(props.newLink && props.canWrite && !list.deleted);

  return (
    <div className="flex flex-col gap-3">
      {canCreate ? (
        <TopBarActions
          primary={
            <PrimaryActionButton asChild>
              <Link to={props.newLink!}>
                <Plus aria-hidden="true" />
                <span>{t(DL.new)}</span>
              </Link>
            </PrimaryActionButton>
          }
        />
      ) : null}
      <ListToolbar spec={props} list={list} />

      <ListBody spec={props} list={list} canCreate={canCreate} />

      {list.barShown ? <SelectionBar spec={props} list={list} /> : null}

      <BulkDialogs list={list} timeZone={props.timeZone} />
    </div>
  );
}
