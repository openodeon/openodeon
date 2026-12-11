/** Custom collections: the list, the schema builder, and items with forms generated from the schema. */
import { msg } from "@openodeon/i18n";
import {
  Collection,
  CollectionItem,
  collectionPropertyOrder,
  ROLE_KEYWORD,
  TRANSLATABLE_KEYWORD,
} from "@openodeon/schema";
import { Alert, Button, Card, ConfirmDialog, EmptyState, useToast } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Boxes, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  allCollectionItemsQuery,
  collectionsQuery,
  contentKeys,
  itemQuery,
} from "../content/queries.ts";
import { OdeonApiError } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { SchemaBuilder, schemaOf } from "../collections/builder.tsx";
import {
  invalidateLookups,
  isVenue,
  itemLabel,
  listAll,
  pickText,
  useEventCtx,
} from "../content/context.tsx";
import { WithAuditLog } from "../audit/audit.tsx";
import { EntityEditor } from "../content/editor.tsx";
import { resourceApi, type Resource } from "../content/resources.ts";
import { PurgeButton, ST, StatusActions, StatusBadge } from "../content/status.tsx";
import {
  describeEntity,
  describeJsonSchema,
  describeZodField,
  type FieldDesc,
} from "../forms/describe.ts";
import { FieldRow } from "../forms/schema-form.tsx";
import type { WidgetProps } from "../forms/widget.ts";
import { validateItemData } from "../forms/validate.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { Cell, type CellContext } from "../lists/cells.tsx";
import { DataList } from "../lists/data-list.tsx";
import { useByContent } from "../shell/by-content.ts";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";
import { useBasePath, useLookups } from "./content.tsx";

const CO = {
  title: msg("admin.nav.collections", "Custom collections"),
  intro: msg(
    "admin.collections.intro",
    "Your own kinds of content, such as exhibitors, fixtures or standings. Each collection has its fields; its items reach the website and the apps.",
  ),
  new: msg("admin.collections.new", "New collection"),
  none: msg("admin.collections.none", "No custom collection yet."),
  fieldCount: msg(
    "admin.collections.field_count",
    "{count, plural, =0 {No field} one {# field} other {# fields}}",
  ),
  items: msg("admin.collections.items", "Items"),
  editFields: msg("admin.collections.edit", "Fields and settings"),
  newItemTitle: msg("admin.collections.new_item_title", "New item in {name}"),
  newItem: msg("admin.collections.new_item", "New item"),
  item: msg("admin.collections.item", "Item"),
  breaks: msg(
    "admin.collections.breaks",
    "These items do not fit the new fields. Change or delete them first:",
  ),
  delete: msg("admin.collections.delete", "Delete the collection"),
  deleteBody: msg(
    "admin.collections.delete.body",
    "It disappears from the admin, the website and the apps. Its key stays taken until you restore the collection or delete it forever, from the deleted collections.",
  ),
  purgeNote: msg(
    "admin.collections.purge_note",
    "Its deleted items are erased with it, and its key can be used again.",
  ),
  deleteWithItems: msg(
    "admin.collections.delete.with_items",
    "{count, plural, one {Its # item is deleted first. Restoring the collection does not restore it: you restore it from the collection's deleted items.} other {Its # items are deleted first. Restoring the collection does not restore them: you restore them from the collection's deleted items.}}",
  ),
  deleteNeedsPublish: msg(
    "admin.collections.delete.needs_publish",
    "Some of its items are published, and your role does not allow deleting published items.",
  ),
  deleteGoItems: msg(
    "admin.collections.delete.go_items",
    "{count, plural, one {Delete the collection and its item} other {Delete the collection and its # items}}",
  ),
  deleting: msg("admin.collections.delete.progress", "Deleting… {done} of {total}"),
  deleted: msg("admin.collections.delete.done", "Collection deleted."),
  showDeleted: msg("admin.collections.deleted.show", "Show deleted collections"),
  leaveDeleted: msg("admin.collections.deleted.leave", "Back to the collections"),
  noneDeleted: msg("admin.collections.deleted.none", "No deleted collection."),
  noFields: msg(
    "admin.collections.no_fields",
    "This collection has no field yet. Add fields before adding items.",
  ),
};

export function useCollections(deleted = false) {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useQuery(collectionsQuery(org.id, ctx.event.id, deleted));
}

