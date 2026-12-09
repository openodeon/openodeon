/**
 * The Activities tab of the event's settings: what the event calls its activities, and its types
 * of activity (name, plural, what their sessions are called, their fields, the roles of their
 * participants), in the order lists show them. A type's fields are built as a custom
 * collection's, without the card roles.
 */
import { msg } from "@openodeon/i18n";
import { ActivityType, Event, slug as slugSchema } from "@openodeon/schema";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  SortableList,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Plus, Shapes, X } from "lucide-react";
import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { contentKeys, itemQuery } from "../content/queries.ts";
import { api, errorCode } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { SchemaBuilder, schemaOf } from "../collections/builder.tsx";
import { invalidateLookups, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import { resourceApi, type Resource } from "../content/resources.ts";
import { StatusActions } from "../content/status.tsx";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { slugify } from "../forms/patch.ts";
import { FieldRow, type CustomRow } from "../forms/schema-form.tsx";
import { EditLocale, W, type WidgetProps } from "../forms/widget.ts";
import { ES, EventSettingsTabs, eventSettingsPaths } from "../event-settings/tabs.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";

const TY = {
  names: msg("admin.activity_types.names", "What this event calls them"),
  namesHelp: msg(
    "admin.activity_types.names_help",
    "Names the Activities section of the admin and what the website and the apps call them. Left empty, they are Activity and Activities.",
  ),
  types: msg("admin.activity_types.types", "Types"),
  typesHelp: msg(
    "admin.activity_types.types_help",
    "Each activity can have a type: its fields and the roles of its participants. Drag to change the order lists show them in.",
  ),
  add: msg("admin.activity_types.add", "Add a type"),
  new: msg("admin.activity_types.new", "New type of activity"),
  none: msg("admin.activity_types.none", "No type yet."),
  count: msg(
    "admin.activity_types.count",
    "{count, plural, =0 {No activity} one {# activity} other {# activities}}",
  ),
  edit: msg("admin.activity_types.edit", "Edit"),
  editOf: msg("admin.activity_types.edit_of", "Edit {name}"),
  orderSaved: msg("admin.list.reorder.saved", "Order saved."),
  fields: msg("admin.activity_types.fields", "Fields"),
  fieldsHelp: msg(
    "admin.activity_types.fields_help",
    "What an activity of this type holds besides its title, description, picture, length and minimum age. Built like the fields of a custom collection.",
  ),
  roles: msg("admin.activity_types.roles", "Roles of its participants"),
  rolesHelp: msg(
    "admin.activity_types.roles_help",
    "For guests who have a page of their own, such as Director or Speaker. The rest of a crew goes in a Credits field, as text.",
  ),
  addRole: msg("admin.activity_types.add_role", "Add a role"),
  roleKey: msg("admin.activity_types.role_key", "Key"),
  roleLabel: msg("admin.activity_types.role_label", "Name"),
  roleN: msg("admin.activity_types.role_n", "Role {n}"),
  roleKeyHelp: msg(
    "admin.activity_types.role_key_help",
    "The key names the role in activities: renaming it later starts its translations over.",
  ),
  inUse: msg(
    "admin.activity_types.in_use",
    "Activities have this type. Give them another type, or delete them, before deleting it.",
  ),
  back: msg("admin.activity_types.back", "Activities"),
};

/** The Activities tab: the event's words for them, and its types. */
export function ActivitySettingsScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  useDocumentTitle(t(ES.title));
  const fields = useMemo(
    () =>
      describeEntity(Event.schema).filter(
        (f) => f.name === "activityName" || f.name === "activityNamePlural",
      ),
    [],
  );
  return (
    <>
      <PageHeader title={t(ES.title)} />
      <EventSettingsTabs current="activities" />
      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-semibold">{t(TY.names)}</h2>
            <p className="text-sm text-muted-foreground">{t(TY.namesHelp)}</p>
          </div>
          <EntityEditor
            entityName="Event"
            schemaVersion={Event.schemaVersion}
            schema={Event.schema}
            fields={fields}
            resource={ctx.event as unknown as Resource}
            locales={ctx.locales}
            defaultLocale={ctx.defaultLocale}
            canWrite={can("settings:manage")}
            canTranslate={can("translations:write")}
            update={(id, patch, ifMatch) =>
              api.events.update(id, patch as never, { ifMatch }) as unknown as Promise<Resource>
            }
            reload={(id) => api.events.get(id) as unknown as Promise<Resource>}
            onSaved={async () => {
              await qc.invalidateQueries({ queryKey: contentKeys.events(org.id) });
            }}
          />
        </section>
        <TypesList />
      </div>
    </>
  );
}

