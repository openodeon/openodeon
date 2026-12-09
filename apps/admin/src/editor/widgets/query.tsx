/**
 * The `query` widget (a `DataQuery`): the source is fixed by the field's
 * `sources` and shown as text; the filters, the sorts and the limit offered are the ones that mean
 * something for that source (`QUERY_CAPABILITIES`), each with a control that picks a real value: a
 * tag, a category or a place of the edition, a day of the edition (a date within its days, or any
 * date for a venue), a season of a venue, a kind of place. A custom
 * collection is picked among the event's, and its `data` filter offers a control per property its
 * schema lets the resolver match: a yes or no, a choice, a text, a number, a date, an item it
 * points at. Without the collection's schema the filter is JSON.
 */
import { msg } from "@openodeon/i18n";
import {
  collectionPropertyOrder,
  dataQueryFilterSchema,
  dataQuerySchema,
  fieldMeta,
  Place,
  QUERY_CAPABILITIES,
  QUERY_LIMIT_MAX,
  REF_KEYWORD,
  TRANSLATABLE_KEYWORD,
  type DataQuery,
  type DataQueryFilter,
  type QueryFilterKey,
  type QuerySource,
} from "@openodeon/schema";
import {
  Alert,
  Button,
  Combobox,
  Field,
  Input,
  Select,
  Textarea,
  cn,
  useFieldControl,
} from "@openodeon/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useOrg } from "../../auth/session.tsx";
import { queryCountQuery } from "../queries.ts";
import { X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { z } from "zod";
import {
  editionDays,
  isVenue,
  itemLabel,
  pickText,
  useLookup,
  useOptionalEventCtx,
  type LookupTarget,
} from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import { useLabel, W, type WidgetProps } from "../../forms/widget.ts";
import { structureEditable, useEditorField, useNestedField } from "./context.ts";

export const QW = {
  source: msg("admin.site.editor.query.source", "Shows"),
  edition: msg("admin.site.editor.query.edition", "Of"),
  editionCurrent: msg("admin.site.editor.query.edition_current", "The current edition"),
  editionHelp: msg(
    "admin.site.editor.query.edition_help",
    "Choose another edition to show what it held, such as last year's lineup. Its items then have their pages on the site.",
  ),
  editionMissing: msg(
    "admin.site.editor.query.edition_missing",
    "An edition that no longer exists",
  ),
  filters: msg("admin.site.editor.query.show_only", "Show only"),
  any: msg("admin.site.editor.query.any", "Any"),
  sort: msg("admin.site.editor.query.sort", "Order"),
  // No sort: the order the items are stored in, which is no order an organizer chose.
  stored: msg("admin.site.editor.query.no_order", "No particular order"),
  limit: msg("admin.site.editor.query.limit", "At most"),
  noLimit: msg("admin.site.editor.query.no_limit", "All"),
  limitHelp: msg("admin.site.editor.query.limit_help", "Leave empty to show every item."),
  data: msg("admin.site.editor.query.data", 'Properties and values, as JSON: {"genre": "jazz"}'),
  collection: msg("admin.site.editor.query.collection", "Collection"),
  missingCollection: msg(
    "admin.site.editor.query.missing_collection",
    "{key} (not a collection of the event)",
  ),
  noCollections: msg(
    "admin.site.editor.query.no_collections",
    "The event has no custom collections yet. Create one under Custom collections, then choose it here.",
  ),
  yes: msg("admin.site.editor.query.yes", "Yes"),
  no: msg("admin.site.editor.query.no", "No"),
  otherData: msg("admin.site.editor.query.other_data", "Other conditions"),
  removeCondition: msg(
    "admin.site.editor.query.remove_condition",
    "Remove the condition on {name}",
  ),
  count: msg(
    "admin.site.editor.query.count",
    "{count, plural, =0 {Nothing matches in the published data now.} one {# item in the published data now.} other {# items in the published data now.}}",
  ),
};

const queryShape = (dataQuerySchema as unknown as z.ZodObject).shape as Record<string, z.ZodType>;
const filterShape = dataQueryFilterSchema.shape as Record<string, z.ZodType>;
const SOURCE_OPTIONS = fieldMeta(queryShape.source!)?.options ?? [];
const SORT_OPTIONS = fieldMeta(queryShape.sort!)?.options ?? [];
const WHEN_OPTIONS = fieldMeta(filterShape.when!)?.options ?? [];
const PLACE_KINDS = fieldMeta(Place.schema.shape.kind)?.options ?? [];

/** An edition of at most this many days lists them; a longer one takes a date input. */
export const LISTED_DAYS_MAX = 60;

/**
 * Every day from `startsOn` to `endsOn` (`YYYY-MM-DD`), or null when there are more than
 * `LISTED_DAYS_MAX`.
 */
export function daysOf(startsOn: string, endsOn: string): string[] | null {
  const out: string[] = [];
  const d = new Date(`${startsOn}T00:00:00Z`);
  const end = new Date(`${endsOn}T00:00:00Z`);
  while (d <= end) {
    if (out.length === LISTED_DAYS_MAX) return null;
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** Sources that serve the same items whatever the edition. */
const EVERY_EDITION: readonly QuerySource[] = ["categories", "seasons", "tags", "pages", "media"];

const LOOKUPS: Partial<Record<QueryFilterKey, LookupTarget>> = {
  tagId: "tag",
  categoryId: "category",
  seasonId: "season",
  placeId: "place",
  participantId: "participant",
  activityId: "activity",
  activityTypeId: "activityType",
};

/** Filters only a venue has: a festival's editions are its years. */
const VENUE_FILTERS: readonly QueryFilterKey[] = ["seasonId"];

export function QueryWidget({ field, value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const label = useLabel();
  const control = useFieldControl();
  const ctx = useEditorField();
  const editable = structureEditable(ctx, disabled);
  const nested = useNestedField();
  const q = (value && typeof value === "object" ? value : {}) as Partial<DataQuery>;
  // The sources the field accepts (its metadata); the schema refuses any other.
  const sources = (
    field.sources?.length ? field.sources : SOURCE_OPTIONS.map((o) => o.value)
  ) as QuerySource[];
  const source = (q.source ?? sources[0] ?? "sessions") as QuerySource;
  const caps = QUERY_CAPABILITIES[source] ?? { filters: [], sorts: [] };
  const filter = (q.filter ?? {}) as DataQueryFilter;
  const sourceLabel = SOURCE_OPTIONS.find((o) => o.value === source);
  const collections = useLookup(source === "custom" ? "collection" : undefined);
  const collection = collections.items.find((c) => c.key === q.collection);
  // A page or a screen may show what another edition held. Sources that are the same in every
  // edition have nothing to choose.
  const editions = useLookup("edition");
  const event = useOptionalEventCtx();
  const pickEdition = !EVERY_EDITION.includes(source) && editions.items.length > 1;
  const other = q.edition !== undefined && q.edition !== event?.edition?.id;

  const count = useQueryCount(ctx.count, ctx.locale, value ? { ...q, source } : null);
  const write = (next: Partial<DataQuery>, to: QuerySource = source) => {
    const out: Record<string, unknown> = { ...next, source: to };
    if (out.filter && Object.keys(out.filter as object).length === 0) delete out.filter;
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    onChange(out);
  };
  const setFilter = (key: QueryFilterKey, v: unknown) => {
    const next = { ...filter } as Record<string, unknown>;
    if (v === undefined || v === "" || v === null) delete next[key];
    else next[key] = v;
    write({ ...q, filter: next as DataQueryFilter });
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-4",
        nested ? "border-s-2 ps-3" : "max-w-2xl rounded-md border bg-surface p-3",
      )}
      id={control.id}
    >
      {sources.length > 1 ? (
        <Field label={t(QW.source)} className={CHOICE}>
          <Select
            value={source}
            disabled={!editable}
            // Filters and sorts belong to a source: another source starts without them.
            onChange={(e) => write({}, e.target.value as QuerySource)}
          >
            {sources.map((v) => {
              const o = SOURCE_OPTIONS.find((x) => x.value === v);
              return (
                <option key={v} value={v}>
                  {o ? label(o.label) : v}
                </option>
              );
            })}
          </Select>
        </Field>
      ) : (
        <p className="text-sm">
          <span className="text-muted-foreground">{t(QW.source)}: </span>
          <span className="font-medium">{sourceLabel ? label(sourceLabel.label) : source}</span>
        </p>
      )}
      {source === "custom" ? (
        <CollectionSelect
          value={q.collection}
          items={collections.items}
          loaded={!collections.isLoading}
          disabled={!editable}
          // A data filter names the properties of one collection: another starts without it.
          onChange={(key) => write({ ...q, collection: key, filter: undefined })}
        />
      ) : null}
      {pickEdition || q.edition !== undefined ? (
        <Field
          label={t(QW.edition)}
          // The help speaks of the website's pages.
          help={ctx.surface === "app" ? undefined : t(QW.editionHelp)}
          className={CHOICE}
        >
          <Select
            value={q.edition ?? ""}
            disabled={!editable}
            onChange={(e) => {
              const edition = e.target.value || undefined;
              // "Now" and "today" say nothing of an edition that is over.
              const { when: _when, ...rest } = filter;
              write({ ...q, edition, filter: edition ? rest : filter });
            }}
          >
            <option value="">{t(QW.editionCurrent)}</option>
            {editions.items.map((e) => (
              <option key={e.id} value={e.id}>
                {pickText(e.name, [ctx.locale, ...ctx.locales]) ?? e.id}
              </option>
            ))}
            {q.edition !== undefined && !editions.byId.has(q.edition) && !editions.isLoading ? (
              <option value={q.edition}>{t(QW.editionMissing)}</option>
            ) : null}
          </Select>
        </Field>
      ) : null}
      {caps.filters.length ? (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t(QW.filters)}
          </legend>
          {/* As many columns as fit, all the same width: one in a narrow panel. */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] items-start gap-3">
            {caps.filters
              .filter((key) => !(other && key === "when"))
              .filter((key) => isVenue(event?.event) || !VENUE_FILTERS.includes(key))
              .map((key) => (
                <FilterControl
                  key={key}
                  name={key}
                  value={filter[key]}
                  disabled={!editable}
                  source={source}
                  schema={collection?.jsonSchema}
                  onChange={(v) => setFilter(key, v)}
                />
              ))}
          </div>
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-start gap-3">
        {caps.sorts.length ? (
          <Field label={t(QW.sort)} className={CHOICE}>
            <Select
              value={q.sort ?? ""}
              disabled={!editable}
              onChange={(e) =>
                write({ ...q, sort: (e.target.value || undefined) as DataQuery["sort"] })
              }
            >
              <option value="">{t(QW.stored)}</option>
              {caps.sorts.map((s) => {
                const o = SORT_OPTIONS.find((x) => x.value === s);
                return (
                  <option key={s} value={s}>
                    {o ? label(o.label) : s}
                  </option>
                );
              })}
            </Select>
          </Field>
        ) : null}
        <Field label={t(QW.limit)} help={t(QW.limitHelp)} className="grow basis-40">
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={QUERY_LIMIT_MAX}
            placeholder={t(QW.noLimit)}
            value={q.limit ?? ""}
            disabled={!editable}
            className="w-28"
            onChange={(e) => {
              const n = e.target.value === "" ? undefined : Math.trunc(Number(e.target.value));
              write({ ...q, limit: n !== undefined && Number.isFinite(n) ? n : undefined });
            }}
          />
        </Field>
      </div>
      {count !== null ? (
        <p className="text-xs text-muted-foreground" role="status">
          {t(QW.count, { count })}
        </p>
      ) : null}
    </div>
  );
}

/** A choice among a few names: half a line where there is room, the panel's width otherwise. */
const CHOICE = "max-w-sm grow basis-40";

/**
 * How many items the query gives now, from the preview's engine (the site screens); null outside
 * them, while the engine loads, or while the first count runs.
 */
function useQueryCount(
  count: ((q: DataQuery) => Promise<number>) | undefined,
  locale: string,
  query: Partial<DataQuery> | null,
): number | null {
  const { org } = useOrg();
  const key = useDebounced(query ? JSON.stringify(query) : "");
  const r = useQuery({
    ...queryCountQuery(org.id, locale, key, () => count!(JSON.parse(key) as DataQuery)),
    enabled: !!count && key !== "",
    placeholderData: keepPreviousData,
  });
  return count && r.data !== undefined ? r.data : null;
}

/**
 * One filter: its name above its control. A picker's button says its value ("Any"), and is named
 * by the label and that value together (the `Combobox` does so inside a labelled `Field`).
 * `group` is for a control made of several.
 */
function Row({
  label,
  children,
  group = false,
  wide = false,
  help,
  error,
}: {
  label: string;
  children: ReactNode;
  group?: boolean;
  /** A value that needs the line: JSON. */
  wide?: boolean;
  help?: string;
  error?: string | undefined;
}) {
  return (
    <Field
      label={<span>{label}</span>}
      help={help}
      error={error}
      group={group}
      className={wide ? "col-span-full" : undefined}
    >
      {children}
    </Field>
  );
}

function FilterControl({
  name,
  value,
  disabled,
  source,
  schema,
  onChange,
}: {
  name: QueryFilterKey;
  value: unknown;
  disabled: boolean;
  source: QuerySource;
  /** The custom collection's JSON Schema, once loaded. */
  schema?: unknown;
  onChange: (v: unknown) => void;
}) {
  const t = useT();
  const label = useLabel();
  const f = useFormat();
  const event = useOptionalEventCtx();
  const meta = fieldMeta(filterShape[name]!);
  const text = meta ? label(meta.label) : name;
  const target = LOOKUPS[name];
  if (target) {
    return (
      <Row label={text}>
        <LookupSelect
          target={target}
          value={typeof value === "string" ? value : undefined}
          disabled={disabled}
          onChange={onChange}
        />
      </Row>
    );
  }
  const range = event?.edition ? editionDays(event.edition) : null;
  // A date typed in: any day for an edition without dates (a venue's), else one of its days.
  const dateInput = (v: string) => (
    <Row label={text}>
      <Input
        type="date"
        value={v}
        min={range?.[0]}
        max={range?.[1]}
        disabled={disabled}
        className="w-auto"
        onChange={(e) => onChange(e.target.value)}
      />
    </Row>
  );
  switch (name) {
    case "from":
    case "to":
      return dateInput(typeof value === "string" ? value : "");
    case "day": {
      const v = typeof value === "string" ? value : "";
      const days = range ? daysOf(...range) : null;
      // No days to list (a venue's edition), or too many to: the day is typed.
      if (event?.edition && !days) return dateInput(v);
      return (
        <Row label={text}>
          <Select value={v} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            <option value="">{t(QW.any)}</option>
            {v && !days?.includes(v) ? <option value={v}>{v}</option> : null}
            {(days ?? []).map((d) => (
              <option key={d} value={d}>
                {f.date(d)}
              </option>
            ))}
          </Select>
        </Row>
      );
    }
    case "when":
      return (
        <Row label={text}>
          <Select
            value={typeof value === "string" ? value : ""}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">{t(QW.any)}</option>
            {WHEN_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {label(o.label)}
              </option>
            ))}
          </Select>
        </Row>
      );
    case "kind":
      return source === "places" ? (
        <Row label={text}>
          <Select
            value={typeof value === "string" ? value : ""}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">{t(QW.any)}</option>
            {PLACE_KINDS.map((o) => (
              <option key={o.value} value={o.value}>
                {label(o.label)}
              </option>
            ))}
          </Select>
        </Row>
      ) : (
        <Row label={text}>
          <Input
            value={typeof value === "string" ? value : ""}
            disabled={disabled}
            spellCheck={false}
            autoCapitalize="off"
            className="font-mono"
            placeholder={t(QW.any)}
            onChange={(e) => onChange(e.target.value.trim().toLowerCase())}
          />
        </Row>
      );
    case "rank":
      return (
        <Row label={text}>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            className="w-28"
            placeholder={t(QW.any)}
            value={typeof value === "number" ? value : ""}
            disabled={disabled}
            onChange={(e) =>
              onChange(
                e.target.value === "" ? undefined : Math.max(1, Math.trunc(Number(e.target.value))),
              )
            }
          />
        </Row>
      );
    case "data":
      return schema ? (
        <DataFields schema={schema} value={value} disabled={disabled} onChange={onChange} />
      ) : (
        <DataFilter label={text} value={value} disabled={disabled} onChange={onChange} />
      );
    default:
      return null;
  }
}

/** The custom collection a query reads, among the event's. One the event lacks stays shown. */
function CollectionSelect({
  value,
  items,
  loaded,
  disabled,
  onChange,
}: {
  value: string | undefined;
  items: readonly { id: string; key?: unknown; name?: unknown }[];
  loaded: boolean;
  disabled: boolean;
  onChange: (key: string) => void;
}) {
  const t = useT();
  const ctx = useEditorField();
  const known = items.some((c) => c.key === value);
  if (loaded && items.length === 0) return <Alert tone="info">{t(QW.noCollections)}</Alert>;
  return (
    <Field label={t(QW.collection)} className={CHOICE}>
      <Select
        value={value ?? ""}
        disabled={disabled || !loaded}
        onChange={(e) => onChange(e.target.value)}
      >
        {value && !known && loaded ? (
          <option value={value}>{t(QW.missingCollection, { key: value })}</option>
        ) : null}
        {items.map((c) => (
          <option key={c.id} value={String(c.key)}>
            {pickText(c.name, [ctx.locale, ...ctx.locales]) ?? String(c.key)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

type Json = Record<string, unknown>;
const isJson = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/** A property the resolver can match (`data`), and the control that picks its value. */
type Matchable =
  | {
      name: string;
      label: string;
      kind: "boolean" | "text" | "number" | "date";
    }
  | { name: string; label: string; kind: "enum"; options: string[] }
  | { name: string; label: string; kind: "ref"; target: LookupTarget };

/**
 * The root properties of a collection a `data` filter can match by equality: a boolean, a number,
 * a plain or dated string, a choice, a reference to a participant, place, session or custom item,
 * alone or in a list. Not a translatable text (its value is the locale's), an address, an instant
 * or a media item.
 */
function matchable(schema: unknown): Matchable[] {
  const props = isJson(schema) && isJson(schema.properties) ? schema.properties : {};
  const out: Matchable[] = [];
  for (const name of collectionPropertyOrder(schema)) {
    const prop = props[name];
    if (!isJson(prop)) continue;
    const node = prop.type === "array" && isJson(prop.items) ? prop.items : prop;
    const label = typeof prop.title === "string" && prop.title ? prop.title : name;
    const ref = node[REF_KEYWORD];
    if (node.type === "boolean") out.push({ name, label, kind: "boolean" });
    else if (node.type === "integer" || node.type === "number")
      out.push({ name, label, kind: "number" });
    else if (node.type !== "string" || node[TRANSLATABLE_KEYWORD] === true) continue;
    else if (Array.isArray(node.enum))
      out.push({ name, label, kind: "enum", options: node.enum.map(String) });
    else if (typeof ref === "string") {
      if (ref !== "media") out.push({ name, label, kind: "ref", target: ref as LookupTarget });
    } else if (node.format === "date") out.push({ name, label, kind: "date" });
    else if (node.format === undefined) out.push({ name, label, kind: "text" });
  }
  return out;
}

/**
 * A custom collection's `data` filter as a control per property it can match, each empty for
 * "any". A condition on a property the schema does not offer stays, listed to be removed.
 */
function DataFields({
  schema,
  value,
  disabled,
  onChange,
}: {
  schema: unknown;
  value: unknown;
  disabled: boolean;
  onChange: (v: unknown) => void;
}) {
  const t = useT();
  const props = useMemo(() => matchable(schema), [schema]);
  const data = isJson(value) ? value : {};
  const set = (name: string, v: unknown) => {
    const next = { ...data };
    if (v === undefined || v === "") delete next[name];
    else next[name] = v;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const others = Object.keys(data).filter((k) => !props.some((p) => p.name === k));
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return (
    <>
      {props.map((p) => {
        const v = data[p.name];
        switch (p.kind) {
          case "boolean":
            return (
              <Row key={p.name} label={p.label}>
                <Select
                  value={typeof v === "boolean" ? String(v) : ""}
                  disabled={disabled}
                  onChange={(e) =>
                    set(p.name, e.target.value === "" ? undefined : e.target.value === "true")
                  }
                >
                  <option value="">{t(QW.any)}</option>
                  <option value="true">{t(QW.yes)}</option>
                  <option value="false">{t(QW.no)}</option>
                </Select>
              </Row>
            );
          case "enum":
            return (
              <Row key={p.name} label={p.label}>
                <Select
                  value={str(v)}
                  disabled={disabled}
                  onChange={(e) => set(p.name, e.target.value)}
                >
                  <option value="">{t(QW.any)}</option>
                  {str(v) && !p.options.includes(str(v)) ? (
                    <option value={str(v)}>{str(v)}</option>
                  ) : null}
                  {p.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              </Row>
            );
          case "number":
            return (
              <Row key={p.name} label={p.label}>
                <Input
                  type="number"
                  className="w-28"
                  placeholder={t(QW.any)}
                  value={typeof v === "number" ? v : ""}
                  disabled={disabled}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    set(p.name, e.target.value === "" || !Number.isFinite(n) ? undefined : n);
                  }}
                />
              </Row>
            );
          case "date":
            return (
              <Row key={p.name} label={p.label}>
                <Input
                  type="date"
                  value={str(v)}
                  disabled={disabled}
                  onChange={(e) => set(p.name, e.target.value)}
                />
              </Row>
            );
          case "text":
            return (
              <Row key={p.name} label={p.label}>
                <Input
                  value={str(v)}
                  placeholder={t(QW.any)}
                  disabled={disabled}
                  onChange={(e) => set(p.name, e.target.value)}
                />
              </Row>
            );
          case "ref":
            return (
              <Row key={p.name} label={p.label}>
                <LookupSelect
                  target={p.target}
                  value={str(v) || undefined}
                  disabled={disabled}
                  onChange={(id) => set(p.name, id)}
                />
              </Row>
            );
        }
      })}
      {others.length ? (
        <Row label={t(QW.otherData)} wide group>
          <ul className="flex flex-wrap gap-2">
            {others.map((k) => (
              <li
                key={k}
                className="flex items-center gap-1 rounded-md border bg-surface ps-2 font-mono text-xs"
              >
                {k}: {JSON.stringify(data[k])}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  aria-label={t(QW.removeCondition, { name: k })}
                  onClick={() => set(k, undefined)}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}
    </>
  );
}

/** A custom collection's properties to match, as JSON, applied once it parses. */
function DataFilter({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: unknown;
  disabled: boolean;
  onChange: (v: unknown) => void;
}) {
  const t = useT();
  const [text, setText] = useState(() => (value ? JSON.stringify(value) : ""));
  const [bad, setBad] = useState(false);
  return (
    <Row label={label} wide help={t(QW.data)} error={bad ? t(W.json) : undefined}>
      <Textarea
        rows={2}
        spellCheck={false}
        className="min-h-16 font-mono text-xs"
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value.trim()) {
            setBad(false);
            return onChange(undefined);
          }
          try {
            const v = JSON.parse(e.target.value) as unknown;
            const ok = !!v && typeof v === "object" && !Array.isArray(v);
            setBad(!ok);
            if (ok) onChange(v);
          } catch {
            setBad(true);
          }
        }}
      />
    </Row>
  );
}

function LookupSelect({
  target,
  value,
  disabled,
  onChange,
}: {
  target: LookupTarget;
  value: string | undefined;
  disabled: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const t = useT();
  const ctx = useEditorField();
  const { items, byId, isLoading } = useLookup(target);
  const locales = useMemo(() => [ctx.locale, ...ctx.locales], [ctx.locale, ctx.locales]);
  const options = useMemo(
    () =>
      items.map((r) => ({
        value: r.id,
        label: itemLabel(target, r, locales, r.id),
        ...(target === "tag" && typeof r.kind === "string" ? { hint: r.kind } : {}),
      })),
    [items, target, locales],
  );
  return (
    <Combobox
      options={options}
      value={value ?? null}
      onChange={(v) => onChange(v ?? undefined)}
      placeholder={t(QW.any)}
      searchPlaceholder={t(W.search)}
      clearLabel={t(W.clear)}
      loading={isLoading}
      disabled={disabled}
      {...(value
        ? { selectedLabel: pickText(byId.get(value)?.name, locales) ?? value.slice(0, 8) }
        : {})}
    />
  );
}
