import {
  addDays,
  flattenCollectionItem,
  presentCollectionItem,
  presentSession,
  sessionHeadliners,
  type SessionBilling,
} from "@openodeon/schema";
import type { EditionResource, EventResource } from "@openodeon/sdk";
import {
  keepPreviousData,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { fileDescription } from "../media/label.ts";
import { contentKeys, itemQuery } from "./queries.ts";
import { resourceApi, type Page, type Resource } from "./resources.ts";
import { targetSource } from "./targets.ts";

export interface EventContextValue {
  event: EventResource;
  /** The edition in the URL; null on event-level screens before one exists. */
  edition: EditionResource | null;
  editions: EditionResource[];
  /** The event's current edition (`currentEdition`); null before it has one. */
  currentEdition: EditionResource | null;
  /** The event's content locales, default first. */
  locales: string[];
  defaultLocale: string;
  /**
   * The time zone times show in: the edition's in the URL, else the current edition's, else the
   * browser's before the event has an edition.
   */
  timeZone: string;
}

/**
 * The current edition of an event: the one the server names in `resolvedEditionId` (the edition
 * the organizer pinned, else the one the dates pick). Null without editions.
 */
export function currentEdition(
  event: Pick<EventResource, "resolvedEditionId">,
  editions: readonly EditionResource[],
): EditionResource | null {
  return editions.find((e) => e.id === event.resolvedEditionId) ?? null;
}

/**
 * Whether the event is a venue: a year-round programme in one edition without dates. The admin
 * shows that edition's settings as the event's and never speaks of editions.
 */
export function isVenue(event: Pick<EventResource, "perpetual"> | null | undefined): boolean {
  return event?.perpetual === true;
}

/** An edition's first and last day, or null for one without dates (a venue's). */
export function editionDays(
  e: Pick<EditionResource, "startsOn" | "endsOn">,
): [from: string, to: string] | null {
  return e.startsOn && e.endsOn ? [e.startsOn, e.endsOn] : null;
}

/**
 * The time zone of what concerns the event as a whole, such as a push notification, which goes to
 * the apps of the current edition: the current edition's, else the one times show in.
 */
export function currentZone(ctx: EventContextValue): string {
  return ctx.currentEdition?.timeZone ?? ctx.timeZone;
}

const Ctx = createContext<EventContextValue | null>(null);

export function EventProvider({
  value,
  children,
}: {
  value: EventContextValue;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useEventCtx(): EventContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useEventCtx outside an event route");
  return v;
}

export function useOptionalEventCtx(): EventContextValue | null {
  return useContext(Ctx);
}

/** The festival days of the current edition, first to last; empty for an edition without dates. */
export function useEditionDays(): string[] {
  const ctx = useEventCtx();
  return useMemo(() => {
    const days = ctx.edition ? editionDays(ctx.edition) : null;
    if (!days) return [];
    const out: string[] = [];
    for (let d = days[0]; d <= days[1] && out.length < 400; d = addDays(d, 1)) out.push(d);
    return out;
  }, [ctx.edition]);
}

export function eventLocales(e: EventResource): string[] {
  const { defaultLocale, enabledLocales } = e.locales;
  return [defaultLocale, ...enabledLocales.filter((l) => l !== defaultLocale)];
}

/** Picks a translatable value for display: the wanted locales in order, then any filled one. */
export function pickText(value: unknown, locales: readonly string[]): string | undefined {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return undefined;
  const map = value as Record<string, unknown>;
  for (const l of locales) {
    const v = map[l];
    if (typeof v === "string" && v) return v;
  }
  for (const v of Object.values(map)) if (typeof v === "string" && v) return v;
  return undefined;
}

/**
 * Picks a translatable value of any shape (a text, a list of credits): the wanted locales in
 * order, then the first locale that holds one.
 */
export function pickValue(value: Record<string, unknown>, locales: readonly string[]): unknown {
  for (const l of locales) if (value[l] !== undefined && value[l] !== "") return value[l];
  return Object.values(value).find((v) => v !== undefined && v !== "");
}

/** Every page of a list (up to `max` items), for pickers and labels. */
export async function listAll(
  list: (p: Record<string, unknown>) => Promise<Page>,
  params: Record<string, unknown>,
  max = 5000,
): Promise<Resource[]> {
  const out: Resource[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await list({ ...params, limit: 500, ...(cursor ? { cursor } : {}) });
    out.push(...page.items);
    if (!page.nextCursor || out.length >= max) return out;
    cursor = page.nextCursor;
  }
}

/**
 * What a relation or tag field can point at, listed whole for pickers and labels. The media library
 * is not among them: an item is read by its id (`media/by-id.ts`), and a picker pages through it.
 */
export type LookupTarget =
  | "participant"
  | "activity"
  | "activityType"
  | "activity-entries"
  | "place"
  | "partner"
  | "category"
  | "season"
  | "session"
  | "edition"
  | "collection"
  | "tag"
  | "lineup"
  | "place-entries"
  | "partner-entries"
  | "form"
  | "promo"
  | "promo-entries"
  | "ticketType"
  | "priceList"
  | "paymentAccount"
  | "allocation"
  | `collection:${string}`;

type ListFn = (p: Record<string, unknown>, o?: { signal?: AbortSignal }) => Promise<Page>;
const L = (g: keyof typeof api) => (api[g] as unknown as { list: ListFn }).list;

function source(
  target: LookupTarget,
  ids: { eventId: string; editionId: string | null },
): { list: ListFn; params: Record<string, unknown> } | null {
  switch (target) {
    case "participant":
      return { list: L("participants"), params: { event: ids.eventId } };
    case "activity":
      return { list: L("activities"), params: { event: ids.eventId } };
    case "activityType":
      return { list: L("activityTypes"), params: { event: ids.eventId, sort: "position" } };
    case "activity-entries":
      return ids.editionId
        ? { list: L("activityEntries"), params: { edition: ids.editionId, sort: "position" } }
        : null;
    case "tag":
      return { list: L("tags"), params: { event: ids.eventId, sort: "position" } };
    case "edition":
      return { list: L("editions"), params: { event: ids.eventId } };
    case "collection":
      return { list: L("collections"), params: { event: ids.eventId } };
    case "place":
      return { list: L("places"), params: { event: ids.eventId } };
    case "partner":
      return { list: L("partners"), params: { event: ids.eventId } };
    case "category":
      return { list: L("categories"), params: { event: ids.eventId, sort: "position" } };
    case "season":
      return { list: L("seasons"), params: { event: ids.eventId, sort: "startsOn" } };
    case "session":
      return ids.editionId ? { list: L("sessions"), params: { edition: ids.editionId } } : null;
    case "lineup":
      return ids.editionId
        ? { list: L("lineupEntries"), params: { edition: ids.editionId, sort: "position" } }
        : null;
    case "place-entries":
      return ids.editionId
        ? { list: L("placeEntries"), params: { edition: ids.editionId, sort: "position" } }
        : null;
    case "partner-entries":
      return ids.editionId
        ? { list: L("partnerEntries"), params: { edition: ids.editionId, sort: "position" } }
        : null;
    case "form":
      return { list: L("forms"), params: { event: ids.eventId, sort: "name" } };
    case "promo":
      return { list: L("promos"), params: { event: ids.eventId, sort: "name" } };
    case "promo-entries":
      return ids.editionId ? { list: L("promoEntries"), params: { edition: ids.editionId } } : null;
    case "ticketType":
      return ids.editionId
        ? { list: L("ticketTypes"), params: { edition: ids.editionId, sort: "position" } }
        : null;
    case "priceList":
      return ids.editionId
        ? { list: L("priceLists"), params: { edition: ids.editionId, sort: "name" } }
        : null;
    case "paymentAccount":
      return { list: L("paymentAccounts"), params: { sort: "name" } };
    // The edition's own pools: a session's are reached through the session.
    case "allocation":
      return ids.editionId
        ? { list: L("allocations"), params: { edition: ids.editionId, scope: "edition" } }
        : null;
    default:
      return null;
  }
}

/**
 * Reads every lookup again: after a write whose reach is not known here (an import, a bulk action,
 * a copy between editions). A write of one resource uses `content/saved.ts`.
 */
export function invalidateLookups(qc: QueryClient, orgId: string) {
  return qc.invalidateQueries({ queryKey: contentKeys.lookups(orgId) });
}

/** How to list a target's items: its list call and params, once a custom collection is resolved. */
function useLookupSource(target: LookupTarget | undefined) {
  const { org } = useOrg();
  const ctx = useOptionalEventCtx();
  const eventId = ctx?.event.id ?? "";
  const editionId = ctx?.edition?.id ?? null;
  const collections = useQuery({
    queryKey: contentKeys.lookup(org.id, "collection", eventId),
    queryFn: () => listAll(L("collections"), { event: eventId }),
    enabled: Boolean(target?.startsWith("collection:") && eventId),
    staleTime: 30_000,
  });
  const customKey = target?.startsWith("collection:") ? target.slice("collection:".length) : null;
  const custom = customKey ? collections.data?.find((c) => c.key === customKey) : undefined;
  const customId = custom?.id;
  const src = customKey
    ? customId
      ? { list: L("collectionItems"), params: { collection: customId } }
      : null
    : target
      ? source(target, { eventId, editionId })
      : null;
  const scope =
    target === "paymentAccount"
      ? null
      : [
            "session",
            "lineup",
            "activity-entries",
            "place-entries",
            "partner-entries",
            "promo-entries",
            "ticketType",
            "priceList",
            "allocation",
          ].includes(target ?? "")
        ? editionId
        : eventId;
  const lookup = [target ?? "none", customKey ? (customId ?? "pending") : scope] as const;
  return {
    src,
    key: contentKeys.lookup(org.id, ...lookup),
    searchKey: (q: string) => contentKeys.lookupSearch(org.id, ...lookup, q),
    enabled: Boolean(target && src && (target === "paymentAccount" || eventId)),
    resolving: collections.isLoading,
    /** A custom collection's JSON Schema, which names its items. */
    schema: custom?.jsonSchema,
  };
}

/**
 * Every item of a target, for pickers and for labels in lists. A custom collection target
 * (`collection:<key>`) lists that collection's items. With `wanted: false` nothing is read: what
 * another screen loaded is all there is.
 */
export function useLookup(target: LookupTarget | undefined, wanted = true) {
  const { src, key, enabled, resolving, schema } = useLookupSource(target);
  const q = useQuery({
    queryKey: key,
    queryFn: () => listAll(src!.list, src!.params),
    enabled: enabled && wanted,
    staleTime: 30_000,
  });
  const { items, isNaming } = useNamed(target, q.data, schema, wanted);
  const byId = useMemo(() => new Map(items.map((r) => [r.id, r])), [items]);
  return {
    items,
    byId,
    isLoading: q.isLoading || resolving,
    /** Whether the items are there and what names them (a session's activities) is not yet. */
    isNaming,
  };
}

/** The entries that put an item of the event in an edition, and the field naming the item. */
const ENTRIES: Partial<Record<string, { lookup: LookupTarget; field: string }>> = {
  participant: { lookup: "lineup", field: "participantId" },
  activity: { lookup: "activity-entries", field: "activityId" },
  place: { lookup: "place-entries", field: "placeId" },
  partner: { lookup: "partner-entries", field: "partnerId" },
};

/**
 * Which items of `target` the current edition holds: each one's id with its place in the
 * edition's order. Null for a target an edition holds no entries of, and outside an edition.
 */
export function useInEdition(
  target: LookupTarget | undefined,
  wanted = true,
): {
  order: ReadonlyMap<string, number> | null;
  isLoading: boolean;
} {
  const spec = target ? ENTRIES[target] : undefined;
  const ctx = useOptionalEventCtx();
  const entries = useLookup(spec && ctx?.edition ? spec.lookup : undefined, wanted);
  const order = useMemo(
    () =>
      spec && ctx?.edition
        ? new Map(entries.items.map((e, i) => [String(e[spec.field]), i]))
        : null,
    [spec, ctx?.edition, entries.items],
  );
  return { order, isLoading: entries.isLoading };
}

/**
 * `items` with those the edition holds first, in the edition's order, then the event's others as
 * they came. As they are when the edition holds no entries of them.
 */
export function editionFirst<T extends { id: string }>(
  items: readonly T[],
  order: ReadonlyMap<string, number> | null,
): T[] {
  if (!order) return [...items];
  const inside = items
    .filter((i) => order.has(i.id))
    .sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return [...inside, ...items.filter((i) => !order.has(i.id))];
}

const NONE: Resource[] = [];
const NO_IDS: string[] = [];
const NO_LOCALES: string[] = [];

/**
 * The derived title of a session (`presentSession`): its label, else its first activity's title,
 * else its headliners' names, each read in `locales`. What it names comes from the event's
 * activities and participants by id; one that is not loaded (yet) names nothing.
 */
export function sessionTitle(
  session: Record<string, unknown>,
  activities: ReadonlyMap<string, Resource> | undefined,
  participants: ReadonlyMap<string, Resource> | undefined,
  locales: readonly string[],
): string {
  const acts = ((session.activityIds as string[] | undefined) ?? []).flatMap((id) => {
    const a = activities?.get(id);
    return a ? [{ title: pickText(a.title, locales) ?? "" }] : [];
  });
  const people = (
    (session.participants as { participantId: string; billing: SessionBilling }[] | undefined) ?? []
  ).flatMap((sp) => {
    const p = participants?.get(sp.participantId);
    return p ? [{ name: pickText(p.name, locales) ?? "", billing: sp.billing }] : [];
  });
  return presentSession(
    { label: pickText(session.label, locales), activities: acts, participants: people },
    locales[0] ?? "en",
  ).title;
}

/**
 * What a session's row says beside its derived title `title`, whatever the title is derived from:
 * its label when it is not the title, its activities that are not the title, and the participants
 * it is "with" (all of them, but the headliners when the title is their names). In `locales`.
 */
export function sessionAside(
  session: Record<string, unknown>,
  title: string,
  activities: ReadonlyMap<string, Resource> | undefined,
  participants: ReadonlyMap<string, Resource> | undefined,
  locales: readonly string[],
  list: (names: string[]) => string,
): { label: string | undefined; activities: string[]; withNames: string[] } {
  const label = pickText(session.label, locales);
  const acts = ((session.activityIds as string[] | undefined) ?? [])
    .map((id) => pickText(activities?.get(id)?.title, locales) ?? "")
    .filter((x) => x && x !== title);
  const parts = (
    (session.participants as { participantId: string; billing: SessionBilling }[] | undefined) ?? []
  ).map((p) => ({ ...p, name: pickText(participants?.get(p.participantId)?.name, locales) ?? "" }));
  const lead = sessionHeadliners(parts);
  const namedAfterLead = lead.length > 0 && list(lead.map((p) => p.name)) === title;
  const withNames = parts
    .filter((p) => p.name && !(namedAfterLead && lead.includes(p)))
    .map((p) => p.name);
  return { label: label && label !== title ? label : undefined, activities: acts, withNames };
}

/**
 * Sessions carry their derived title (`_title`, `sessionTitle`): a session has no title of its
 * own, and `itemLabel` names it as the Sessions list does. A custom collection's items carry their
 * title as their schema presents it (`_schema`).
 */
function useNamed(
  target: LookupTarget | undefined,
  items: Resource[] | undefined,
  schema?: unknown,
  wanted = true,
): { items: Resource[]; isNaming: boolean } {
  const ctx = useOptionalEventCtx();
  const sessions = target === "session";
  const { names: people, isLoading: peopleLoading } = useNamesOf(
    sessions ? "participant" : undefined,
    wanted,
  );
  const { names: activities, isLoading: activitiesLoading } = useNamesOf(
    sessions ? "activity" : undefined,
    wanted,
  );
  const named = useMemo(() => {
    if (target?.startsWith("collection:") && items && schema) {
      return items.map((i) => ({ ...i, _schema: schema }));
    }
    if (!sessions || !items) return items ?? NONE;
    const locales = ctx?.locales ?? [];
    return items.map((s) => ({
      ...s,
      _title: sessionTitle(s, activities, people, locales),
    }));
  }, [target, sessions, items, people, activities, schema, ctx?.locales]);
  return { items: named, isNaming: peopleLoading || activitiesLoading };
}

/**
 * Names sessions by their derived title (`sessionTitle`), with the event's activities and
 * participants loaded once. `enabled: false` loads nothing and names every session by its label.
 */
export function useSessionTitle(enabled = true): (session: Record<string, unknown>) => string {
  const ctx = useOptionalEventCtx();
  const { names: people } = useNamesOf(enabled ? "participant" : undefined);
  const { names: activities } = useNamesOf(enabled ? "activity" : undefined);
  const locales = ctx?.locales;
  return useMemo(
    () => (s: Record<string, unknown>) => sessionTitle(s, activities, people, locales ?? []),
    [activities, people, locales],
  );
}

/** The items of a target by id, without naming them further (what a session's title reads). */
function useNamesOf(
  target: LookupTarget | undefined,
  wanted = true,
): { names: ReadonlyMap<string, Resource> | undefined; isLoading: boolean } {
  const { src, key, enabled } = useLookupSource(target);
  const q = useQuery({
    queryKey: key,
    queryFn: () => listAll(src!.list, src!.params),
    enabled: enabled && wanted,
    staleTime: 30_000,
  });
  const names = useMemo(
    () => (q.data ? new Map(q.data.map((r) => [r.id, r])) : undefined),
    [q.data],
  );
  return { names, isLoading: q.isLoading };
}

/** How many items a picker's server search shows. */
const SEARCH_LIMIT = 50;

/**
 * The items of a target that match `query` on the server (`q`): every locale, accents
 * and case ignored, beyond what the lookup loaded. Null while `query` is blank. A newer query
 * aborts the request of the previous one.
 */
export function useLookupSearch(target: LookupTarget | undefined, query: string) {
  const { src, searchKey, enabled, schema } = useLookupSource(target);
  const q = query.trim();
  const r = useQuery({
    queryKey: searchKey(q),
    queryFn: ({ signal }) => src!.list({ ...src!.params, q, limit: SEARCH_LIMIT }, { signal }),
    enabled: enabled && q.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  // Its sessions are named once there is a search to show.
  const { items: found } = useNamed(target, r.data?.items, schema, q.length > 0);
  if (!q) return { items: null, isFetching: false };
  return { items: r.data ? found : null, isFetching: r.isFetching };
}

/**
 * The name of one item of `target`, read by its id: for a picker that shows what is chosen before
 * its options are loaded. A session is named by what is on, so what its title reads is read by id
 * too. Undefined while it loads; the id itself when there is no such item.
 */
export function useItemLabel(
  target: LookupTarget | undefined,
  id: string | null,
): string | undefined {
  const qc = useQueryClient();
  const { org } = useOrg();
  const locales = useOptionalEventCtx()?.locales ?? NO_LOCALES;
  const { schema, resolving } = useLookupSource(id ? target : undefined);
  const one = (of: string, itemId: string | null) => {
    const source = targetSource(of);
    const inLookup = () =>
      qc
        .getQueryCache()
        .findAll({ queryKey: contentKeys.lookupsOf(org.id, of) })
        .filter((q) => !q.state.isInvalidated && Array.isArray(q.state.data))
        .map((q) => ({
          row: (q.state.data as Resource[]).find((r) => r.id === itemId),
          at: q.state.dataUpdatedAt,
        }))
        .find((x) => x.row);
    return {
      ...itemQuery(org.id, source?.resource ?? of, resourceApi(source?.group ?? "events"), itemId),
      enabled: Boolean(source && itemId),
      staleTime: 30_000,
      // A lookup another screen loaded names it, as long as that is fresh.
      initialData: () => inLookup()?.row,
      initialDataUpdatedAt: () => inLookup()?.at,
    };
  };
  const q = useQuery(one(target ?? "none", id));
  const session = target === "session" ? q.data : undefined;
  // What the title is made of, in its order: the label, else an activity, else the participants.
  const labelled = Boolean(session && pickText(session.label, locales));
  const activityIds = (!labelled && (session?.activityIds as string[] | undefined)) || NO_IDS;
  const activities = useQueries({ queries: activityIds.map((a) => one("activity", a)) });
  const untitled = !labelled && !activities.some((a) => a.isPending || a.data);
  const people = useQueries({
    queries: (untitled && session ? sessionHeadliners(participantsOf(session)) : []).map((p) =>
      one("participant", p.participantId),
    ),
  });
  if (!id || !target) return undefined;
  if (q.isLoading || resolving || [...activities, ...people].some((x) => x.isLoading))
    return undefined;
  if (!q.data) return id;
  if (target !== "session") return itemLabel(target, { ...q.data, _schema: schema }, locales, id);
  const rows = (of: { data?: Resource | undefined }[]) =>
    new Map(of.flatMap((x) => (x.data ? [[x.data.id, x.data] as const] : [])));
  return sessionTitle(q.data, rows(activities), rows(people), locales) || id;
}

const participantsOf = (session: Record<string, unknown>) =>
  (session.participants as { participantId: string; billing: SessionBilling }[] | undefined) ?? [];

/** A short display name of an item of `target`, in the content locales. */
export function itemLabel(
  target: string,
  item: Resource | undefined,
  locales: readonly string[],
  fallback = "",
): string {
  if (!item) return fallback;
  const text = (f: string) => pickText(item[f], locales);
  switch (target) {
    case "participant":
    case "activityType":
    case "place":
    case "partner":
    case "category":
    case "season":
    case "tag":
    case "edition":
    case "collection":
    case "form":
    case "promo":
    case "ticketType":
    case "priceList":
    case "paymentAccount":
      return text("name") ?? item.id;
    // A pool without a name is named by its size, which staff set.
    case "allocation":
      return text("name") ?? (typeof item.size === "number" ? String(item.size) : "∞"); // i18n-ignore: a number or the sign of no limit
    case "activity":
      return text("title") ?? item.id;
    case "session":
      return (typeof item._title === "string" && item._title) || item.id;
    case "media":
      return text("alt") ?? text("credit") ?? (fileDescription(item) || item.id);
    default:
      // A custom collection item, named as its schema presents it.
      return customItemTitle(item._schema, item, locales) || item.id;
  }
}

/**
 * A custom collection item's title as every renderer shows it (`presentCollectionItem`),
 * its translatable values picked in `locales`. Without its collection's schema, its `name`, else
 * its `title`.
 */
export function customItemTitle(
  schema: unknown,
  item: Resource,
  locales: readonly string[],
): string {
  const data = (item.data ?? {}) as Record<string, unknown>;
  const pick = (v: Record<string, unknown>) => pickValue(v, locales);
  const flat = schema
    ? flattenCollectionItem(schema, data, pick)
    : Object.fromEntries(
        Object.entries(data).map(([k, v]) => [
          k,
          v && typeof v === "object" && !Array.isArray(v) ? (pickText(v, locales) ?? v) : v,
        ]),
      );
  return presentCollectionItem(schema, { data: flat }).title;
}
