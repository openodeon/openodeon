/** What is under the filter bar: the list loading, failing, empty, or its table and count. */
import { Alert, Button, EmptyState } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { Inbox, Plus, Search, Trash2, Undo2 } from "lucide-react";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { TableSkeleton } from "./skeleton.tsx";
import { DL } from "./strings.ts";
import { ListTable } from "./table.tsx";
import { ClearFilters } from "./toolbar.tsx";
import type { DataListProps } from "./types.ts";
import type { ListState } from "./use-data-list.ts";

export function ListBody({
  spec,
  list,
  canCreate,
}: {
  spec: DataListProps;
  list: ListState;
  canCreate: boolean;
}) {
  const t = useT();
  const { hasStatus, canWrite, canPublish } = spec;
  const deletable = spec.deletable ?? true;
  const { q, loaded, shown, search, status, activeTag, extra, deleted, showDeleted } = list;
  const Icon = spec.icon;
  const newButton = spec.newLink ? (
    <Button asChild>
      <Link to={spec.newLink}>
        <Plus aria-hidden="true" />
        {t(DL.new)}
      </Link>
    </Button>
  ) : null;
  const clearButton = <ClearFilters variant="outline" list={list} />;
  // The server's filters found nothing: the list is empty because of them.
  const filteredOut = Boolean(
    search || status || activeTag || spec.filters?.some((flt) => flt.server && extra[flt.id]),
  );
  const withCheckbox =
    (Boolean(spec.selectionActions) || (deletable ? canWrite : hasStatus && canPublish)) &&
    !deleted;

  if (q.isLoading) {
    return (
      <TableSkeleton
        checkbox={withCheckbox}
        thumbnail={Boolean(spec.thumbnail)}
        label={t(DL.loading)}
      />
    );
  }
  if (q.error) {
    return (
      <Alert
        tone="danger"
        action={
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            {t(DL.retry)}
          </Button>
        }
      >
        {errorMessage(t, q.error)}
      </Alert>
    );
  }
  if (loaded.length === 0 && search) {
    return (
      <EmptyState
        icon={<Search />}
        title={t(DL.noSearchMatch, { query: search })}
        description={typeof spec.search === "object" ? undefined : t(DL.noSearchMatchHint)}
        action={clearButton}
      />
    );
  }
  if (loaded.length === 0 && filteredOut) {
    return <EmptyState icon={<Search />} title={t(DL.noFilterMatch)} action={clearButton} />;
  }
  if (loaded.length === 0) {
    return (
      <EmptyState
        icon={deleted ? <Trash2 /> : Icon ? <Icon /> : <Inbox />}
        title={deleted ? t(DL.emptyDeleted) : t(DL.empty)}
        description={deleted ? undefined : spec.emptyHint}
        action={
          deleted ? (
            <Button variant="outline" onClick={() => showDeleted(false)}>
              <Undo2 aria-hidden="true" />
              {t(DL.leaveDeleted)}
            </Button>
          ) : canCreate ? (
            newButton
          ) : undefined
        }
      />
    );
  }
  return (
    <>
      {shown.length === 0 ? (
        // The loaded items are all hidden by the screen's own filters.
        <EmptyState icon={<Search />} title={t(DL.noMatch)} action={clearButton} />
      ) : (
        <ListTable spec={spec} list={list} withCheckbox={withCheckbox} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span role="status">
          {shown.length === loaded.length
            ? t(DL.shown, { count: loaded.length })
            : t(DL.matching, { shown: shown.length, count: loaded.length })}
        </span>
        {q.hasNextPage ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void q.fetchNextPage()}
            disabled={q.isFetchingNextPage}
          >
            {t(DL.loadMore)}
          </Button>
        ) : null}
      </div>
    </>
  );
}
