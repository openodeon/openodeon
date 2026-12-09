/**
 * The audit log: every write through the admin, the API, MCP, jobs
 * and the `odeon` CLI, newest first, with filters, the actor's and the entity's current names, and
 * each entry's change summary rendered as field changes. Needs `audit:read`.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { AuditLogEntry } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@openodeon/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { History, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { fullOrganizationQuery } from "../auth/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { auditLogQuery } from "./queries.ts";
import { useOptionalEventCtx } from "../content/context.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { FilterBar, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { Summary } from "./values.tsx";

export { Summary };

export const A = {
  title: msg("admin.audit.title", "Audit log"),
  tab: msg("admin.audit.tab", "Audit log"),
  details: msg("admin.audit.details_tab", "Details"),
  none: msg("admin.audit.none", "No entry matches."),
  noneEntity: msg("admin.audit.none_entity", "No recorded change of this item yet."),
  loadMore: msg("admin.list.load_more", "Load more"),
  retry: msg("admin.page.retry", "Try again"),
  system: msg("admin.audit.system", "System"),
  removedUser: msg("admin.audit.removed_user", "A former user"),
  via: msg("admin.audit.via", "via {client}"),
  deletedEntity: msg("admin.audit.deleted_entity", "deleted"),
  goneEntity: msg("admin.audit.gone_entity", "no longer exists"),
  filters: msg("admin.audit.filters", "Filters"),
  entityType: msg("admin.audit.filter.entity_type", "Kind of item"),
  entityId: msg("admin.audit.filter.entity_id", "Item id"),
  actor: msg("admin.audit.filter.actor", "Person"),
  source: msg("admin.audit.filter.source", "Source"),
  action: msg("admin.audit.filter.action", "Action"),
  actionPlaceholder: msg("admin.audit.filter.action_placeholder", "Action, as session.update"),
  fromDate: msg("admin.audit.filter.from", "From"),
  toDate: msg("admin.audit.filter.to", "Until"),
  anyKind: msg("admin.audit.filter.any_kind", "Any kind"),
  anyPerson: msg("admin.audit.filter.any_person", "Any person"),
  anySource: msg("admin.audit.filter.any_source", "Any source"),
  clear: msg("admin.list.clear_filters", "Clear"),
  forbidden: msg("admin.audit.forbidden", "Only owners and admins see the audit log."),
};

const SOURCES = {
  admin: msg("admin.audit.source.admin", "Admin"),
  api: msg("admin.audit.source.api", "API"),
  mcp: msg("admin.audit.source.mcp", "MCP"),
  job: msg("admin.audit.source.job", "Job"),
  operator: msg("admin.audit.source.operator", "Operator"),
} as const;
type Source = keyof typeof SOURCES;

const SOURCE_TONE = {
  admin: "neutral",
  api: "info",
  mcp: "primary",
  job: "warning",
  operator: "success",
} as const;

/** Entity types of the log (snake case, as `translation_state` and the audit log name them). */
export const ENTITY_TYPES: Record<string, MessageDescriptor> = {
  session: msg("admin.resource.sessions.one", "Session"),
  participant: msg("admin.resource.participants.one", "Participant"),
  lineup_entry: msg("admin.resource.lineup.one", "Lineup entry"),
  activity: msg("admin.resource.activities.one", "Activity"),
  activity_entry: msg("admin.resource.activity_entries.one", "Activity of the edition"),
  activity_type: msg("admin.audit.type.activity_type", "Activity type"),
  place: msg("admin.resource.places.one", "Place"),
  place_entry: msg("admin.resource.place_entries.one", "Place of the edition"),
  category: msg("admin.resource.categories.one", "Category"),
  season: msg("admin.resource.seasons.one", "Season"),
  tag: msg("admin.resource.tags.one", "Tag"),
  partner: msg("admin.resource.partners.one", "Partner"),
  partner_entry: msg("admin.resource.partner_entries.one", "Partner of the edition"),
  promo: msg("admin.audit.type.promo", "Banner"),
  promo_entry: msg("admin.audit.type.promo_entry", "Banner in an edition"),
  article: msg("admin.resource.articles.one", "Article"),
  faq: msg("admin.resource.faqs.one", "Question"),
  page: msg("admin.resource.pages.one", "Page"),
  media: msg("admin.resource.media.one", "Media item"),
  collection: msg("admin.audit.type.collection", "Custom collection"),
  collection_item: msg("admin.audit.type.collection_item", "Collection item"),
  map: msg("admin.audit.type.map", "Map"),
  map_feature: msg("admin.audit.type.map_feature", "Shape on a map"),
  form: msg("admin.audit.type.form", "Form"),
  form_settings: msg("admin.audit.type.form_settings", "Form settings"),
  form_submission: msg("admin.audit.type.form_submission", "Form submission"),
  site: msg("admin.audit.type.site", "Website"),
  site_domain: msg("admin.audit.type.site_domain", "Website domain"),
  event: msg("admin.audit.type.event", "Event"),
  edition: msg("admin.audit.type.edition", "Edition"),
  import: msg("admin.audit.type.import", "Import"),
  glossary_term: msg("admin.audit.type.glossary_term", "Glossary term"),
  file: msg("admin.audit.type.file", "File"),
  user: msg("admin.audit.type.user", "User"),
  member: msg("admin.audit.type.member", "Member"),
  invitation: msg("admin.audit.type.invitation", "Invitation"),
  organization: msg("admin.audit.type.organization", "Organization"),
};

