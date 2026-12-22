/**
 * How the audit log shows what an entry recorded. A change is read with the field it
 * belongs to, as forms and list cells are (`describeEntity`): a relation by its target's name, an
 * instant in the edition's time zone, an option by its label, nested fields by theirs. A value with
 * no known field (a custom collection item's data, an operation's arguments) is laid out as text,
 * never as JSON.
 */
import { msg } from "@openodeon/i18n";
import {
  Activity,
  ActivityEntry,
  ActivityType,
  Article,
  Collection,
  CollectionItem,
  detailSchema,
  Edition,
  Event,
  Faq,
  LineupEntry,
  linkSchema,
  Media,
  Page as PageEntity,
  Participant,
  Partner,
  PartnerEntry,
  Promo,
  PromoEntry,
  Place,
  PlaceEntry,
  Session,
  Tag,
  Category,
  Season,
} from "@openodeon/schema";
import type { AuditLogEntry } from "@openodeon/sdk";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useMemo, type ReactNode } from "react";
import type { z } from "zod";
import { api, OdeonApiError } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { auditKeys } from "./queries.ts";
import {
  itemLabel,
  useLookup,
  useOptionalEventCtx,
  useSessionTitle,
  type LookupTarget,
} from "../content/context.tsx";
import type { Resource } from "../content/resources.ts";
import { describeEntity, describeJsonSchema, type FieldDesc } from "../forms/describe.ts";
import { useLabel, W } from "../forms/widget.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { C, Cell } from "../lists/cells.tsx";
import { useMedia } from "../media/by-id.ts";

const V = {
  longText: msg("admin.audit.long_text", "long text changed ({size})"),
  longList: msg(
    "admin.audit.long_list",
    "list of {count, plural, one {# item} other {# items}} changed",
  ),
  changed: msg("admin.audit.changed", "changed"),
  empty: msg("admin.audit.empty_value", "(empty)"),
  added: msg("admin.audit.added", "set to"),
  scheduledFor: msg("admin.audit.scheduled_for", "Scheduled for {when}"),
  browserTime: msg("admin.audit.browser_time", "{when}, {zone} time"),
  deletedRef: msg("admin.audit.deleted_ref", "{name} (deleted)"),
};

const ENTITIES: Record<string, { schema: z.ZodObject }> = {
  session: Session,
  participant: Participant,
  lineup_entry: LineupEntry,
  activity: Activity,
  activity_entry: ActivityEntry,
  activity_type: ActivityType,
  place: Place,
  place_entry: PlaceEntry,
  category: Category,
  season: Season,
  tag: Tag,
  partner: Partner,
  partner_entry: PartnerEntry,
  promo: Promo,
  promo_entry: PromoEntry,
  article: Article,
  faq: Faq,
  page: PageEntity,
  media: Media,
  collection: Collection,
  collection_item: CollectionItem,
  event: Event,
  edition: Edition,
};

/**
 * The fields naming an item's owner. Entity schemas give them no metadata where no form shows
 * them (an edition's event), yet a creation records them.
 */
