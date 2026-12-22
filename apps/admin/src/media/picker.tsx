/**
 * The list a form's media field picks from: the organization's library newest first, so a file
 * just uploaded is at the top, with the server's text search (`q`) and the library's type
 * filter. It loads a page at a time: the library is shared by every event and grows large, which
 * the picker says, and inside an event it narrows to the media that event uses (`scope.tsx`).
 */
import { msg } from "@openodeon/i18n";
import type { MediaResource } from "@openodeon/sdk";
import { Button, Input, Select } from "@openodeon/ui";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useOrg } from "../auth/session.tsx";
import { itemLabel, useOptionalEventCtx } from "../content/context.tsx";
import { useKeepMedia } from "./by-id.ts";
import { mediaPickerQuery } from "./queries.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useDebounced } from "../lists/debounce.ts";
import { fileDescription, matchesType, type MediaTypeFilter } from "./label.ts";
import { MediaThumb } from "./parts.tsx";
import { addedThisSession, MediaScopeToggle, MS, useMediaScope } from "./scope.tsx";
import { Loading } from "../shell/page.tsx";

const MP = {
  search: msg("admin.media.picker.search", "Search alternative text or credit"),
  type: msg("admin.media.filter.type", "Type"),
  allTypes: msg("admin.media.filter.all", "All types"),
  images: msg("admin.media.filter.images", "Images"),
  documents: msg("admin.media.filter.documents", "PDF documents"),
  videos: msg("admin.media.filter.videos", "Videos"),
  empty: msg("admin.form.media.empty_library", "The library is empty. Upload a file above."),
  noSearchMatch: msg("admin.list.no_search_match", "Nothing matches “{query}”."),
  noMatch: msg("admin.media.no_match", "No loaded item matches."),
  loadMore: msg("admin.list.load_more", "Load more"),
  shown: msg("admin.list.shown", "{count, plural, one {# item shown} other {# items shown}}"),
};

/** How many items each page of the picker loads. */
const PAGE = 24;
/** How many items a type filter loads on its own while looking for matches. */
const AUTO_LOAD_MAX = 500;

export function MediaPicker({
  selectedId,
  locales,
  onPick,
  accept,
}: {
  /** The content types the field takes: items of another type are not offered. */
  accept?: readonly string[];
  selectedId: string | null;
  /** The content locales, for the items' names. */
  locales: readonly string[];
  onPick: (m: MediaResource) => void;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const keep = useKeepMedia();
  // Outside an event (none of today's forms) there is nothing to narrow to.
  const eventId = useOptionalEventCtx()?.event.id;
  const [chosen, setScope] = useMediaScope();
  const scope = eventId ? chosen : "all";
  const [query, setQuery] = useState("");
  const [type, setType] = useState<MediaTypeFilter>("");
  const search = useDebounced(query.trim());
  const list = useInfiniteQuery({
    // Under the media key, so an upload or a delete refreshes it with the rest of the library.
    ...mediaPickerQuery(org.id, scope === "event" ? eventId : undefined, search, PAGE),
    // While a new search loads, the previous results stay instead of a spinner.
    placeholderData: keepPreviousData,
  });
  const fetched = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  // A file added in this session is used by nothing until the item being edited is saved: in the
  // event's scope it is listed first all the same (everything already has it at the top).
  const recent = addedThisSession(org.id);
  const loaded = useMemo(() => {
    if (scope !== "event" || !recent.length) return fetched;
    const have = new Set(fetched.map((m) => m.id));
    const words = search.toLocaleLowerCase();
    const text = (m: MediaResource) =>
      [...Object.values(m.alt ?? {}), ...Object.values(m.credit ?? {})]
        .join(" ")
        .toLocaleLowerCase();
    return [
      ...recent.filter((m) => !have.has(m.id) && (!words || text(m).includes(words))),
      ...fetched,
    ];
  }, [fetched, recent, scope, search]);
  const shown = useMemo(
    () =>
      loaded.filter((m) =>
        accept ? accept.includes(String(m.contentType)) : matchesType(m, type),
      ),
    [loaded, type, accept],
  );
  // The server has no filter by type: the picker filters what it loaded, and loads further pages
  // by itself until a page's worth matches, so the few PDF files among many images are found
  // without pressing "Load more" again and again. Past AUTO_LOAD_MAX items the button remains.
  const { hasNextPage, isFetching, fetchNextPage } = list;
  useEffect(() => {
    if (
      (type || accept) &&
      shown.length < PAGE &&
      loaded.length < AUTO_LOAD_MAX &&
      hasNextPage &&
      !isFetching
    )
      void fetchNextPage();
  }, [type, accept, shown.length, loaded.length, hasNextPage, isFetching, fetchNextPage]);
  const facts = (m: MediaResource, named: boolean) =>
    [named ? fileDescription(m) : null, f.bytes(m.size)].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="media-picker-shared">
        {t(MS.shared)}
      </p>
      {eventId ? (
        <MediaScopeToggle
          value={scope}
          onChange={setScope}
          className="self-start rounded-[1.125rem] bg-muted p-0.5"
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-48 flex-1">
          <span className="sr-only">{t(MP.search)}</span>
          <Search
            className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(MP.search)}
            className="ps-8"
          />
        </label>
        {accept ? null : (
          <Select
            aria-label={t(MP.type)}
            value={type}
            onChange={(e) => setType(e.target.value as MediaTypeFilter)}
            className="w-auto min-w-40"
          >
            <option value="">{t(MP.allTypes)}</option>
            <option value="images">{t(MP.images)}</option>
            <option value="documents">{t(MP.documents)}</option>
            <option value="videos">{t(MP.videos)}</option>
          </Select>
        )}
      </div>
      {list.isLoading || (shown.length === 0 && list.isFetchingNextPage) ? (
        <Loading shape="table" count={4} thumbnail />
      ) : shown.length === 0 && !list.hasNextPage ? (
        <p className="text-sm text-muted-foreground" role="status">
          {search
            ? t(MP.noSearchMatch, { query: search })
            : loaded.length
              ? t(MP.noMatch)
              : scope === "event"
                ? t(MS.noneInEvent)
                : t(MP.empty)}
        </p>
      ) : (
        // The list scrolls on its own, so the search and the upload stay in reach on a phone.
        <div className="-mx-1 flex max-h-[45vh] flex-col gap-2 overflow-y-auto px-1 py-1">
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="media-picker-list">
            {shown.map((m) => {
              const label = itemLabel("media", m as never, locales);
              const named = label !== fileDescription(m);
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    aria-pressed={m.id === selectedId}
                    onClick={() => {
                      keep(m);
                      onPick(m);
                    }}
                    className="flex h-full w-full items-center gap-2 rounded-md border p-2 text-start text-sm hover:bg-muted aria-pressed:border-primary aria-pressed:bg-accent"
                  >
                    <MediaThumb media={m} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="line-clamp-2 break-words">{label}</span>
                      <span className="text-xs text-muted-foreground">
                        {facts(m, named)}
                        {" · "}
                        <time dateTime={m.createdAt} title={f.dateTime(m.createdAt)}>
                          {f.relative(m.createdAt)}
                        </time>
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span role="status">{t(MP.shown, { count: shown.length })}</span>
            {list.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void list.fetchNextPage()}
                disabled={list.isFetchingNextPage}
              >
                {t(MP.loadMore)}
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