/** What an action did, by its operation (`session.update` -> `update`). */
const OPERATIONS: Record<string, MessageDescriptor> = {
  create: msg("admin.audit.op.create", "created"),
  update: msg("admin.audit.op.update", "changed"),
  delete: msg("admin.audit.op.delete", "deleted"),
  restore: msg("admin.audit.op.restore", "restored"),
  purge: msg("admin.audit.op.purge", "deleted forever"),
  set: msg("admin.audit.op.set", "set"),
  confirm: msg("admin.audit.op.confirm", "translation confirmed"),
  import: msg("admin.audit.op.import", "translations imported"),
  apply: msg("admin.audit.op.apply", "applying started"),
  applied: msg("admin.audit.op.applied", "applied"),
  preview: msg("admin.audit.op.preview", "previewed"),
  update_mapping: msg("admin.audit.op.update_mapping", "mapping changed"),
  upload: msg("admin.audit.op.upload", "uploaded"),
  sign_in: msg("admin.audit.op.sign_in", "signed in"),
  denied: msg("admin.audit.op.denied", "refused: missing permission"),
  call: msg("admin.audit.op.call", "MCP tool called"),
  leave: msg("admin.audit.op.leave", "left"),
  accept: msg("admin.audit.op.accept", "accepted"),
  reject: msg("admin.audit.op.reject", "declined"),
  cancel: msg("admin.audit.op.cancel", "cancelled"),
  publish_scheduled: msg("admin.audit.op.publish_scheduled", "scheduled items published"),
  publish: msg("admin.audit.op.publish", "published"),
  unpublish: msg("admin.audit.op.unpublish", "taken offline"),
  rollback: msg("admin.audit.op.rollback", "rolled back to an earlier version"),
  preview_link: msg("admin.audit.op.preview_link", "preview link made"),
  export: msg("admin.audit.op.export", "exported"),
  verify: msg("admin.audit.op.verify", "DNS checked"),
  primary: msg("admin.audit.op.primary", "made the primary domain"),
  backup: msg("admin.audit.op.backup", "backup made"),
  upgrade: msg("admin.audit.op.upgrade", "upgraded"),
  mcp_enable: msg("admin.audit.op.mcp_enable", "MCP and API clients turned on"),
  mcp_disable: msg("admin.audit.op.mcp_disable", "MCP and API clients turned off"),
  site_domain_verify: msg("admin.audit.op.site_domain_verify", "website domain marked as verified"),
  limits_set: msg("admin.audit.op.limits_set", "limits changed"),
};

/** The admin page of an entity type, under an edition: `c/<key>` or a screen of its own. */
const RESOURCE_PATHS: Record<string, string> = {
  session: "c/sessions",
  participant: "c/participants",
  lineup_entry: "c/lineup",
  activity: "c/activities",
  activity_entry: "c/activity-entries",
  place: "c/places",
  place_entry: "c/place-entries",
  category: "c/categories",
  season: "c/seasons",
  tag: "c/tags",
  partner: "c/partners",
  partner_entry: "c/partner-entries",
  article: "c/articles",
  faq: "c/faqs",
  // Pages are screens of the website.
  page: "site/pages",
  media: "media",
  collection: "collections",
  import: "import",
  form: "forms",
  promo: "promos",
  map: "maps",
  push_notification: "app/notifications",
  // Ticketing: an order opens from the dispute mail's link, a code from the log.
  order: "tickets/orders",
  code: "tickets/codes",
};