const owner = (name: string, ref: string, label: FieldDesc["label"]): FieldDesc => ({
  name,
  kind: "relation",
  ref,
  label,
  translatable: false,
  required: true,
  multiple: false,
});
const OWNERS: Record<string, FieldDesc> = {
  eventId: owner("eventId", "event", msg("admin.audit.type.event", "Event")),
  editionId: owner("editionId", "edition", msg("admin.audit.type.edition", "Edition")),
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** A long text or list, kept as its size and hash (`summarizeValue` on the server). */
const isCut = (v: unknown): v is Json => isObject(v) && typeof v.sha256 === "string";

/**
 * An instant as the log shows it: in the edition's time zone, as lists and forms do. The
 * organization's log has no event, so it uses the browser's zone and names it.
 */
function useWhen(): (instant: string) => string {
  const t = useT();
  const f = useFormat();
  const ctx = useOptionalEventCtx();
  return (instant) => {
    if (ctx) return f.dateTime(instant, ctx.timeZone);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const when = f.dateTime(instant);
    return zone ? t(V.browserTime, { when, zone }) : when;
  };
}

/** The content locales names are read in: the event's, or the admin language without one. */
function useNameLocales(): string[] {
  const ctx = useOptionalEventCtx();
  const { locale } = useI18n();
  return ctx?.locales ?? [locale];
}

/** The SDK group of what a relation, media or tags field points at. */
const REF_GROUPS: Record<string, string> = {
  edition: "editions",
  participant: "participants",
  activity: "activities",
  activityType: "activityTypes",
  place: "places",
  partner: "partners",
  category: "categories",
  session: "sessions",
  event: "events",
  collection: "collections",
  media: "media",
  tag: "tags",
};
/** `collection:<key>` points at an item of a custom collection. */
const groupOf = (target: string): string | undefined =>
  target.startsWith("collection:") ? "collectionItems" : REF_GROUPS[target];
type Getter = { get: (id: string) => Promise<Resource> };

/**
 * The item an id names. Under an event, the lookups that forms and lists already hold answer
 * first. An id they do not know (another edition's, or any id in the organization's log) is read
 * by itself and kept, so an id costs one request however many entries name it. A deleted item
 * answers 404: the log still knows its name while its tombstone is kept.
 */
function useTarget(target: string, id: string) {
  const { org } = useOrg();
  const { locale } = useI18n();
  const ctx = useOptionalEventCtx();
  const lookup = useLookup(ctx ? (target as LookupTarget) : undefined);
  // The media library has no lookup: an item of it is read with the others the page names.
  const media = useMedia(target === "media" ? id : null);
  const known = lookup.byId.get(id) ?? media.media;
  const group = groupOf(target);
  const q = useQuery({
    queryKey: auditKeys.ref(org.id, target, id),
    enabled: !known && !lookup.isLoading && !media.isLoading && Boolean(group),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async (): Promise<{ item: Resource | null; label: string | null }> => {
      try {
        const item = await (api as unknown as Record<string, Getter>)[group!]!.get(id);
        return { item, label: null };
      } catch (err) {
        if (!(err instanceof OdeonApiError) || err.status !== 404) throw err;
        const page = await api.audit.list({
          entityId: id,
          limit: 1,
          locale: ctx?.defaultLocale ?? locale,
        });
        return { item: null, label: page.items[0]?.entity?.label ?? null };
      }
    },
  });
  return { item: known ?? q.data?.item ?? null, gone: q.data && !q.data.item ? q.data : null };
}

/** The name of the item an id points at; a short id while it loads or when it cannot be read. */
function RefName({ target, id }: { target: string; id: string }) {
  const t = useT();
  const locales = useNameLocales();
  const { item, gone } = useTarget(target, id);
  const sessionTitle = useSessionTitle(target === "session" && !!item && !item._title);
  const short = id.slice(0, 8);
  if (item) {
    // A session read by itself (another edition's) is named here, as the lookups name theirs.
    if (target === "session" && !item._title) {
      return <bdi data-content>{sessionTitle(item) || short}</bdi>;
    }
    // An event is named by its slug here, as in the log's headings.
    const name =
      target === "event" ? String(item.slug ?? short) : itemLabel(target, item, locales, short);
    return <bdi data-content>{name === item.id ? short : name}</bdi>;
  }
  if (gone?.label) return <bdi data-content>{t(V.deletedRef, { name: gone.label })}</bdi>;
  if (gone) return <span className="text-muted-foreground">{t(W.missingItem, { id: short })}</span>;
  return <code className="font-mono text-xs">{short}</code>;
}

function Joined({ items, by = ", " }: { items: ReactNode[]; by?: string }) {
  return (
    <span>
      {items.map((x, i) => (
        <Fragment key={i}>
          {i ? by : null}
          {x}
        </Fragment>
      ))}
    </span>
  );
}

function RefList({ target, ids }: { target: string; ids: string[] }) {
  return (
    <Joined
      items={ids.map((id) => (
        <RefName key={id} target={target} id={id} />
      ))}
    />
  );
}

/** The fields of one link and of one detail, for the lists `links` and `details` hold. */
const ITEM_FIELDS: Partial<Record<FieldDesc["kind"], { fields: FieldDesc[]; by: string }>> = {
  links: { fields: describeEntity(linkSchema), by: " · " },
  details: { fields: describeEntity(detailSchema), by: ": " },
};

/** Labelled lines: nested fields, the keys of free data, the locales of a translatable value. */
function Lines({ rows }: { rows: { key: string; name: ReactNode; body: ReactNode }[] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-wrap items-baseline gap-1">
          <span className="text-muted-foreground">{r.name}</span>
          {r.body}
        </li>
      ))}
    </ul>
  );
}

