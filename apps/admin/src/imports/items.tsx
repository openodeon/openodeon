/**
 * What an applied import did, row by row: the item each row created, updated or left
 * unchanged, linked to its editor, the rows that failed with their reasons, and the items rows
 * created by name (places, tags, participants). Paged with "load more", filtered by result.
 */
import { msg } from "@openodeon/i18n";
import type { Import, ImportItem, ImportProblem } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Select,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
import { useState, type ReactNode } from "react";
import { importItemsQuery } from "./queries.ts";
import { useOrg } from "../auth/session.tsx";
import { resourceByKey } from "../content/resources.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { FilterBar } from "../shell/page.tsx";

const M = {
  title: msg("admin.import.items.title", "Row by row"),
  show: msg("admin.import.items.show", "Show"),
  empty: msg("admin.import.items.empty", "No row with this result."),
  emptyRelated: msg("admin.import.items.empty_related", "No item was created by name."),
  row: msg("admin.import.items.row", "Row"),
  result: msg("admin.import.items.result", "Result"),
  item: msg("admin.import.items.item", "Item"),
  details: msg("admin.import.items.details", "Details"),
  createdForRow: msg("admin.import.items.created_by_name", "Created by name"),
  deleted: msg("admin.import.items.deleted", "deleted"),
  gone: msg("admin.import.items.gone", "no longer exists"),
  loadMore: msg("admin.list.load_more", "Load more"),
  retry: msg("admin.page.retry", "Try again"),
  filters: {
    rows: msg("admin.import.items.f.rows", "Every row"),
    created: msg("admin.import.items.f.created", "Created"),
    updated: msg("admin.import.items.f.updated", "Updated"),
    unchanged: msg("admin.import.items.f.unchanged", "Unchanged"),
    failed: msg("admin.import.items.f.failed", "Failed"),
    related: msg("admin.import.items.f.related", "Items created by name"),
  },
  outcomes: {
    created: msg("admin.import.items.o.created", "Created"),
    updated: msg("admin.import.items.o.updated", "Updated"),
    unchanged: msg("admin.import.items.o.unchanged", "Unchanged"),
    failed: msg("admin.import.items.o.failed", "Failed"),
  },
};

const TONE = {
  created: "success",
  updated: "info",
  unchanged: "neutral",
  failed: "danger",
} as const;

export type ItemsFilter = keyof typeof M.filters;

/** The query of a filter: rows (all, or one result), or the related items. */
export function itemsQuery(filter: ItemsFilter): {
  kind: "row" | "related";
  outcome?: ImportItem["outcome"];
} {
  if (filter === "rows") return { kind: "row" };
  if (filter === "related") return { kind: "related" };
  return { kind: "row", outcome: filter };
}

/** The editor of an item, when it still has one. */
export function itemLink(base: string, item: ImportItem): string | null {
  if (!item.id || !item.exists || item.deleted) return null;
  const key = item.resource === "lineup-entries" ? "lineup" : item.resource;
  return `${base}/c/${key}/${item.id}`;
}

export function ImportItems({
  imp,
  base,
  problem,
}: {
  imp: Import;
  /** The edition's admin path, under which items' editors are. */
  base: string;
  /** A failed row's reason, as the preview shows it. */
  problem: (p: ImportProblem) => ReactNode;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const [filter, setFilter] = useState<ItemsFilter>("rows");
  const q = useInfiniteQuery(importItemsQuery(org.id, imp.id, filter, itemsQuery(filter)));
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const typeOf = (name: string) => {
    const r = resourceByKey(name);
    return r ? t(r.one) : name;
  };

  let body: ReactNode;
  if (q.isLoading) {
    body = (
      <div className="flex justify-center p-6">
        <Spinner />
      </div>
    );
  } else if (q.error) {
    body = (
      <Alert
        tone="danger"
        action={
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            {t(M.retry)}
          </Button>
        }
      >
        {errorMessage(t, q.error)}
      </Alert>
    );
  } else if (!items.length) {
    body = (
      <EmptyState
        icon={<ListChecks />}
        title={t(filter === "related" ? M.emptyRelated : M.empty)}
      />
    );
  } else {
    body = (
      <>
        <Table>
          <THead>
            <Tr>
              <Th className="w-16">{t(M.row)}</Th>
              <Th className="w-28">{t(M.result)}</Th>
              <Th>{t(M.item)}</Th>
              <Th>{t(M.details)}</Th>
            </Tr>
          </THead>
          <TBody>
            {items.map((it) => {
              const href = itemLink(base, it);
              const name = it.label ?? it.id?.slice(0, 8) ?? "";
              return (
                <Tr key={`${it.row}:${it.kind}:${it.id ?? ""}`} data-testid="import-item">
                  <Td className="tabular-nums">{f.number(it.row)}</Td>
                  <Td>
                    <Badge tone={TONE[it.outcome]}>{t(M.outcomes[it.outcome])}</Badge>
                  </Td>
                  <Td>
                    {it.id ? (
                      <span className="inline-flex flex-wrap items-baseline gap-1">
                        <span className="text-muted-foreground">{typeOf(it.resource)}</span>
                        {href ? (
                          <Link
                            to={href}
                            className="font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            <bdi>{name}</bdi>
                          </Link>
                        ) : (
                          <bdi className="font-medium">{name}</bdi>
                        )}
                        {it.deleted ? (
                          <Badge tone="neutral">{t(M.deleted)}</Badge>
                        ) : !it.exists ? (
                          <Badge tone="neutral">{t(M.gone)}</Badge>
                        ) : null}
                      </span>
                    ) : null}
                  </Td>
                  <Td className="text-sm">
                    {it.errors.length ? (
                      <ul className="flex flex-col gap-0.5">
                        {it.errors.map((e, i) => (
                          <li key={i} className="text-destructive">
                            {problem(e)}
                          </li>
                        ))}
                      </ul>
                    ) : it.kind === "related" ? (
                      <span className="text-muted-foreground">{t(M.createdForRow)}</span>
                    ) : it.ref ? (
                      <span className="font-mono text-xs text-muted-foreground">{it.ref}</span>
                    ) : null}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
        {q.hasNextPage ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => void q.fetchNextPage()}
            disabled={q.isFetchingNextPage}
          >
            {t(M.loadMore)}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="import-items">
      <FilterBar bleed={false} className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="import-items" className="font-semibold">
          {t(M.title)}
        </h3>
        {/* A toolbar: the label sits beside its control, on the heading's line. */}
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t(M.show)}</span>
          <Select
            value={filter}
            onChange={(e) => setFilter(e.target.value as ItemsFilter)}
            className="w-auto min-w-40"
          >
            {(Object.keys(M.filters) as ItemsFilter[]).map((k) => (
              <option key={k} value={k}>
                {t(M.filters[k])}
              </option>
            ))}
          </Select>
        </label>
      </FilterBar>
      {body}
    </section>
  );
}