/** The SDK group of an entity type that has an edit page. */
export const ENTITY_GROUPS: Record<string, string> = {
  session: "sessions",
  participant: "participants",
  lineup_entry: "lineupEntries",
  activity: "activities",
  activity_entry: "activityEntries",
  activity_type: "activityTypes",
  place: "places",
  place_entry: "placeEntries",
  category: "categories",
  season: "seasons",
  tag: "tags",
  partner: "partners",
  partner_entry: "partnerEntries",
  promo: "promos",
  promo_entry: "promoEntries",
  article: "articles",
  faq: "faqs",
  page: "pages",
  media: "media",
  collection: "collections",
  collection_item: "collectionItems",
  event: "events",
  edition: "editions",
  import: "imports",
  form: "forms",
  form_settings: "formSettings",
  form_submission: "formSubmissions",
  map: "maps",
  map_feature: "mapFeatures",
  push_notification: "pushNotifications",
  order: "orders",
  code: "codes",
};

/** Types `/go/<type>/<id>` finds a page for without a table entry above (go.tsx). */
const GO_TYPES = new Set([
  "event",
  "edition",
  "collection_item",
  "glossary_term",
  "map_feature",
  "form_settings",
  "form_submission",
  "promo_entry",
  "activity_type",
]);

/** Who belongs to the organization: all shown on its members page. */
const MEMBER_TYPES = new Set(["member", "invitation", "user"]);

/**
 * Where an entry's entity opens from the organization's log, or null for a type without a page in
 * the admin (a file, the organization): its name is then plain text.
 */
export function auditLink(orgSlug: string, entry: AuditLogEntry): string | null {
  const e = entry.entity;
  if (!e?.id) return null;
  if (MEMBER_TYPES.has(e.type)) return `/o/${orgSlug}/members`;
  // The app and the website are one per event, and their entries name it.
  if (e.type === "app" || e.type === "site") {
    const eventId = entry.summary.eventId;
    return typeof eventId === "string" ? `/o/${orgSlug}/go/${e.type}/${eventId}` : null;
  }
  return Object.hasOwn(RESOURCE_PATHS, e.type) || GO_TYPES.has(e.type)
    ? `/o/${orgSlug}/go/${e.type}/${e.id}`
    : null;
}

/** The path of an entity's page under an edition, when it can be built without reading it. */
export function entityPath(editionBase: string, type: string, id: string): string | null {
  const p = RESOURCE_PATHS[type];
  if (p) return `${editionBase}/${p}/${id}`;
  const event = editionBase.replace(/\/ed\/[^/]+$/, "");
  if (type === "edition") return `${event}/ed/${id}/settings`;
  // The types of activity are set in the event's settings.
  if (type === "activity_type") return `${event}/settings/activities/${id}`;
  return null;
}

export interface AuditLogFilters {
  entityType?: string;
  entityId?: string;
  actor?: string;
  source?: Source;
  action?: string;
  from?: string;
  to?: string;
}

/** The entries matching `filters`, page by page. */
function useAuditLog(filters: AuditLogFilters) {
  const { org } = useOrg();
  const { locale } = useI18n();
  const ctx = useOptionalEventCtx();
  const params = Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== undefined && v !== ""),
  ) as Record<string, unknown>;
  // Entity labels in the content's language when an event is open.
  return useInfiniteQuery(auditLogQuery(org.id, params, ctx?.defaultLocale ?? locale));
}

function Actor({ entry }: { entry: AuditLogEntry }) {
  const t = useT();
  if (entry.actor)
    return (
      <bdi className="min-w-0 font-medium wrap-anywhere">
        {entry.actor.name || entry.actor.email}
      </bdi>
    );
  if (entry.actorId) return <span className="font-medium">{t(A.removedUser)}</span>;
  return <span className="font-medium">{t(A.system)}</span>;
}

