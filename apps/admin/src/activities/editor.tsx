/**
 * An activity's page: the activity (title, picture, type, length, minimum age, description, tags,
 * links, address), its details (the fields of its type, from the type's JSON Schema, as a custom
 * collection item's form), its participants with a role of its type, then what the edition holds
 * of it: whether it is published here, and its sessions, with a form that adds one.
 */
import { addDays } from "@openodeon/schema";
import { Alert, Badge, Button, Card, Field, Input, Select } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Plus } from "lucide-react";
import { siteKeys } from "../site/queries.ts";
import { contentKeys, itemQuery } from "../content/queries.ts";
import { useWrite } from "../api/write.ts";
import { api } from "../api/client.ts";
import { useSiteOrigin } from "../site/publish/origin.ts";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { publishPermission, writePermission } from "../auth/permissions.ts";
import { useOrg } from "../auth/session.tsx";
import { WithAuditLog } from "../audit/audit.tsx";
import {
  editionDays,
  invalidateLookups,
  isVenue,
  itemLabel,
  pickText,
  useEventCtx,
  useLookup,
  type EventContextValue,
} from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import { entriesOf, useMayDelete } from "../content/published-entries.ts";
import { resourceApi, resourceByKey, type Resource } from "../content/resources.ts";
import { StatusActions, StatusBadge } from "../content/status.tsx";
import { describeJsonSchema as describeAll } from "../forms/describe.ts";
import { FieldRow, type CustomRow, type Values } from "../forms/schema-form.tsx";
import { fromZonedInput } from "../forms/time.ts";
import { validateItemData, type FormErrors } from "../forms/validate.ts";
import { EditLocale } from "../forms/widget.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { formFields, useBasePath } from "../routes/content.tsx";
import { activityIdsOf, byStart, endFrom } from "./model.ts";
import { ParticipantRows } from "./participants.tsx";
import { AC } from "./strings.ts";

type Json = Record<string, unknown>;

/** The type's JSON Schema, or none. */
const schemaOf = (type: Resource | undefined): Json | undefined =>
  type?.jsonSchema && typeof type.jsonSchema === "object" ? (type.jsonSchema as Json) : undefined;

/**
 * `data` as the type takes it: only the properties of its schema, none without a type. What the
 * person typed for a type they left stays in the form until saving.
 */
function dataFor(data: unknown, schema: Json | undefined): Json | undefined {
  if (!schema || !data || typeof data !== "object") return undefined;
  const props = (schema.properties ?? {}) as Json;
  const kept = Object.fromEntries(Object.entries(data as Json).filter(([k]) => k in props));
  return Object.keys(kept).length ? kept : undefined;
}

/** The fields of a type's details, prefixed in errors as `data.<name>`. */
function detailsRow(
  typeOf: (values: Values) => Resource | undefined,
  locales: string[],
): CustomRow {
  return {
    covers: ["data"],
    validate: (values): FormErrors => {
      const schema = schemaOf(typeOf(values));
      if (!schema) return {};
      const errors = validateItemData(
        schema,
        describeAll(schema),
        dataFor(values.data, schema) ?? {},
      );
      return Object.fromEntries(Object.entries(errors).map(([k, e]) => [`data.${k}`, e]));
    },
    render: (args) => <Details {...args} type={typeOf(args.values)} locales={locales} />,
  };
}

function Section({
  heading,
  help,
  children,
}: {
  heading: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-5 border-t pt-5">
      <legend className="float-start mb-1 flex w-full flex-col gap-1">
        <span className="text-sm font-semibold">{heading}</span>
        {help ? <span className="text-sm text-muted-foreground">{help}</span> : null}
      </legend>
      {children}
    </fieldset>
  );
}

