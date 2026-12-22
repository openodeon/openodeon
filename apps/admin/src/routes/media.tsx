/**
 * The media library: the organization's images and documents, shared by all its events,
 * all of it or the part the open event uses (`media/scope.tsx`).
 * Grid or list with thumbnails from the signed variant URLs, search within the loaded items,
 * filters by type, unused media and missing alternative text, upload by drag and drop or picker,
 * upload from a URL, bulk delete of unused media; each item's page edits its alternative text and
 * credit per language, lists where it is used, and warns before deleting media in use with that
 * list.
 */
import { msg } from "@openodeon/i18n";
import { Media } from "@openodeon/schema";
import type { MediaResource } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
  Switch,
  Table,
  TBody,
  Td,
  Th,
  THead,
  ToggleGroup,
  ToggleGroupItem,
} from "@openodeon/ui";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, FileText, Images, LayoutGrid, List, Search, Trash2 } from "lucide-react";
import { PurgeButton } from "../content/status.tsx";
import { useMemo, useState } from "react";
import { WithAuditLog } from "../audit/audit.tsx";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { mediaItemQuery, mediaKeys, mediaListQuery } from "../media/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { itemLabel, pickText, useEventCtx } from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import type { Resource } from "../content/resources.ts";
import { describeEntity } from "../forms/describe.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { matchesType, type MediaTypeFilter } from "../media/label.ts";
import {
  MediaThumb,
  MediaUploader,
  UrlImportDialog,
  useRefreshMedia,
  useUnusedMedia,
} from "../media/parts.tsx";
import {
  forgetAdded,
  MediaScopeToggle,
  missingAlt,
  MS,
  useEventMediaIds,
  useMediaScope,
} from "../media/scope.tsx";
import { MediaUsageList, useMediaUsage } from "../media/usage.tsx";
import { previewSource } from "../media/variants.ts";
import { FilterBar, Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { Tr } from "@openodeon/ui";
import { useBasePath } from "./content.tsx";
import { useKeepMedia } from "../media/by-id.ts";

const ML = {
  title: msg("admin.media.title", "Media library"),
  search: msg("admin.media.search", "Search alternative text, credit or type"),
  type: msg("admin.media.filter.type", "Type"),
  allTypes: msg("admin.media.filter.all", "All types"),
  images: msg("admin.media.filter.images", "Images"),
  documents: msg("admin.media.filter.documents", "PDF documents"),
  videos: msg("admin.media.filter.videos", "Videos"),
  unusedOnly: msg("admin.media.filter.unused", "Unused only"),
  missingAlt: msg("admin.media.filter.missing_alt", "Missing alternative text"),
  grid: msg("admin.media.view.grid", "Grid"),
  list: msg("admin.media.view.list", "List"),
  view: msg("admin.media.view", "View"),
  empty: msg("admin.media.empty", "No media yet. Upload the first files above."),
  noMatch: msg("admin.media.no_match", "No loaded item matches."),
  noUnused: msg("admin.media.no_unused", "Every media item is in use."),
  loadMore: msg("admin.list.load_more", "Load more"),
  shown: msg("admin.list.shown", "{count, plural, one {# item shown} other {# items shown}}"),
  unused: msg("admin.media.unused", "Unused"),
  inUse: msg("admin.media.in_use", "In use"),
  noAlt: msg("admin.media.no_alt", "No alternative text"),
  altMissingIn: msg("admin.media.alt_missing_in", "Alternative text missing in {languages}"),
  showDeleted: msg("admin.list.deleted", "Deleted items"),
  emptyDeleted: msg("admin.list.empty_deleted", "No deleted items."),
  restore: msg("admin.status.restore", "Restore"),
  restored: msg("admin.status.done.restore", "Restored."),
  deletedWhen: msg("admin.media.column.deleted", "Deleted"),
  purgeNote: msg(
    "admin.media.purge_note",
    "Its file is erased too, unless another item of the library was made from the same file.",
  ),
  name: msg("admin.media.column.name", "Item"),
  size: msg("admin.media.column.size", "Size"),
  dimensions: msg("admin.media.dimensions", "{width} × {height} px"),
  added: msg("admin.media.column.added", "Added"),
  usage: msg("admin.media.column.usage", "Use"),
  select: msg("admin.list.select", "Select {name}"),
  selectAll: msg("admin.media.select_all_unused", "Select every unused item shown"),
  selected: msg("admin.list.selected", "{count, plural, one {# selected} other {# selected}}"),
  deleteUnused: msg("admin.media.delete_unused", "Delete the selected unused media"),
  deleteUnusedTitle: msg(
    "admin.media.delete_unused.title",
    "{count, plural, one {Delete # unused item?} other {Delete # unused items?}}",
  ),
  deleteUnusedBody: msg(
    "admin.media.delete_unused.body",
    "Nothing refers to them. The server checks again before deleting, and leaves alone any item that came into use meanwhile. Deleted items can be restored.",
  ),
  deletedUnused: msg(
    "admin.media.delete_unused.done",
    "{deleted, plural, one {# item deleted.} other {# items deleted.}} {inUse, plural, =0 {} one {# was in use and kept.} other {# were in use and kept.}}",
  ),
  cancel: msg("admin.status.cancel", "Cancel"),
  delete: msg("admin.status.delete", "Delete"),
  clear: msg("admin.list.clear_selection", "Clear the selection"),
  // The item's page
  back: msg("admin.media.back", "Media library"),
  open: msg("admin.media.open_file", "Open the file"),
  usageUsedBy: msg("admin.media.usage.used_by", "In use by these items:"),
  usageUnused: msg("admin.media.usage.unused", "Not used: nothing refers to it."),
  deleteTitle: msg("admin.media.delete.title", "Delete this media item?"),
  deleteBody: msg(
    "admin.media.delete.body",
    "It disappears from the library, the website and the apps. You can restore it from the deleted items.",
  ),
  deleteInUse: msg(
    "admin.media.delete.in_use_where",
    "This item is in use. Deleting it empties these fields, and links to it in these texts stop working:",
  ),
  deleted: msg("admin.status.done.delete", "Deleted."),
  readOnly: msg("admin.media.read_only", "Your role can view media but not change it."),
};

type TypeFilter = MediaTypeFilter;

export function MediaLibraryPage() {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const refresh = useRefreshMedia();
  useDocumentTitle(t(ML.title));
  const [query, setQuery] = useState("");
  const [type, setType] = useState<TypeFilter>("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [noAlt, setNoAlt] = useState(false);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  // The deleted items instead of the live ones: where a deleted file is restored from.
  const [deleted, setDeleted] = useState(false);
  const writable = can("media:write");
  // Deleted items are used by nothing: they are the organization's, whatever the scope.
  const [chosenScope, setScope] = useMediaScope();
  const scope = deleted ? "all" : chosenScope;
  const list = useInfiniteQuery(mediaListQuery(org.id, { deleted, scope, eventId: ctx.event.id }));
  const unused = useUnusedMedia();
  // Which items this event uses: only those owe it alternative text in its languages.
  const inEvent = useEventMediaIds(ctx.event.id);
  const altMissing = (m: MediaResource) =>
    missingAlt(m, ctx.locales, scope === "event" || !!inEvent.data?.has(m.id));
  const loaded = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const shown = useMemo(() => {
    const n = query.trim().toLocaleLowerCase();
    return loaded.filter((m) => {
      if (!matchesType(m, type)) return false;
      if (!deleted && unusedOnly && !unused.data?.has(m.id)) return false;
      const owesAlt = scope === "event" || !!inEvent.data?.has(m.id);
      if (!deleted && noAlt && !missingAlt(m, ctx.locales, owesAlt).length) return false;
      if (!n) return true;
      const text = [
        ...Object.values(m.alt ?? {}),
        ...Object.values(m.credit ?? {}),
        m.contentType,
        m.id,
      ]
        .join(" ")
        .toLocaleLowerCase();
      return text.includes(n);
    });
  }, [
    loaded,
    query,
    type,
    unusedOnly,
    noAlt,
    deleted,
    unused.data,
    ctx.locales,
    scope,
    inEvent.data,
  ]);
  const name = (m: MediaResource) => itemLabel("media", m as never, ctx.locales);
  const selectable = (m: MediaResource) => writable && !deleted && !!unused.data?.has(m.id);
  const restore = useWrite({
    run: (m: MediaResource) => api.media.restore(m.id, { ifMatch: m.updatedAt }),
    done: t(ML.restored),
    invalidates: mediaKeys.changed(org.id),
  });
  const shownUnused = shown.filter(selectable);
  const toggle = (id: string) =>
    setSelected((s) => {
      const x = new Set(s);
      if (x.has(id)) x.delete(id);
      else x.add(id);
      return x;
    });
  const deleteUnused = useWrite({
    run: async () => {
      const r = await api.media.unusedDelete({ ids: [...selected] });
      forgetAdded(org.id, r.deleted);
      setSelected(new Set());
      return r;
    },
    done: (r) => t(ML.deletedUnused, { deleted: r.deleted.length, inUse: r.inUse.length }),
    invalidates: mediaKeys.changed(org.id),
  });
  const altNote = (m: MediaResource) => {
    const missing = altMissing(m);
    if (!missing.length) return null;
    return missing.length === ctx.locales.length || missing.includes(ctx.defaultLocale) ? (
      <Badge tone="warning">{t(ML.noAlt)}</Badge>
    ) : (
      <Badge tone="warning" className="rounded-md whitespace-normal">
        {t(ML.altMissingIn, { languages: f.list(missing.map((l) => languageName(l, ui))) })}
      </Badge>
    );
  };
  const facts = (m: MediaResource) =>
    [
      m.width && m.height
        ? t(ML.dimensions, { width: f.number(m.width), height: f.number(m.height) })
        : null,
      f.bytes(m.size),
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <>
      <PageHeader
        title={t(ML.title)}
        actions={
          writable ? (
            <UrlImportDialog
              defaultLocale={ctx.defaultLocale}
              languageName={languageName(ctx.defaultLocale, ui)}
            />
          ) : null
        }
      />
      {writable ? (
        <div className="mb-4">
          <MediaUploader />
        </div>
      ) : (
        <Alert tone="info" className="mb-4">
          {t(ML.readOnly)}
        </Alert>
      )}
      <FilterBar className="mb-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 flex-1 basis-full sm:max-w-sm sm:basis-0">
            <span className="sr-only">{t(ML.search)}</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(ML.search)}
              className="ps-8"
            />
          </label>
          <Select
            aria-label={t(ML.type)}
            value={type}
            onChange={(e) => setType(e.target.value as TypeFilter)}
            className="w-auto min-w-40"
          >
            <option value="">{t(ML.allTypes)}</option>
            <option value="images">{t(ML.images)}</option>
            <option value="documents">{t(ML.documents)}</option>
            <option value="videos">{t(ML.videos)}</option>
          </Select>
          {deleted ? null : (
            <ToggleGroup
              type="single"
              value={view}
              onValueChange={(v) => v && setView(v as "grid" | "list")}
              aria-label={t(ML.view)}
              className="ms-auto rounded-[1.125rem] bg-muted p-0.5"
            >
              <ToggleGroupItem value="grid" aria-label={t(ML.grid)}>
                <LayoutGrid className="size-4" aria-hidden="true" />
              </ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label={t(ML.list)}>
                <List className="size-4" aria-hidden="true" />
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
        {/* The switches on a line of their own: each stays next to its label when they wrap. */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {deleted ? null : (
            <>
              <MediaScopeToggle value={scope} onChange={setScope} />
              <label className="flex h-8 items-center gap-2 text-sm">
                <Switch checked={unusedOnly} onCheckedChange={setUnusedOnly} />
                {t(ML.unusedOnly)}
              </label>
              <label className="flex h-8 items-center gap-2 text-sm">
                <Switch checked={noAlt} onCheckedChange={setNoAlt} />
                {t(ML.missingAlt)}
              </label>
            </>
          )}
          <label className="flex h-8 items-center gap-2 text-sm">
            <Switch
              checked={deleted}
              onCheckedChange={(c) => (setDeleted(c), setSelected(new Set()))}
            />
            {t(ML.showDeleted)}
          </label>
        </div>

        {selected.size ? (
          <div
            className="flex flex-wrap items-center gap-2 rounded-md border bg-accent/60 p-2 text-sm"
            role="region"
            aria-label={t(ML.selected, { count: selected.size })}
          >
            <span className="font-medium">{t(ML.selected, { count: selected.size })}</span>
            <Button size="sm" variant="destructive" onClick={() => setConfirming(true)}>
              <Trash2 aria-hidden="true" />
              {t(ML.deleteUnused)}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              {t(ML.clear)}
            </Button>
          </div>
        ) : null}
        {unusedOnly && !deleted && shownUnused.length ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={shownUnused.every((m) => selected.has(m.id))}
              onChange={(e) =>
                setSelected(e.target.checked ? new Set(shownUnused.map((m) => m.id)) : new Set())
              }
            />
            {t(ML.selectAll)}
          </label>
        ) : null}
      </FilterBar>

      {list.isLoading ? (
        <Loading shape={view === "grid" ? "tiles" : "table"} thumbnail />
      ) : list.error ? (
        <LoadError error={list.error} retry={() => void list.refetch()} />
      ) : loaded.length === 0 ? (
        <EmptyState
          icon={<Images />}
          title={deleted ? t(ML.emptyDeleted) : scope === "event" ? t(MS.noneInEvent) : t(ML.empty)}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<Images />}
          title={unusedOnly && !deleted ? t(ML.noUnused) : t(ML.noMatch)}
        />
      ) : deleted ? (
        // A deleted item has no page of its own: its row names it and restores it.
        <Table>
          <THead>
            <Tr>
              <Th>{t(ML.name)}</Th>
              <Th className="hidden sm:table-cell">{t(ML.size)}</Th>
              <Th className="hidden md:table-cell">{t(ML.deletedWhen)}</Th>
              {writable ? <Th /> : null}
            </Tr>
          </THead>
          <TBody>
            {shown.map((m) => (
              <Tr key={m.id} data-testid="media-deleted-row">
                <Td>
                  <span className="flex items-center gap-3">
                    {/* A deleted item's public address answers 404: show the stored file. */}
                    <MediaThumb media={{ ...m, url: undefined }} size={48} />
                    <span className="line-clamp-2 min-w-0 font-medium break-words">{name(m)}</span>
                  </span>
                </Td>
                <Td className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">
                  <span className="block font-mono text-xs">{m.contentType}</span>
                  {facts(m)}
                </Td>
                <Td className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                  <time dateTime={m.updatedAt} title={f.dateTime(m.updatedAt)}>
                    {f.relative(m.updatedAt)}
                  </time>
                </Td>
                {writable ? (
                  <Td className="text-end">
                    <span className="inline-flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => restore.mutate(m)}
                        aria-label={`${t(ML.restore)}: ${name(m)}`}
                      >
                        {t(ML.restore)}
                      </Button>
                      <PurgeButton
                        name={name(m)}
                        purge={() => api.media.purge(m.id)}
                        onDone={refresh}
                        note={t(ML.purgeNote)}
                      />
                    </span>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : view === "grid" ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {shown.map((m) => (
            <li
              key={m.id}
              className="relative flex flex-col overflow-hidden rounded-lg border bg-surface"
              data-testid="media-tile"
            >
              <Link
                to={`${base}/media/${m.id}`}
                className="group flex flex-col gap-2 p-2 outline-offset-0 hover:bg-muted/50"
              >
                <MediaThumb media={m} size={160} className="aspect-square h-auto w-full" />
                <span className="line-clamp-2 text-sm font-medium" lang={ctx.defaultLocale}>
                  {name(m)}
                </span>
                <span className="text-xs text-muted-foreground">{facts(m)}</span>
              </Link>
              <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
                {altNote(m)}
                {unused.data?.has(m.id) ? <Badge tone="neutral">{t(ML.unused)}</Badge> : null}
              </div>
              {selectable(m) ? (
                <span className="absolute start-3 top-3 rounded bg-surface/90 p-1 shadow">
                  <Checkbox
                    aria-label={t(ML.select, { name: name(m) })}
                    checked={selected.has(m.id)}
                    onChange={() => toggle(m.id)}
                  />
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <Table>
          <THead>
            <Tr>
              {writable ? <Th className="w-10" /> : null}
              <Th>{t(ML.name)}</Th>
              <Th>{t(ML.size)}</Th>
              <Th>{t(ML.usage)}</Th>
              <Th className="hidden md:table-cell">{t(ML.added)}</Th>
            </Tr>
          </THead>
          <TBody>
            {shown.map((m) => (
              <Tr key={m.id} data-selected={selected.has(m.id)}>
                {writable ? (
                  <Td>
                    {selectable(m) ? (
                      <Checkbox
                        aria-label={t(ML.select, { name: name(m) })}
                        checked={selected.has(m.id)}
                        onChange={() => toggle(m.id)}
                      />
                    ) : null}
                  </Td>
                ) : null}
                <Td>
                  <span className="flex items-center gap-3">
                    <MediaThumb media={m} size={48} />
                    <span className="flex min-w-0 flex-col gap-1">
                      <Link
                        to={`${base}/media/${m.id}`}
                        className="line-clamp-2 font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {name(m)}
                      </Link>
                      <span className="flex flex-wrap gap-1">{altNote(m)}</span>
                    </span>
                  </span>
                </Td>
                <Td className="whitespace-nowrap text-muted-foreground">
                  <span className="block font-mono text-xs">{m.contentType}</span>
                  {facts(m)}
                </Td>
                <Td>
                  {unused.data?.has(m.id) ? (
                    <Badge tone="neutral">{t(ML.unused)}</Badge>
                  ) : unused.data ? (
                    <Badge tone="success">{t(ML.inUse)}</Badge>
                  ) : null}
                </Td>
                <Td className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                  <time dateTime={m.createdAt} title={f.dateTime(m.createdAt)}>
                    {f.relative(m.createdAt)}
                  </time>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      {loaded.length ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span role="status">{t(ML.shown, { count: shown.length })}</span>
          {list.hasNextPage ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void list.fetchNextPage()}
              disabled={list.isFetchingNextPage}
            >
              {t(ML.loadMore)}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t(ML.deleteUnusedTitle, { count: selected.size })}
        description={t(ML.deleteUnusedBody)}
        confirmLabel={t(ML.delete)}
        cancelLabel={t(ML.cancel)}
        destructive
        onConfirm={() => deleteUnused.attempt()}
      />
    </>
  );
}

/** One media item: preview, facts, use, its texts per language, delete, and its audit log. */
export function MediaItemPage({ id }: { id: string }) {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const refresh = useRefreshMedia();
  const keep = useKeepMedia();
  // The file's type, size and dimensions show next to the preview; the form edits the texts.
  const fields = useMemo(() => describeEntity(Media.schema).filter((f) => !f.readOnly), []);
  const q = useQuery(mediaItemQuery(org.id, id));
  const remove = useWrite({
    run: async (m: MediaResource) => {
      await api.media.delete(m.id, { ifMatch: m.updatedAt });
      forgetAdded(org.id, [m.id]);
    },
    done: t(ML.deleted),
    invalidates: mediaKeys.removed(org.id),
    after: () => navigate({ to: `${base}/media` }),
  });
  // The first page of where it is used says whether it is (the list shares the query).
  const usage = useMediaUsage(id);
  const [confirming, setConfirming] = useState(false);
  const item = q.data;
  const title = item ? itemLabel("media", item as never, ctx.locales) : t(ML.title);
  useDocumentTitle(title);
  if (q.isLoading) return <Loading shape="form" />;
  if (!item) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const inUse = usage.data ? usage.data.pages[0]!.items.length > 0 : null;
  const preview = previewSource(item, 640);
  const details = (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_1fr]">
      <aside className="flex flex-col gap-3">
        <div className="flex items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {preview ? (
            <img
              src={preview}
              alt={pickText(item.alt, [ctx.defaultLocale]) ?? ""}
              className="max-h-80 w-full object-contain"
            />
          ) : (
            <FileText className="m-10 size-12 text-muted-foreground" aria-hidden="true" />
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          <span className="block font-mono text-xs">{item.contentType}</span>
          {[
            item.width && item.height
              ? t(ML.dimensions, { width: f.number(item.width), height: f.number(item.height) })
              : null,
            f.bytes(item.size),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm ui-link"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            {t(ML.open)}
          </a>
        ) : null}
        {inUse === null ? null : inUse ? (
          <Alert tone="info" title={t(ML.usageUsedBy)}>
            <MediaUsageList id={item.id} />
          </Alert>
        ) : (
          <Alert tone="success">{t(ML.usageUnused)}</Alert>
        )}
      </aside>
      <EntityEditor
        entityName="Media"
        schemaVersion={Media.schemaVersion}
        schema={Media.schema}
        fields={fields}
        resource={item as unknown as Resource}
        locales={ctx.locales}
        defaultLocale={ctx.defaultLocale}
        canWrite={can("media:write")}
        canTranslate={can("translations:write")}
        update={(itemId, patch, ifMatch) =>
          api.media.update(itemId, patch as never, { ifMatch }) as unknown as Promise<Resource>
        }
        reload={(itemId) => api.media.get(itemId) as unknown as Promise<Resource>}
        onSaved={(saved) => {
          const m = saved as unknown as MediaResource;
          qc.setQueryData(mediaItemQuery(org.id, m.id).queryKey, m);
          keep(m);
          void refresh();
        }}
        actions={
          can("media:write") ? (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={() => setConfirming(true)}
            >
              <Trash2 aria-hidden="true" />
              {t(ML.delete)}
            </Button>
          ) : null
        }
      />
    </div>
  );
  return (
    <>
      <PageHeader back={{ to: `${base}/media`, label: t(ML.back) }} title={title} />
      <WithAuditLog entityId={item.id}>{details}</WithAuditLog>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t(ML.deleteTitle)}
        description={t(ML.deleteBody)}
        confirmLabel={t(ML.delete)}
        cancelLabel={t(ML.cancel)}
        destructive
        onConfirm={() => remove.attempt(item)}
      >
        {inUse ? (
          <Alert tone="warning" title={t(ML.deleteInUse)}>
            <MediaUsageList id={item.id} />
          </Alert>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