function EntityRef({
  entry,
  link,
}: {
  entry: AuditLogEntry;
  link?: (e: AuditLogEntry) => string | null;
}) {
  const t = useT();
  const e = entry.entity;
  if (!e) return null;
  const type = ENTITY_TYPES[e.type] ? t(ENTITY_TYPES[e.type]!) : e.type;
  const name = e.label ?? e.id?.slice(0, 8) ?? "";
  const href = e.exists && !e.deleted && link ? link(entry) : null;
  return (
    // A name of one long word wraps inside the entry instead of widening the page.
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-1">
      <span className="text-muted-foreground">{type}</span>
      {href ? (
        <Link
          to={href}
          className="min-w-0 font-medium text-foreground underline-offset-4 wrap-anywhere hover:underline"
        >
          <bdi>{name}</bdi>
        </Link>
      ) : (
        <bdi className="min-w-0 font-medium wrap-anywhere">{name}</bdi>
      )}
      {e.deleted ? (
        <Badge tone="neutral">{t(A.deletedEntity)}</Badge>
      ) : !e.exists && e.id ? (
        <Badge tone="neutral">{t(A.goneEntity)}</Badge>
      ) : null}
    </span>
  );
}

function actionText(t: ReturnType<typeof useT>, action: string): ReactNode {
  const op = action.slice(action.indexOf(".") + 1);
  const m = OPERATIONS[op];
  return m ? t(m) : <code className="font-mono text-xs">{action}</code>;
}

/** Entries of the log as a list, with "load more". */
export function AuditLogEntries({
  filters,
  link,
  emptyText,
}: {
  filters: AuditLogFilters;
  link?: (e: AuditLogEntry) => string | null;
  emptyText: string;
}) {
  const t = useT();
  const f = useFormat();
  const q = useAuditLog(filters);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isLoading)
    return (
      <div className="flex justify-center p-8">
        <Spinner />
      </div>
    );
  if (q.error)
    return (
      <Alert
        tone="danger"
        action={
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            {t(A.retry)}
          </Button>
        }
      >
        {errorMessage(t, q.error)}
      </Alert>
    );
  if (!items.length) return <EmptyState icon={<History />} title={emptyText} />;
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col divide-y rounded-lg border bg-surface" aria-label={t(A.title)}>
        {items.map((e) => (
          <li key={e.id} className="flex flex-col gap-1 p-3 text-sm" data-testid="audit-entry">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <Actor entry={e} />
              <span>{actionText(t, e.action)}</span>
              <EntityRef entry={e} link={link} />
              <span className="ms-auto flex flex-wrap items-center gap-2">
                <Badge tone={SOURCE_TONE[e.source]}>{t(SOURCES[e.source])}</Badge>
                {e.clientName ? (
                  <span className="text-xs text-muted-foreground">
                    {t(A.via, { client: e.clientName })}
                  </span>
                ) : null}
                <time
                  dateTime={e.createdAt}
                  title={f.dateTime(e.createdAt)}
                  className="whitespace-nowrap text-xs text-muted-foreground"
                >
                  {f.relative(e.createdAt)}
                </time>
              </span>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">{e.action}</span>
            <Summary entry={e} />
          </li>
        ))}
      </ol>
      {q.hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
        >
          {t(A.loadMore)}
        </Button>
      ) : null}
    </div>
  );
}