function Details({
  values,
  set,
  errors,
  disabled,
  type,
  locales,
}: Parameters<CustomRow["render"]>[0] & { type: Resource | undefined; locales: string[] }) {
  const t = useT();
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const schema = schemaOf(type);
  const fields = useMemo(() => (schema ? describeAll(schema) : []), [schema]);
  const data = (values.data ?? {}) as Json;
  return (
    <Section heading={t(AC.details)} help={type ? t(AC.detailsHelp) : t(AC.detailsNoType)}>
      {type && !fields.length ? (
        <p className="text-sm text-muted-foreground">{t(AC.detailsNone)}</p>
      ) : null}
      {fields.map((f) => (
        <FieldRow
          key={f.name}
          field={f}
          value={data[f.name]}
          onChange={(v) => {
            const next = { ...data };
            if (v === undefined) delete next[f.name];
            else next[f.name] = v;
            set("data", Object.keys(next).length ? next : undefined);
          }}
          error={errors[`data.${f.name}`]}
          locales={locales}
          locale={locale}
          disabled={disabled}
        />
      ))}
    </Section>
  );
}

/** The activity's participants, each with a role of its type. */
function participantsRow(typeOf: (values: Values) => Resource | undefined): CustomRow {
  return {
    covers: ["participants"],
    render: (args) => <Participants {...args} type={typeOf(args.values)} />,
  };
}

function Participants({
  values,
  set,
  errors,
  disabled,
  type,
}: Parameters<CustomRow["render"]>[0] & { type: Resource | undefined }) {
  const t = useT();
  const ctx = useEventCtx();
  const roles = ((type?.roles as { key: string; label: unknown }[] | undefined) ?? []).map((r) => ({
    value: r.key,
    label: pickText(r.label, ctx.locales) ?? r.key,
  }));
  const list =
    (values.participants as { participantId: string; role?: string }[] | undefined) ?? [];
  const error = errors.participants;
  return (
    <Section heading={t(AC.participants)} help={t(AC.participantsHelp)}>
      <ParticipantRows
        rows={list.map((p) => ({ participantId: p.participantId, choice: p.role ?? "" }))}
        onChange={(rows) =>
          set(
            "participants",
            rows.length
              ? rows.map((r) => ({
                  participantId: r.participantId,
                  ...(r.choice ? { role: r.choice } : {}),
                }))
              : undefined,
          )
        }
        choices={type ? [{ value: "", label: t(AC.noRole) }, ...roles] : []}
        choiceLabel={(name) => t(AC.roleOf, { name })}
        addLabel={t(AC.addParticipant)}
        disabled={disabled}
        newChoice=""
        allowTwice={roles.length > 0}
      />
      {!type && list.length ? (
        <p className="text-xs text-muted-foreground">{t(AC.rolesNeedType)}</p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {t(error.message, error.values)}
        </p>
      ) : null}
    </Section>
  );
}