const localeName = (k: string) => (
  <span className="font-mono text-[11px] uppercase text-muted-foreground">{k}</span>
);

/** A recorded value, by the kind of its field when it has one. */
export function Value({ value, field }: { value: unknown; field?: FieldDesc | undefined }) {
  const t = useT();
  const f = useFormat();
  const when = useWhen();
  const label = useLabel();
  const { locale } = useI18n();
  if (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return <span className="text-muted-foreground">{t(V.empty)}</span>;
  if (isCut(value)) {
    if (typeof value.bytes === "number")
      return <em>{t(V.longText, { size: f.bytes(value.bytes) })}</em>;
    if (typeof value.items === "number") return <em>{t(V.longList, { count: value.items })}</em>;
    return <em>{t(V.changed)}</em>;
  }
  const scalar = typeof value !== "object";
  switch (field?.kind) {
    case "relation":
    case "media":
    case "tags": {
      const target = field.kind === "tags" ? "tag" : (field.ref ?? "");
      const ids = (Array.isArray(value) ? value : [value]).filter(
        (x): x is string => typeof x === "string",
      );
      if (groupOf(target) && ids.length) return <RefList target={target} ids={ids} />;
      break;
    }
    case "datetime":
      if (typeof value === "string") return <span>{when(value)}</span>;
      break;
    case "locale":
      if (typeof value === "string") return <span>{languageName(value, locale)}</span>;
      break;
    case "list":
      if (Array.isArray(value) && field.item) {
        const item = field.item;
        return (
          <Joined
            items={value.map((x, i) => (
              <Value key={i} value={x} field={item} />
            ))}
          />
        );
      }
      break;
    case "links":
    case "details": {
      const of = ITEM_FIELDS[field.kind]!;
      if (Array.isArray(value) && value.every(isObject))
        return (
          <ul className="flex flex-col gap-0.5">
            {value.map((x, i) => (
              <li key={i}>
                <Joined
                  by={of.by}
                  items={of.fields
                    .filter((s) => x[s.name] !== undefined && x[s.name] !== "")
                    .map((s) => (
                      <Value key={s.name} value={x[s.name]} field={s} />
                    ))}
                />
              </li>
            ))}
          </ul>
        );
      break;
    }
    case "object":
      if (isObject(value) && field.fields)
        return (
          <Lines
            rows={field.fields
              .filter((s) => value[s.name] !== undefined)
              .map((s) => ({
                key: s.name,
                name: label(s.label),
                body: <Value value={value[s.name]} field={s} />,
              }))}
          />
        );
      break;
    case "enum":
    case "date":
    case "number":
    case "boolean":
    case "color":
    case "slug":
      // One renderer per kind, the list's: an option's label, a formatted date or number.
      if (scalar)
        return (
          <span>
            <Cell
              field={{ ...field, translatable: false }}
              item={{ id: "", updatedAt: "", createdAt: "", [field.name]: value }}
              ctx={{ locales: [], timeZone: "UTC", lookups: {} }}
            />
          </span>
        );
      break;
    default:
  }
  // Recorded values are data, not interface text.
  if (typeof value === "string")
    return (
      <bdi className="break-words" data-content>
        {value}
      </bdi>
    );
  if (typeof value === "boolean") return <span>{t(value ? C.yes : C.no)}</span>;
  if (scalar) return <code className="font-mono text-xs">{String(value)}</code>;
  if (Array.isArray(value)) {
    if (value.some((x) => typeof x === "object" && x !== null))
      return (
        <ul className="flex flex-col gap-0.5">
          {value.map((x, i) => (
            <li key={i}>
              <Value value={x} />
            </li>
          ))}
        </ul>
      );
    return (
      <Joined
        items={value.map((x, i) => (
          <Value key={i} value={x} />
        ))}
      />
    );
  }
  return (
    <Lines
      rows={Object.entries(value as Json).map(([k, v]) => ({
        key: k,
        name: <bdi data-content>{k}</bdi>,
        body: <Value value={v} />,
      }))}
    />
  );
}

/** One change `{from, to}`: translatable values per locale, nested fields one by one. */
export function Change({
  change,
  field,
}: {
  change: { from?: unknown; to?: unknown };
  field?: FieldDesc | undefined;
}) {
  const t = useT();
  const label = useLabel();
  const { from, to } = change;
  const maps =
    (isObject(from) || from === undefined) &&
    (isObject(to) || to === undefined) &&
    !isCut(from) &&
    !isCut(to);
  if (maps) {
    const a = (from ?? {}) as Json;
    const b = (to ?? {}) as Json;
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    // `{ locale: value }` on both sides: only the locales that changed. A value whose field is
    // not known is taken for one when every key reads as a locale.
    const perLocale = field
      ? field.translatable
      : keys.every((k) => /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/.test(k));
    if (perLocale && keys.length) {
      const leaf = field ? { ...field, translatable: false } : undefined;
      return (
        <Lines
          rows={keys
            .filter((k) => !same(a[k], b[k]))
            .map((k) => ({
              key: k,
              name: localeName(k),
              body: <Change change={{ from: a[k], to: b[k] }} field={leaf} />,
            }))}
        />
      );
    }
    // Nested fields (an event's languages): the ones that changed, under their labels.
    if (field?.kind === "object" && field.fields && keys.length) {
      return (
        <Lines
          rows={field.fields
            .filter((s) => !same(a[s.name], b[s.name]))
            .map((s) => ({
              key: s.name,
              name: label(s.label),
              body: <Change change={{ from: a[s.name], to: b[s.name] }} field={s} />,
            }))}
        />
      );
    }
  }
  if (from === undefined)
    return (
      <span>
        {t(V.added)} <Value value={to} field={field} />
      </span>
    );
  if (to === undefined)
    return (
      <span>
        <Value value={from} field={field} /> →{" "}
        <span className="text-muted-foreground">{t(V.empty)}</span>
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-baseline gap-1">
      <Value value={from} field={field} /> <span aria-hidden="true">→</span>{" "}
      <Value value={to} field={field} />
    </span>
  );
}

/**
 * The time a write scheduled publication for, or null. Scheduling sets the status to published
 * and a time still ahead of the write: one fact for the reader, not a status and a date.
 */
function scheduledFor(changes: Json, at: string | undefined): string | null {
  const status = changes.status;
  const publishedAt = changes.publishedAt;
  if (!isObject(status) || status.to !== "published") return null;
  if (!isObject(publishedAt) || typeof publishedAt.to !== "string") return null;
  return at && Date.parse(publishedAt.to) > Date.parse(at) ? publishedAt.to : null;
}

/** The status row of a write that scheduled publication: "Draft → Scheduled for …". */
function Scheduled({ from, at, field }: { from: unknown; at: string; field?: FieldDesc }) {
  const t = useT();
  const when = useWhen();
  return (
    <span className="inline-flex flex-wrap items-baseline gap-1">
      {from !== undefined ? (
        <>
          <Value value={from} field={field} /> <span aria-hidden="true">→</span>{" "}
        </>
      ) : null}
      <span>{t(V.scheduledFor, { when: when(at) })}</span>
    </span>
  );
}

type Entry = Pick<AuditLogEntry, "summary" | "entity"> & { createdAt?: string };

/**
 * The fields of a custom collection item's `data`, from its collection's schema, so its values
 * read as in the item's form: the organizer's field titles, references by name. Undefined while
 * loading and when the item or its collection is gone; the data is then laid out by its keys.
 */
function useItemFields(entry: Entry): FieldDesc[] | undefined {
  const { org } = useOrg();
  const changes = entry.summary.changes;
  const id = entry.entity?.id ?? null;
  // A creation records the collection; a later change does not, and the item says it.
  const recorded =
    isObject(changes) && isObject(changes.collectionId) ? changes.collectionId.to : undefined;
  const collectionId = typeof recorded === "string" ? recorded : null;
  const q = useQuery({
    queryKey: auditKeys.itemFields(org.id, collectionId ?? id),
    enabled:
      entry.entity?.type === "collection_item" &&
      isObject(changes) &&
      "data" in changes &&
      Boolean(collectionId ?? id),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const of = collectionId ?? (await api.collectionItems.get(id!)).collectionId;
      return describeJsonSchema((await api.collections.get(of)).jsonSchema as Json);
    },
  });
  return q.data;
}