export function CollectionsPage() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const qc = useQueryClient();
  const toast = useToast();
  useDocumentTitle(t(CO.title));
  // The deleted collections: each keeps its key until it is restored or deleted forever.
  const [deleted, setDeleted] = useState(false);
  const q = useCollections(deleted);
  const refreshAll = async () => {
    await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, "collections") });
    await invalidateLookups(qc, org.id);
  };
  const restore = async (c: Resource) => {
    try {
      await resourceApi("collections").restore(c.id, { ifMatch: c.updatedAt });
      toast({ title: t(ST.done.restore), tone: "success" });
    } catch (err) {
      toast({ title: errorMessage(t, err), tone: "danger" });
    }
    await refreshAll();
  };
  const toggle = (
    <Button variant="ghost" size="sm" className="self-start" onClick={() => setDeleted(!deleted)}>
      {deleted ? <ArrowLeft aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
      {t(deleted ? CO.leaveDeleted : CO.showDeleted)}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={t(CO.title)}
        primaryAction={
          can("content:write") && !deleted ? (
            <PrimaryActionButton asChild>
              <Link to={`${base}/collections/new`}>
                <Plus aria-hidden="true" />
                <span>{t(CO.new)}</span>
              </Link>
            </PrimaryActionButton>
          ) : null
        }
      />
      {q.isLoading ? (
        <Loading shape="cards" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => q.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          {!q.data?.length ? (
            <EmptyState
              icon={deleted ? <Trash2 /> : <Boxes />}
              title={t(deleted ? CO.noneDeleted : CO.none)}
              description={deleted ? undefined : t(CO.intro)}
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {q.data.map((c) => {
                const props = collectionPropertyOrder(c.jsonSchema);
                const name = pickText(c.name, ctx.locales) ?? String(c.key);
                return (
                  <li key={c.id}>
                    <Card className="flex h-full flex-col gap-2 p-4">
                      {deleted ? (
                        <p className="text-lg font-semibold text-foreground">{name}</p>
                      ) : (
                        <Link
                          to={`${base}/collections/${c.id}/items`}
                          className="text-lg font-semibold text-foreground underline-offset-4 hover:underline"
                        >
                          {name}
                        </Link>
                      )}
                      <p className="font-mono text-xs text-muted-foreground">{String(c.key)}</p>
                      <p className="text-sm text-muted-foreground">
                        {t(CO.fieldCount, { count: props.length })}
                      </p>
                      <div className="mt-auto flex flex-wrap gap-2">
                        {deleted ? (
                          can("content:write") ? (
                            <>
                              <Button size="sm" variant="outline" onClick={() => void restore(c)}>
                                {t(ST.restore)}
                              </Button>
                              <PurgeButton
                                name={name}
                                purge={() => resourceApi("collections").purge!(c.id)}
                                onDone={refreshAll}
                                note={t(CO.purgeNote)}
                              />
                            </>
                          ) : null
                        ) : (
                          <>
                            <Button asChild size="sm" variant="outline">
                              <Link to={`${base}/collections/${c.id}/items`}>{t(CO.items)}</Link>
                            </Button>
                            <Button asChild size="sm" variant="ghost">
                              <Link to={`${base}/collections/${c.id}`}>{t(CO.editFields)}</Link>
                            </Button>
                          </>
                        )}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
          {toggle}
        </div>
      )}
    </>
  );
}

/**
 * Deletes a collection. The API keeps a collection with live items (`collection_not_empty`), so
 * its items go first, one by one: clients get their tombstones.
 */
function DeleteCollection({ collection, name }: { collection: Resource; name: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const base = useBasePath();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const items = resourceApi("collectionItems");
  const live = () => listAll(items.list, { collection: collection.id });
  const q = useQuery({
    ...allCollectionItemsQuery(org.id, collection.id),
    enabled: open,
    staleTime: 0,
  });
  const count = q.data?.length ?? 0;
  // Deleting a published item takes it down, which is publishing.
  const blockedBy = (list: Resource[]) =>
    !can("content:publish") && list.some((item) => item.status === "published");
  const blocked = blockedBy(q.data ?? []);
  const run = async () => {
    try {
      let done = 0;
      // `listAll` reads up to a maximum: read again until nothing is left.
      for (let batch = await live(); batch.length; batch = await live()) {
        // Nothing is deleted when some items cannot be.
        if (blockedBy(batch)) {
          toast({ title: t(CO.deleteNeedsPublish), tone: "danger" });
          return;
        }
        const total = done + batch.length;
        setProgress({ done, total });
        for (const item of batch) {
          await items.delete(item.id).catch((err: unknown) => {
            if (!(err instanceof OdeonApiError) || err.code !== "not_found") throw err;
          });
          setProgress({ done: ++done, total });
        }
      }
      await resourceApi("collections").delete(collection.id);
      toast({ title: t(CO.deleted), tone: "success" });
      qc.removeQueries({ queryKey: contentKeys.item(org.id, "collections", collection.id) });
      await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, "collections") });
      await invalidateLookups(qc, org.id);
      await navigate({ to: `${base}/collections` });
    } catch (err) {
      toast({ title: errorMessage(t, err), tone: "danger" });
      setProgress(null);
      await qc.invalidateQueries({
        queryKey: contentKeys.list(org.id, "collection-items", collection.id),
      });
    }
  };
  return (
    <>
      <Button variant="ghost" className="text-destructive" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden="true" />
        {t(ST.delete)}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t(ST.deleteTitle, { name })}
        description={t(CO.deleteBody)}
        destructive
        confirmLabel={count ? t(CO.deleteGoItems, { count }) : t(CO.delete)}
        cancelLabel={t(ST.cancel)}
        onConfirm={run}
      >
        {count ? <p className="text-sm">{t(CO.deleteWithItems, { count })}</p> : null}
        {blocked ? <Alert tone="warning">{t(CO.deleteNeedsPublish)}</Alert> : null}
        {progress ? (
          <p className="text-sm text-muted-foreground" role="status">
            {t(CO.deleting, { done: progress.done, total: progress.total })}
          </p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

/** The collection's key, name and fields (the builder edits `jsonSchema`). */
export function CollectionEditPage({ id }: { id: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ops = resourceApi("collections");
  const isNew = id === "new";
  const q = useQuery({ ...itemQuery(org.id, "collections", ops, id), enabled: !isNew });
  const all = useCollections();
  const fields = useMemo(() => describeEntity(Collection.schema), []);
  const name = q.data ? (pickText(q.data.name, ctx.locales) ?? String(q.data.key)) : "";
  const others = useMemo(
    () =>
      (all.data ?? [])
        .filter((c) => c.id !== id)
        .map((c) => ({ key: String(c.key), name: pickText(c.name, ctx.locales) ?? String(c.key) })),
    [all.data, id, ctx.locales],
  );
  // A stable component, so the builder keeps its state while the form re-renders.
  const Builder = useMemo(
    () =>
      function Builder(p: WidgetProps) {
        return (
          <SchemaBuilder
            value={p.value as Record<string, unknown> | undefined}
            onChange={p.onChange}
            disabled={p.disabled}
            otherCollections={others}
          />
        );
      },
    [others],
  );
  useDocumentTitle(isNew ? t(CO.new) : name);
  if (!isNew && q.isLoading) return <Loading shape="form" />;
  if (!isNew && q.error) return <LoadError error={q.error} retry={() => q.refetch()} />;
  const jsonField = fields.find((f) => f.name === "jsonSchema")!;
  return (
    <>
      <PageHeader
        back={{ to: `${base}/collections`, label: t(CO.title) }}
        title={isNew ? t(CO.new) : name}
        actions={
          !isNew ? (
            <Button asChild variant="outline" size="sm">
              <Link to={`${base}/collections/${id}/items`}>{t(CO.items)}</Link>
            </Button>
          ) : null
        }
      />
      <EntityEditor
        entityName="CustomCollection"
        schemaVersion={Collection.schemaVersion}
        schema={Collection.schema}
        fields={fields}
        resource={q.data}
        base={{ jsonSchema: schemaOf([]) }}
        locales={ctx.locales}
        defaultLocale={ctx.defaultLocale}
        canWrite={can("content:write")}
        canTranslate={can("translations:write")}
        custom={{
          jsonSchema: {
            covers: ["jsonSchema"],
            render: ({ values, set, errors, disabled }) => (
              <FieldRow
                field={jsonField}
                value={values.jsonSchema}
                onChange={(v) => set("jsonSchema", v)}
                error={errors.jsonSchema}
                locales={ctx.locales}
                locale={ctx.defaultLocale}
                disabled={disabled}
                widget={Builder}
              />
            ),
          },
        }}
        create={(body) => ops.create(body, { event: ctx.event.id })}
        update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
        reload={(itemId) => ops.get(itemId)}
        renderServerError={(err) =>
          err instanceof OdeonApiError && err.code === "schema_change_breaks_items" ? (
            <Alert tone="danger" title={errorMessage(t, err)}>
              <p>{t(CO.breaks)}</p>
              <ul className="list-disc ps-5">
                {((err.details.ids as string[] | undefined) ?? []).map((itemId) => (
                  <li key={itemId}>
                    <Link
                      to={`${base}/collections/${id}/items/${itemId}`}
                      className="font-mono text-xs ui-link"
                    >
                      {itemId}
                    </Link>
                  </li>
                ))}
              </ul>
            </Alert>
          ) : null
        }
        actions={
          q.data && can("content:write") ? (
            <DeleteCollection collection={q.data} name={name} />
          ) : null
        }
        onSaved={async (saved, created) => {
          qc.setQueryData(contentKeys.item(org.id, "collections", saved.id), saved);
          await qc.invalidateQueries({ queryKey: contentKeys.list(org.id, "collections") });
          await invalidateLookups(qc, org.id);
          if (created) await navigate({ to: `${base}/collections/${saved.id}`, replace: true });
        }}
      />
    </>
  );
}

function useCollection(id: string) {
  const { org } = useOrg();
  return useQuery(itemQuery(org.id, "collections", resourceApi("collections"), id));
}

/**
 * Fields of an item: the collection's properties, then the optional edition. A venue's items
 * have no edition to pick: its one edition is the only one.
 */
function itemFields(schema: Record<string, unknown>, venue: boolean): FieldDesc[] {
  const edition = venue
    ? undefined
    : describeZodField("editionId", CollectionItem.schema.shape.editionId);
  return [...describeJsonSchema(schema), ...(edition ? [edition] : [])];
}

/**
 * A short name of an item: the property whose role is its name, else its first text property, or for an item that only points at others (a
 * result of a match, a standing of a team), the name of the first thing it points at.
 */
function itemTitle(
  schema: Record<string, unknown>,
  item: Resource,
  locales: string[],
  lookups: CellContext["lookups"] = {},
): string {
  const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  const data = (item.data ?? {}) as Record<string, unknown>;
  const names = collectionPropertyOrder(schema);
  // The field the organizer made the item's name comes first.
  const titled = names.find((n) => props[n]![ROLE_KEYWORD] === "title");
  for (const name of titled ? [titled, ...names] : names) {
    const node = props[name]!;
    if (node.type !== "string" || node["x-odeon-ref"]) continue;
    const v = node[TRANSLATABLE_KEYWORD] ? pickText(data[name], locales) : data[name];
    if (typeof v === "string" && v) return v;
  }
  for (const f of describeJsonSchema(schema)) {
    const id = f.kind === "relation" && !f.multiple ? data[f.name] : undefined;
    const target = typeof id === "string" ? lookups[f.ref ?? ""]?.get(id) : undefined;
    if (target) return itemLabel(f.ref!, target, locales, item.id.slice(0, 8));
  }
  return item.id.slice(0, 8);
}

/** The lookups that name what a collection's reference fields point at (the first four). */
function useRefLookups(given: Record<string, unknown>) {
  // The schema object may be new on every render.
  const schema = useByContent(given);
  const targets = useMemo(
    () => [
      ...new Set(
        describeJsonSchema(schema)
          .filter((f) => f.kind === "relation" && f.ref)
          .map((f) => f.ref!),
      ),
    ],
    [schema],
  );
  return useLookups(targets);
}

export function CollectionItemsPage({ id }: { id: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const c = useCollection(id);
  const name = c.data ? (pickText(c.data.name, ctx.locales) ?? String(c.data.key)) : "";
  useDocumentTitle(name);
  const schema = (c.data?.jsonSchema ?? {}) as Record<string, unknown>;
  const lookups = useRefLookups(schema);
  if (c.isLoading) return <Loading shape="list" />;
  if (c.error || !c.data) return <LoadError error={c.error} retry={() => c.refetch()} />;
  const fields = describeJsonSchema(schema);
  const columns = fields.slice(1, 4).map((f) => ({
    id: f.name,
    header: "text" in f.label ? f.label.text : t(f.label),
    cell: (item: Resource) => (
      <Cell
        field={f}
        item={{ ...item, ...((item.data ?? {}) as object) } as Resource}
        ctx={{ locales: ctx.locales, timeZone: ctx.timeZone, lookups }}
      />
    ),
  }));
  return (
    <>
      <PageHeader
        back={{ to: `${base}/collections`, label: t(CO.title) }}
        title={name}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to={`${base}/collections/${id}`}>{t(CO.editFields)}</Link>
          </Button>
        }
      />
      {fields.length === 0 ? <Alert tone="info">{t(CO.noFields)}</Alert> : null}
      <DataList
        queryKey={contentKeys.list(org.id, "collection-items", id)}
        ops={resourceApi("collectionItems")}
        params={{ collection: id }}
        sorts={["position", "createdAt", "updatedAt"]}
        hasStatus
        hasPosition
        title={(item) => itemTitle(schema, item, ctx.locales, lookups)}
        itemLink={(item) => `${base}/collections/${id}/items/${item.id}`}
        columns={columns}
        newLink={fields.length ? `${base}/collections/${id}/items/new` : undefined}
        canWrite={can("content:write")}
        canPublish={can("content:publish")}
        timeZone={ctx.timeZone}
      />
    </>
  );
}

export function CollectionItemEditPage({ collectionId, id }: { collectionId: string; id: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ops = resourceApi("collectionItems");
  const isNew = id === "new";
  const c = useCollection(collectionId);
  const q = useQuery({ ...itemQuery(org.id, "collection-items", ops, id), enabled: !isNew });
  const schema = useMemo(() => (c.data?.jsonSchema ?? {}) as Record<string, unknown>, [c.data]);
  const venue = isVenue(ctx.event);
  const fields = useMemo(() => itemFields(schema, venue), [schema, venue]);
  const dataFields = fields.filter((f) => f.name !== "editionId");
  const collectionName = c.data ? (pickText(c.data.name, ctx.locales) ?? String(c.data.key)) : "";
  const lookups = useRefLookups(schema);
  const name = q.data ? itemTitle(schema, q.data, ctx.locales, lookups) : "";
  useDocumentTitle(isNew ? t(CO.newItemTitle, { name: collectionName }) : name);
  if (c.isLoading || (!isNew && q.isLoading)) return <Loading shape="form" />;
  if (c.error) return <LoadError error={c.error} retry={() => c.refetch()} />;
  if (!isNew && q.error) return <LoadError error={q.error} retry={() => q.refetch()} />;
  const item = q.data;
  const refresh = async (saved: Resource | null) => {
    if (saved) qc.setQueryData(contentKeys.item(org.id, "collection-items", saved.id), saved);
    await qc.invalidateQueries({
      queryKey: contentKeys.list(org.id, "collection-items", collectionId),
    });
    await invalidateLookups(qc, org.id);
  };
  return (
    <>
      <PageHeader
        // The whole path, as on the collection's list. The tab's title still names the collection.
        back={[
          { to: `${base}/collections`, label: t(CO.title) },
          { to: `${base}/collections/${collectionId}/items`, label: collectionName },
        ]}
        title={isNew ? t(CO.newItem) : name || t(CO.item)}
        badge={item ? <StatusBadge item={item} timeZone={ctx.timeZone} /> : null}
      />
      <WithAuditLog entityId={item?.id ?? null}>
        <EntityEditor
          entityName="CollectionItem"
          schemaVersion={CollectionItem.schemaVersion}
          schema={CollectionItem.schema}
          fields={fields}
          resource={item}
          base={{ collectionId }}
          locales={ctx.locales}
          defaultLocale={ctx.defaultLocale}
          canWrite={can("content:write")}
          canTranslate={can("translations:write")}
          toValues={(r) => ({
            ...((r.data ?? {}) as object),
            ...(r.editionId ? { editionId: r.editionId } : {}),
          })}
          toBody={(v) => {
            const { editionId, ...data } = v;
            const out: Record<string, unknown> = {};
            for (const f of dataFields) if (data[f.name] !== undefined) out[f.name] = data[f.name];
            return { data: out, ...(editionId ? { editionId } : {}) };
          }}
          validate={(v) => {
            const { editionId: _e, ...data } = v;
            return validateItemData(schema, dataFields, data);
          }}
          create={(body) => ops.create({ ...body, collectionId })}
          update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
          reload={(itemId) => ops.get(itemId)}
          onSaved={async (saved, created) => {
            await refresh(saved);
            if (created)
              await navigate({
                to: `${base}/collections/${collectionId}/items/${saved.id}`,
                replace: true,
              });
          }}
          actions={
            item ? (
              <StatusActions
                item={item}
                name={name || t(CO.item)}
                ops={ops}
                hasStatus
                canPublish={can("content:publish")}
                canDelete={
                  can("content:write") && (item.status !== "published" || can("content:publish"))
                }
                canRestore={can("content:write")}
                timeZone={ctx.timeZone}
                onDone={async (next, action) => {
                  await refresh(next);
                  if (action === "delete")
                    await navigate({ to: `${base}/collections/${collectionId}/items` });
                }}
              />
            ) : null
          }
        />
      </WithAuditLog>
    </>
  );
}