function TypesList() {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = eventSettingsPaths(org.slug, ctx.event.slug);
  const types = useLookup("activityType");
  const activities = useLookup("activity");
  const [order, setOrder] = useState<Resource[] | null>(null);
  useEffect(() => setOrder(null), [types.items]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of activities.items)
      if (typeof a.activityTypeId === "string")
        m.set(a.activityTypeId, (m.get(a.activityTypeId) ?? 0) + 1);
    return m;
  }, [activities.items]);
  const name = (x: Resource) => pickText(x.name, ctx.locales) ?? x.id.slice(0, 8);
  const canWrite = can("content:write");
  const reorder = async (next: Resource[]) => {
    setOrder(next);
    try {
      await resourceApi("activityTypes").reorder!({
        items: next.map((x, i) => ({ id: x.id, position: i })),
      });
      toast({ title: t(TY.orderSaved), tone: "success" });
    } catch (err) {
      toast({ title: errorMessage(t, err), tone: "danger" });
    }
    await invalidateLookups(qc, org.id);
  };
  const rows = order ?? types.items;
  return (
    <section className="flex w-full max-w-3xl flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t(TY.types)}</h2>
          <p className="text-sm text-muted-foreground">{t(TY.typesHelp)}</p>
        </div>
        {canWrite ? (
          <Button asChild>
            <Link to={`${paths.activities}/new`}>
              <Plus aria-hidden="true" />
              {t(TY.add)}
            </Link>
          </Button>
        ) : null}
      </div>
      {types.isLoading ? (
        <Loading shape="list" />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Shapes />} title={t(TY.none)} />
      ) : (
        <SortableList
          items={rows}
          getId={(x) => x.id}
          itemLabel={name}
          disabled={!canWrite}
          onReorder={(next) => void reorder(next)}
          renderItem={({ item, handle, moveButtons }) => (
            <Card className="flex flex-wrap items-center gap-3 px-3 py-2">
              {handle}
              <span className="flex min-w-40 flex-1 flex-col">
                <Link
                  to={`${paths.activities}/${item.id}`}
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  {name(item)}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {pickText(item.namePlural, ctx.locales)}
                </span>
              </span>
              <span className="text-sm text-muted-foreground">
                {t(TY.count, { count: counts.get(item.id) ?? 0 })}
              </span>
              {moveButtons}
              <Button asChild variant="ghost" size="sm">
                <Link
                  to={`${paths.activities}/${item.id}`}
                  aria-label={t(TY.editOf, { name: name(item) })}
                >
                  {t(TY.edit)}
                </Link>
              </Button>
            </Card>
          )}
        />
      )}
    </section>
  );
}