export function ActivityEditPage({ id }: { id: string | null }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const r = resourceByKey("activities")!;
  const ops = resourceApi("activities");
  const fields = useMemo(() => formFields(r, isVenue(ctx.event)), [r, ctx.event]);
  const types = useLookup("activityType");
  const q = useQuery(itemQuery(org.id, r.key, ops, id));
  const mayDelete = useMayDelete(entriesOf(r.key));
  const name = q.data ? (pickText(q.data.title, ctx.locales) ?? "") : "";
  const heading = id ? name || t(r.one) : t(r.newOne ?? r.one);
  const back = [{ to: `${base}/activities`, label: t(r.many) }];
  useDocumentTitle(heading);
  const typeOf = useMemo(
    () => (values: Values) =>
      typeof values.activityTypeId === "string" ? types.byId.get(values.activityTypeId) : undefined,
    [types.byId],
  );
  const custom = useMemo(
    () => ({
      data: detailsRow(typeOf, ctx.locales),
      participants: participantsRow(typeOf),
    }),
    [typeOf, ctx.locales],
  );
  if (id && (q.isLoading || types.isLoading)) return <Loading shape="form" />;
  if (id && q.error)
    return (
      <>
        <PageHeader back={back} title={t(r.one)} />
        <LoadError error={q.error} retry={() => q.refetch()} />
      </>
    );
  const item = id ? q.data : undefined;
  const refresh = async (saved?: Resource | null) => {
    if (saved) qc.setQueryData(contentKeys.item(org.id, r.key, saved.id), saved);
    else await qc.invalidateQueries({ queryKey: contentKeys.item(org.id, r.key, id) });
    await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, r.key) });
    await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, "activity-entries") });
    await invalidateLookups(qc, org.id);
  };
  // What is sent: `data` as the chosen type takes it, and no role without a type.
  const toBody = (v: Values): Values => {
    const type = typeOf(v);
    const data = dataFor(v.data, schemaOf(type));
    const participants = Array.isArray(v.participants)
      ? (v.participants as { participantId: string; role?: string }[]).map((p) =>
          type ? p : { participantId: p.participantId },
        )
      : undefined;
    return { ...v, data, participants };
  };
  return (
    <>
      <PageHeader
        back={back}
        title={heading}
        actions={item ? <ViewOnSite activity={item} /> : null}
      />
      <WithAuditLog entityId={id}>
        <div className="flex flex-col gap-6">
          <EntityEditor
            entityName={r.entity.name}
            schemaVersion={(r.entity as unknown as { schemaVersion: number }).schemaVersion}
            schema={r.entity.schema}
            fields={fields}
            resource={item}
            locales={ctx.locales}
            defaultLocale={ctx.defaultLocale}
            canWrite={can(writePermission(r.key))}
            canTranslate={can("translations:write")}
            custom={custom}
            toBody={toBody}
            create={async (values) => {
              const created = await ops.create(values, { event: ctx.event.id });
              // Made from an edition's screen: it is in that edition, as a draft.
              if (ctx.edition) {
                await resourceApi("activityEntries").create({
                  editionId: ctx.edition.id,
                  activityId: created.id,
                });
              }
              return created;
            }}
            update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
            reload={(itemId) => ops.get(itemId)}
            onSaved={async (saved, created) => {
              await refresh(saved);
              if (created)
                await navigate({ to: `${base}/c/activities/${saved.id}`, replace: true });
            }}
            actions={
              item ? (
                <StatusActions
                  item={item}
                  name={name || t(r.one)}
                  ops={ops}
                  hasStatus={false}
                  canPublish={false}
                  canDelete={can(writePermission(r.key)) && mayDelete(item.id)}
                  canRestore={can(writePermission(r.key))}
                  referenced
                  timeZone={ctx.timeZone}
                  onDone={async (next, action) => {
                    if (action === "delete") {
                      await refresh(null);
                      await navigate({ to: `${base}/activities` });
                    } else await refresh(next);
                  }}
                />
              ) : null
            }
          />
          {item && ctx.edition ? (
            <>
              <EditionPanel activity={item} name={name} />
              <SessionsPanel activity={item} />
            </>
          ) : !item ? (
            <Alert tone="info" className="w-full max-w-3xl">
              {t(AC.saveFirst)}
            </Alert>
          ) : null}
        </div>
      </WithAuditLog>
    </>
  );
}

/**
 * The activity's page on the live website: under the page the site names for activities
 * (`detailPages.activities`), at its address in the event's default language. Shown once the site
 * is published, has such a page, and its address is known.
 */
function ViewOnSite({ activity }: { activity: Resource }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const origin = useSiteOrigin();
  const page = useQuery({
    queryKey: siteKeys.activityPage(org.id, ctx.event.id),
    queryFn: async () => {
      const site = await api.site.get({ event: ctx.event.id }).catch(() => null);
      const id = site?.liveVersion ? site.detailPages?.activities : undefined;
      if (!id) return null;
      const p = (await api.pages.get(id)) as unknown as Resource;
      return pickText(p.slug, [ctx.defaultLocale]) ?? null;
    },
    enabled: origin !== null,
    staleTime: 60_000,
  });
  const slug = pickText(activity.slug, [ctx.defaultLocale]);
  if (!origin || !page.data || !slug) return null;
  return (
    <Button asChild variant="outline" size="sm">
      <a href={`${origin}/${page.data}/${slug}`} target="_blank" rel="noreferrer noopener">
        <ExternalLink aria-hidden="true" />
        <span>{t(AC.viewOnSite)}</span>
      </a>
    </Button>
  );
}

