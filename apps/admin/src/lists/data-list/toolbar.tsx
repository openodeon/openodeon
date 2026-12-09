/** The list's filter bar: the search, the sort and the options, then the filters. */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Select,
  Spinner,
} from "@openodeon/ui";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Ellipsis,
  GripVertical,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { ST, StateDot } from "../../content/status.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { FilterBar } from "../../shell/page.tsx";
import { FilterDates, FilterPill, FilterToggle, type DateField } from "../filter-pill.tsx";
import { Segmented } from "../segmented.tsx";
import { DL, SORT_LABELS } from "./strings.ts";
import type { DataListProps, Filter } from "./types.ts";
import type { ListState } from "./use-data-list.ts";

interface Parts {
  spec: DataListProps;
  list: ListState;
}

export function ListToolbar({ spec, list }: Parts) {
  const { hasStatus } = spec;
  // A list with a status, tags or filters of its own narrows on a second line.
  const secondLine =
    list.deleted || hasStatus || Boolean(spec.tags?.length) || Boolean(spec.filters?.length);
  return (
    <FilterBar>
      {/* Finding and ordering on the first line; narrowing on the second, when the list has
          anything to narrow by. */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {spec.search === false ? null : <SearchBox spec={spec} list={list} />}
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <SortControl spec={spec} list={list} />
            <OptionsMenu spec={spec} list={list} />
          </div>
        </div>
        {secondLine ? <Narrowing spec={spec} list={list} /> : null}
      </div>
    </FilterBar>
  );
}

export function ClearFilters({ variant, list }: { variant: "ghost" | "outline"; list: ListState }) {
  const t = useT();
  return (
    <Button variant={variant} onClick={list.clearFilters}>
      <X aria-hidden="true" />
      {t(DL.clearFilters)}
    </Button>
  );
}

function SearchBox({ spec, list }: Parts) {
  const t = useT();
  const { query, setQuery, setSelected, searching } = list;
  const searchLabel = typeof spec.search === "object" ? spec.search.label : t(DL.search);
  return (
    <label className="relative min-w-48 max-w-md flex-1">
      <span className="sr-only">{searchLabel}</span>
      <Search
        className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={query}
        onChange={(e) => (setQuery(e.target.value), setSelected(new Set()))}
        placeholder={searchLabel}
        className="ps-8"
        aria-busy={searching}
      />
      {searching ? (
        <span className="pointer-events-none absolute end-8 top-1/2 -translate-y-1/2">
          <Spinner label={t(DL.searching)} />
        </span>
      ) : null}
    </label>
  );
}

function SortControl({ spec, list }: Parts) {
  const t = useT();
  const { sortKey, setSortKey, desc, setDesc } = list;
  return (
    <div className="flex items-center gap-1">
      <Select
        aria-label={t(DL.sort)}
        value={sortKey}
        onChange={(e) => setSortKey(e.target.value)}
        className="w-auto"
      >
        {spec.sorts.map((s) => (
          <option key={s} value={s}>
            {SORT_LABELS[s] ? t(SORT_LABELS[s]) : s}
          </option>
        ))}
      </Select>
      <Button
        variant="outline"
        size="icon"
        onClick={() => setDesc((d) => !d)}
        aria-label={desc ? t(DL.descending) : t(DL.ascending)}
        aria-pressed={desc}
      >
        {desc ? (
          <ArrowDownWideNarrow aria-hidden="true" />
        ) : (
          <ArrowUpNarrowWide aria-hidden="true" />
        )}
      </Button>
    </div>
  );
}

function OptionsMenu({ spec, list }: Parts) {
  const t = useT();
  const { hasPosition, canWrite } = spec;
  const deletable = spec.deletable ?? true;
  const { deleted, showDeleted, startReorder } = list;
  return (hasPosition && canWrite && !deleted) || deletable || deleted ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          <Ellipsis aria-hidden="true" />
          {t(DL.options)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {hasPosition && canWrite && !deleted ? (
          <DropdownMenuItem onSelect={() => void startReorder()}>
            <GripVertical aria-hidden="true" />
            {t(DL.reorder)}
          </DropdownMenuItem>
        ) : null}
        {deletable || deleted ? (
          <DropdownMenuItem onSelect={() => showDeleted(!deleted)}>
            {deleted ? <Undo2 aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
            {deleted ? t(DL.leaveDeleted) : t(DL.showDeleted)}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
}

/**
 * The second line: the status and the choices shown whole, then a pill per filter (the screen's
 * choices and days, the tag, what is on or off).
 */
function Narrowing({ spec, list }: Parts) {
  const t = useT();
  const { hasStatus } = spec;
  const { deleted, showDeleted, status, setStatus, activeTag, setTag, extra, setExtra } = list;
  const statuses = [
    { value: "", label: t(DL.allStatusesShort) },
    { value: "published", label: t(ST.published), dot: "published" as const },
    { value: "draft", label: t(ST.draft), dot: "draft" as const },
    { value: "scheduled", label: t(ST.scheduledShort), dot: "scheduled" as const },
  ];
  const filters = spec.filters ?? [];
  const value = (flt: Filter) => extra[flt.id] ?? "";
  const set = (flt: Filter) => (v: string) => setExtra((x) => ({ ...x, [flt.id]: v }));
  const kind = (flt: Filter) => flt.kind ?? "select";
  // Date filters of one group share a pill, where the first of them stands.
  const dates = (flt: Filter): DateField[] =>
    filters
      .filter((x) => x.kind === "date" && (x.group ?? x.id) === (flt.group ?? flt.id))
      .map((x) => ({ id: x.id, label: x.label, value: value(x), onChange: set(x) }));
  return (
    <div className="flex flex-wrap items-center gap-2">
      {deleted ? (
        // Where the list is, said where the status filter was, with the way back.
        <div
          role="status"
          className="flex h-9 items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 ps-3 pe-1 text-sm"
        >
          <Trash2 className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="font-medium">{t(DL.deletedView)}</span>
          <Button size="sm" variant="ghost" onClick={() => showDeleted(false)}>
            {t(DL.leaveDeleted)}
          </Button>
        </div>
      ) : hasStatus ? (
        <Segmented
          label={t(DL.status)}
          value={status}
          onChange={setStatus}
          options={statuses.map((s) => ({
            value: s.value,
            label: s.label,
            mark: s.dot ? <StateDot state={s.dot} /> : null,
          }))}
        />
      ) : null}
      {filters.map((flt) =>
        kind(flt) === "segmented" ? (
          <Segmented
            key={flt.id}
            label={flt.label}
            value={value(flt)}
            onChange={set(flt)}
            options={flt.options}
          />
        ) : null,
      )}
      {filters.map((flt) =>
        kind(flt) === "select" ? (
          <FilterPill
            key={flt.id}
            label={flt.label}
            value={value(flt)}
            options={flt.options}
            onChange={set(flt)}
          />
        ) : kind(flt) === "date" && dates(flt)[0]?.id === flt.id ? (
          <FilterDates key={flt.id} label={flt.group ?? flt.label} fields={dates(flt)} />
        ) : null,
      )}
      {spec.tags && spec.tags.length ? (
        <FilterPill
          label={t(DL.tag)}
          value={activeTag}
          options={[
            { value: "", label: t(DL.allTags) },
            ...spec.tags.map((x) => ({ value: x.id, label: x.label })),
          ]}
          onChange={setTag}
        />
      ) : null}
      {filters.map((flt) =>
        kind(flt) === "toggle" ? (
          <FilterToggle
            key={flt.id}
            label={flt.label}
            hint={flt.hint}
            pressed={value(flt) !== ""}
            onChange={(on) => set(flt)(on ? (flt.options[1]?.value ?? "") : "")}
          />
        ) : null,
      )}
      {list.hasFilters ? <ClearFilters variant="ghost" list={list} /> : null}
    </div>
  );
}