/** The organization's audit log, with filters. */
export function AuditLogPage({ initial }: { initial?: AuditLogFilters }) {
  const t = useT();
  const { org, can } = useOrg();
  useDocumentTitle(t(A.title));
  const [filters, setFilters] = useState<AuditLogFilters>(initial ?? {});
  const set = (k: keyof AuditLogFilters, v: string) =>
    setFilters((x) => ({ ...x, [k]: v || undefined }));
  // Day boundaries in the browser's zone, sent as instants.
  const day = (d: string | undefined) => (d ? new Date(`${d}T00:00:00`).toISOString() : undefined);
  const nextDay = (d: string | undefined) => {
    if (!d) return undefined;
    const x = new Date(`${d}T00:00:00`);
    x.setDate(x.getDate() + 1);
    return x.toISOString();
  };
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  if (!can("audit:read"))
    return (
      <>
        <PageHeader title={t(A.title)} />
        <Alert tone="info">{t(A.forbidden)}</Alert>
      </>
    );
  const query = { ...filters, from: day(range.from), to: nextDay(range.to) };
  const types = Object.keys(ENTITY_TYPES);
  const filtered = Object.values({ ...filters, ...range }).some(Boolean);
  return (
    <>
      <PageHeader title={t(A.title)} />
      <FilterBar role="group" aria-label={t(A.filters)} className="mb-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 max-w-xs flex-1">
            <span className="sr-only">{t(A.action)}</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={filters.action ?? ""}
              placeholder={t(A.actionPlaceholder)}
              className="ps-8 font-mono"
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              onChange={(e) => set("action", e.target.value.trim())}
            />
          </label>
          <Select
            aria-label={t(A.entityType)}
            value={filters.entityType ?? ""}
            onChange={(e) => set("entityType", e.target.value)}
            className="w-auto max-w-44 truncate"
          >
            <option value="">{t(A.anyKind)}</option>
            {types.map((k) => (
              <option key={k} value={k}>
                {t(ENTITY_TYPES[k]!)}
              </option>
            ))}
          </Select>
          <ActorSelect value={filters.actor ?? ""} onChange={(v) => set("actor", v)} />
          <Select
            aria-label={t(A.source)}
            value={filters.source ?? ""}
            onChange={(e) => set("source", e.target.value)}
            className="w-auto"
          >
            <option value="">{t(A.anySource)}</option>
            {(Object.keys(SOURCES) as Source[]).map((s) => (
              <option key={s} value={s}>
                {t(SOURCES[s])}
              </option>
            ))}
          </Select>
          {/* Each day says what it is in front of it, as the lists' date filters do. */}
          <label className="flex items-center gap-1.5 text-sm">
            <span className="text-muted-foreground">{t(A.fromDate)}</span>
            <Input
              type="date"
              value={range.from ?? ""}
              max={range.to}
              className="w-auto"
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value || undefined }))}
            />
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <span className="text-muted-foreground">{t(A.toDate)}</span>
            <Input
              type="date"
              value={range.to ?? ""}
              min={range.from}
              className="w-auto"
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value || undefined }))}
            />
          </label>
          <Input
            aria-label={t(A.entityId)}
            placeholder={t(A.entityId)}
            value={filters.entityId ?? ""}
            className="min-w-48 max-w-xs flex-1 font-mono"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            onChange={(e) => set("entityId", e.target.value.trim())}
          />
          {filtered ? (
            <Button
              variant="ghost"
              className="ms-auto"
              onClick={() => {
                setFilters({});
                setRange({});
              }}
            >
              {t(A.clear)}
            </Button>
          ) : null}
        </div>
      </FilterBar>
      <AuditLogEntries filters={query} emptyText={t(A.none)} link={(e) => auditLink(org.slug, e)} />
    </>
  );
}

/** The organization's members, to filter by who acted. */
function ActorSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  const { org } = useOrg();
  const q = useMembers(org.id);
  return (
    <Select
      aria-label={t(A.actor)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-auto max-w-44 truncate"
    >
      <option value="">{t(A.anyPerson)}</option>
      {(q.data ?? []).map((m) => (
        <option key={m.userId} value={m.userId}>
          {m.user.name || m.user.email}
        </option>
      ))}
    </Select>
  );
}

function useMembers(orgId: string) {
  return useQuery({
    ...fullOrganizationQuery(orgId),
    select: (o) => o.members,
    staleTime: 60_000,
  });
}

/**
 * An item's page with an "Audit log" tab next to its details, for roles that read the log; the
 * details alone otherwise. The open tab is in the address (`?tab=audit`; the details have none),
 * so a reload or a link opens the same one.
 */
export function WithAuditLog({
  entityId,
  children,
}: {
  entityId: string | null;
  children: ReactNode;
}) {
  const t = useT();
  const { can } = useOrg();
  const search = useSearch({ strict: false }) as { tab?: unknown };
  const navigate = useNavigate();
  if (!entityId || !can("audit:read")) return <>{children}</>;
  return (
    <Tabs
      value={search.tab === "audit" ? "audit" : "details"}
      onValueChange={(tab) =>
        void navigate({
          to: ".",
          search: (prev: Record<string, unknown>) => ({
            ...prev,
            tab: tab === "audit" ? "audit" : undefined,
          }),
          replace: true,
          resetScroll: false,
        } as never)
      }
    >
      <TabsList>
        <TabsTrigger value="details">{t(A.details)}</TabsTrigger>
        <TabsTrigger value="audit">{t(A.tab)}</TabsTrigger>
      </TabsList>
      <TabsContent value="details">{children}</TabsContent>
      <TabsContent value="audit">
        <EntityAuditLog entityId={entityId} />
      </TabsContent>
    </Tabs>
  );
}

/** The "Audit log" tab of an item's page: its entries only. Owners and admins only. */
export function EntityAuditLog({ entityId }: { entityId: string }) {
  const t = useT();
  return <AuditLogEntries filters={{ entityId }} emptyText={t(A.noneEntity)} />;
}