/** A panel under the form, the width of its fields. */
function Panel({
  title,
  help,
  aside,
  children,
}: {
  title: string;
  help?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {help ? <p className="text-sm text-muted-foreground">{help}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </Card>
  );
}

/** Whether the activity is in the edition, and its publication there. */
function EditionPanel({ activity, name }: { activity: Resource; name: string }) {
  const t = useT();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const entries = useLookup("activity-entries");
  const entry = entries.items.find((e) => e.activityId === activity.id);
  const ops = resourceApi("activityEntries");
  const stale = [contentKeys.list(org.id, "activity-entries"), contentKeys.lookups(org.id)];
  const refresh = () => Promise.all(stale.map((queryKey) => qc.invalidateQueries({ queryKey })));
  const add = useWrite({
    run: () => ops.create({ editionId: ctx.edition!.id, activityId: activity.id }),
    done: t(AC.added),
    invalidates: stale,
  });
  return (
    <Panel
      title={t(AC.edition)}
      help={t(AC.editionHelp)}
      aside={entry ? <StatusBadge item={entry} timeZone={ctx.timeZone} /> : null}
    >
      {entries.isLoading ? (
        <Loading shape="text" count={1} />
      ) : entry ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="activity-entry">
          <StatusActions
            item={entry}
            name={name}
            ops={ops}
            hasStatus
            canPublish={can(publishPermission("activity-entries"))}
            canDelete={false}
            canRestore={false}
            timeZone={ctx.timeZone}
            onDone={() => void refresh()}
          />
          <Button asChild variant="ghost">
            <Link to={`${base}/c/activity-entries/${entry.id}`}>{t(AC.editEntry)}</Link>
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-sm text-muted-foreground">{t(AC.notInEdition)}</p>
          {can("content:write") ? (
            <Button variant="outline" onClick={() => add.mutate()}>
              {t(AC.addToEdition)}
            </Button>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

/** The days a session can be added on: the edition's, or none to type for a venue. */
function editionDayList(ctx: EventContextValue): string[] {
  const days = ctx.edition ? editionDays(ctx.edition) : null;
  if (!days) return [];
  const out: string[] = [];
  for (let d = days[0]; d <= days[1] && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The instant a festival day's local time is: a time before the day starts is the next date's. */
function instantOf(day: string, time: string, ctx: EventContextValue): string | null {
  const starts = ctx.edition?.dayStartsAt ?? "00:00";
  const date = time < starts ? addDays(day, 1) : day;
  return fromZonedInput(`${date}T${time}`, ctx.edition?.timeZone ?? ctx.timeZone);
}

/** The activity's sessions in the edition, and the form that adds one. */
function SessionsPanel({ activity }: { activity: Resource }) {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const sessions = useLookup("session");
  const places = useLookup("place");
  const placeEntries = useLookup("place-entries");
  const activities = useLookup("activity");
  const mine = byStart(sessions.items.filter((s) => activityIdsOf(s).includes(activity.id)));
  const days = useMemo(() => editionDayList(ctx), [ctx]);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [placeId, setPlaceId] = useState("");
  const [dayError, setDayError] = useState(false);
  const length = typeof activity.durationMinutes === "number" ? activity.durationMinutes : null;
  const chosenDay = day || days[0] || "";
  const startsAt = chosenDay && time ? instantOf(chosenDay, time, ctx) : null;
  const endsAt = startsAt && length ? endFrom(startsAt, length) : null;
  const zone = ctx.edition?.timeZone ?? ctx.timeZone;
  // The edition's places first, in its order, then the event's others.
  const placeOptions = useMemo(() => {
    const order = new Map(placeEntries.items.map((e, i) => [String(e.placeId), i]));
    return [...places.items]
      .sort(
        (a, b) =>
          (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
      )
      .map((p) => ({ value: p.id, label: itemLabel("place", p, ctx.locales, p.id) }));
  }, [places.items, placeEntries.items, ctx.locales]);
  const create = useWrite({
    run: async () => {
      await resourceApi("sessions").create({
        editionId: ctx.edition!.id,
        status: "draft",
        activityIds: [activity.id],
        ...(startsAt ? { startsAt, ...(endsAt ? { endsAt } : {}) } : { day: chosenDay }),
        ...(placeId ? { placeId } : {}),
      });
      setTime("");
    },
    done: t(AC.sessionAdded),
    invalidates: [
      contentKeys.list(org.id, "sessions"),
      contentKeys.list(org.id, "activity-entries"),
      contentKeys.lookups(org.id),
    ],
  });
  const busy = create.isPending;
  const add = () => {
    if (!chosenDay) return setDayError(true);
    create.mutate();
  };
  const when = (s: Resource) => {
    if (typeof s.startsAt === "string") {
      const start = f.dateTime(s.startsAt, zone);
      return typeof s.endsAt === "string" ? `${start}–${f.time(s.endsAt, zone)}` : start;
    }
    return typeof s.day === "string" ? f.date(s.day) : t(AC.tba);
  };
  const canWrite = can("content:write");
  return (
    <Panel
      title={t(AC.sessions)}
      help={t(AC.sessionsHelp)}
      aside={<Badge tone="neutral">{t(AC.sessionsCount, { count: mine.length })}</Badge>}
    >
      {mine.length ? (
        <ul className="flex flex-col divide-y rounded-md border" data-testid="activity-sessions">
          {mine.map((s) => {
            const others = activityIdsOf(s)
              .filter((x) => x !== activity.id)
              .map((x) => itemLabel("activity", activities.byId.get(x), ctx.locales, ""))
              .filter(Boolean);
            const label = pickText(s.label, ctx.locales);
            const place =
              typeof s.placeId === "string"
                ? itemLabel("place", places.byId.get(s.placeId), ctx.locales, "")
                : "";
            return (
              <li key={s.id}>
                <Link
                  to={`${base}/c/sessions/${s.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm hover:bg-muted/50"
                >
                  <span className="min-w-44 font-medium tabular-nums">{when(s)}</span>
                  <span className="min-w-28 text-muted-foreground">{place || t(AC.noPlace)}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={label ? undefined : "text-muted-foreground"}>
                      {label || t(AC.noLabel)}
                    </span>
                    {others.length ? (
                      <span className="text-xs text-muted-foreground">
                        {t(AC.presentedWith, { names: f.list(others) })}
                      </span>
                    ) : null}
                  </span>
                  <StatusBadge item={s} timeZone={zone} variant="dot" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {canWrite ? (
        <form
          className="flex flex-col gap-3 rounded-md border border-dashed p-3"
          aria-label={t(AC.addSession)}
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <p className="text-sm font-medium">{t(AC.addSession)}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t(AC.day)} error={dayError ? t(AC.sessionNeedsDay) : undefined}>
              {days.length ? (
                <Select value={chosenDay} onChange={(e) => setDay(e.target.value)}>
                  {days.map((d) => (
                    <option key={d} value={d}>
                      {f.date(d, "full")}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type="date"
                  value={day}
                  onChange={(e) => {
                    setDay(e.target.value);
                    setDayError(false);
                  }}
                />
              )}
            </Field>
            <Field label={t(AC.starts)}>
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
            <Field label={t(AC.place)}>
              <Select value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
                <option value="">{t(AC.noPlace)}</option>
                {placeOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {endsAt ? t(AC.endsFrom, { time: f.time(endsAt, zone) }) : null}
            </p>
            <Button type="submit" variant="secondary" disabled={busy}>
              <Plus aria-hidden="true" />
              {t(AC.addSessionButton)}
            </Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}