/** An entry's summary: field changes with their labels, then any other recorded detail. */
export function Summary({ entry }: { entry: Entry }) {
  const label = useLabel();
  const itemFields = useItemFields(entry);
  const fields = useMemo(() => {
    const e = entry.entity ? ENTITIES[entry.entity.type] : undefined;
    const map = new Map((e ? describeEntity(e.schema) : []).map((f) => [f.name, f]));
    const data = map.get("data");
    if (data && itemFields) map.set("data", { ...data, kind: "object", fields: itemFields });
    return map;
  }, [entry.entity, itemFields]);
  const { changes, ...rest } = entry.summary as { changes?: Json } & Json;
  const rows: { key: string; name: ReactNode; body: ReactNode }[] = [];
  if (isObject(changes)) {
    const scheduled = scheduledFor(changes, entry.createdAt);
    for (const [k, c] of Object.entries(changes)) {
      if (scheduled && k === "publishedAt") continue;
      // A creation records the new id, which the entry's heading already names.
      if (k === "id" && isObject(c) && c.to === entry.entity?.id) continue;
      // Every entry of the log is the organization's own.
      if (k === "orgId") continue;
      const f = fields.get(k) ?? OWNERS[k];
      rows.push({
        key: `c:${k}`,
        name: f ? label(f.label) : <code className="font-mono">{k}</code>,
        body: !isObject(c) ? null : scheduled && k === "status" ? (
          <Scheduled from={c.from} at={scheduled} field={f} />
        ) : (
          <Change change={c as { from?: unknown; to?: unknown }} field={f} />
        ),
      });
    }
  }
  for (const [k, v] of Object.entries(rest)) {
    rows.push({
      key: `r:${k}`,
      name: <code className="font-mono">{k}</code>,
      body: isObject(v) && ("from" in v || "to" in v) ? <Change change={v} /> : <Value value={v} />,
    });
  }
  if (!rows.length) return null;
  return (
    <dl className="mt-1 grid grid-cols-[minmax(6rem,max-content)_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.map((r) => (
        <div key={r.key} className="contents">
          <dt className="text-muted-foreground">{r.name}</dt>
          <dd className="min-w-0">{r.body}</dd>
        </div>
      ))}
    </dl>
  );
}