/** A type's roles: a key and a translated name each, in order. */
function RolesWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const ctx = useEventCtx();
  const locale = useContext(EditLocale) ?? ctx.defaultLocale;
  const roles = Array.isArray(value)
    ? (value as { key: string; label: Record<string, string> }[])
    : [];
  const set = (next: typeof roles) => onChange(next.length ? next : undefined);
  const translating = locale !== ctx.defaultLocale;
  return (
    <div className="flex flex-col gap-2">
      {roles.length ? (
        <ol className="flex flex-col gap-2">
          {roles.map((r, i) => {
            const rowName =
              pickText(r.label, [locale, ...ctx.locales]) || t(TY.roleN, { n: i + 1 });
            const badKey = r.key !== "" && !slugSchema.safeParse(r.key).success;
            return (
              <li key={i} className="flex flex-wrap items-end gap-2" aria-label={rowName}>
                <Field label={t(TY.roleLabel)} className="min-w-40 flex-[2]">
                  <Input
                    value={r.label?.[locale] ?? ""}
                    disabled={disabled}
                    lang={locale}
                    placeholder={translating ? (pickText(r.label, ctx.locales) ?? "") : undefined}
                    onChange={(e) => {
                      const text = e.target.value;
                      const label = { ...r.label };
                      if (text) label[locale] = text;
                      else delete label[locale];
                      // A new role's key follows its name in the default language until typed.
                      const key =
                        !translating && (r.key === "" || r.key === slugify(r.label?.[locale] ?? ""))
                          ? slugify(text)
                          : r.key;
                      set(roles.map((x, k) => (k === i ? { key, label } : x)));
                    }}
                  />
                </Field>
                <Field
                  label={t(TY.roleKey)}
                  className="min-w-32 flex-1"
                  error={badKey ? t(W.json) : undefined}
                >
                  <Input
                    value={r.key}
                    disabled={disabled || translating}
                    className="font-mono"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) =>
                      set(roles.map((x, k) => (k === i ? { ...x, key: e.target.value } : x)))
                    }
                  />
                </Field>
                <div className="flex pb-0.5 text-muted-foreground">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled || translating || i === 0}
                    aria-label={`${t(W.moveUp)}: ${rowName}`}
                    onClick={() => {
                      const next = [...roles];
                      [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                      set(next);
                    }}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled || translating || i === roles.length - 1}
                    aria-label={`${t(W.moveDown)}: ${rowName}`}
                    onClick={() => {
                      const next = [...roles];
                      [next[i + 1], next[i]] = [next[i]!, next[i + 1]!];
                      set(next);
                    }}
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled || translating}
                    aria-label={`${t(W.remove)}: ${rowName}`}
                    onClick={() => set(roles.filter((_, k) => k !== i))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      {translating ? null : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={disabled}
          onClick={() => set([...roles, { key: "", label: {} }])}
        >
          <Plus aria-hidden="true" />
          {t(TY.addRole)}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">{t(TY.roleKeyHelp)}</p>
    </div>
  );
}

/** A part of the type's form under a rule: its fields (the builder), its roles. */
function partRow(
  field: FieldDesc,
  heading: typeof TY.fields,
  help: typeof TY.fields,
  widget: (p: WidgetProps) => ReactNode,
  locales: string[],
): CustomRow {
  return {
    covers: [field.name],
    render: ({ values, set, errors, disabled }) => (
      <div className="flex flex-col gap-2 border-t pt-5">
        <FieldRow
          field={{ ...field, label: heading, help, translatable: false }}
          value={values[field.name]}
          onChange={(v) => set(field.name, v)}
          error={errors[field.name]}
          locales={locales}
          locale={locales[0] ?? ""}
          disabled={disabled}
          widget={widget}
        />
      </div>
    ),
  };
}

/** One type of activity, or a new one. */
export function ActivityTypeScreen({ id }: { id: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = eventSettingsPaths(org.slug, ctx.event.slug);
  const ops = resourceApi("activityTypes");
  const isNew = id === "new";
  const q = useQuery({ ...itemQuery(org.id, "activity-types", ops, id), enabled: !isNew });
  const name = q.data ? (pickText(q.data.name, ctx.locales) ?? "") : "";
  useDocumentTitle(isNew ? t(TY.new) : name);
  const fields = useMemo(
    () => describeEntity(ActivityType.schema).filter((f) => f.name !== "position"),
    [],
  );
  const custom = useMemo(() => {
    const json = fields.find((f) => f.name === "jsonSchema")!;
    const roles = fields.find((f) => f.name === "roles")!;
    const Builder = (p: WidgetProps) => (
      <SchemaBuilder
        value={p.value as Record<string, unknown> | undefined}
        onChange={p.onChange}
        disabled={p.disabled}
        otherCollections={[]}
        activityType
      />
    );
    return {
      jsonSchema: partRow(json, TY.fields, TY.fieldsHelp, Builder, ctx.locales),
      roles: partRow(roles, TY.roles, TY.rolesHelp, RolesWidget, ctx.locales),
    };
  }, [fields, ctx.locales]);
  if (!isNew && q.isLoading) return <Loading shape="form" />;
  if (!isNew && q.error) return <LoadError error={q.error} retry={() => q.refetch()} />;
  const refresh = async (saved: Resource | null) => {
    if (saved) qc.setQueryData(contentKeys.item(org.id, "activity-types", saved.id), saved);
    await invalidateLookups(qc, org.id);
  };
  return (
    <>
      <PageHeader
        back={[
          { to: paths.general, label: t(ES.title) },
          { to: paths.activities, label: t(TY.back) },
        ]}
        title={isNew ? t(TY.new) : name || t(TY.new)}
      />
      <EntityEditor
        entityName="ActivityType"
        schemaVersion={ActivityType.schemaVersion}
        schema={ActivityType.schema}
        fields={fields}
        resource={q.data}
        base={{ jsonSchema: schemaOf([]) }}
        locales={ctx.locales}
        defaultLocale={ctx.defaultLocale}
        canWrite={can("content:write")}
        canTranslate={can("translations:write")}
        custom={custom}
        create={(body) => ops.create(body, { event: ctx.event.id })}
        update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
        reload={(itemId) => ops.get(itemId)}
        onSaved={async (saved, created) => {
          await refresh(saved);
          if (created) await navigate({ to: `${paths.activities}/${saved.id}`, replace: true });
        }}
        renderServerError={(err) =>
          errorCode(err) === "in_use" ? <Alert tone="danger">{t(TY.inUse)}</Alert> : null
        }
        actions={
          q.data && can("content:write") ? (
            <DeleteType
              type={q.data}
              name={name}
              onDone={() => navigate({ to: paths.activities })}
            />
          ) : null
        }
      />
    </>
  );
}

/** Deletes a type; one that activities have is refused (`in_use`), and the toast says why. */
function DeleteType({
  type,
  name,
  onDone,
}: {
  type: Resource;
  name: string;
  onDone: () => Promise<void>;
}) {
  const t = useT();
  const qc = useQueryClient();
  const { org } = useOrg();
  const ctx = useEventCtx();
  return (
    <StatusActions
      item={type}
      name={name}
      ops={resourceApi("activityTypes")}
      hasStatus={false}
      canPublish={false}
      canDelete
      canRestore={false}
      timeZone={ctx.timeZone}
      refusal={(err) => (errorCode(err) === "in_use" ? t(TY.inUse) : undefined)}
      onDone={async (_next, action) => {
        await invalidateLookups(qc, org.id);
        if (action === "delete") await onDone();
      }}
    />
  );
}
