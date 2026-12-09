/**
 * The map editor's library pane: what can go on the map, and what is on it.
 *
 * - Add: the edition's places, then the items of the collections the organizer chose, those not on
 *   the map first, with a search. A row is dragged onto the map, or placed at the map's centre with
 *   its button (the keyboard's way); a row already on the map shows it there.
 * - On the map: the features in draw order, reorderable (drag, keyboard, buttons), each with its
 *   shape, its name and its state; choosing one selects it on the map.
 */
import {
  Badge,
  Button,
  Checkbox,
  Input,
  SortableList,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  cn,
  useToast,
} from "@openodeon/ui";
import { CheckCircle2, Crosshair, GripVertical, MapPinPlus, Search, Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { pickText } from "../content/context.tsx";
import { publicationState, ST } from "../content/status.tsx";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { useMapRevision } from "./context.ts";
import { useMapEditor } from "./editor-context.ts";
import { ShapeIcon, useFeatureLabel } from "./inspector.tsx";
import { DRAG_TYPE, dragPayload, sameTarget, type MapItem } from "./model.ts";
import type { MapStore } from "./store.ts";
import { MS } from "./strings.ts";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function Library({
  store,
  tab,
  onTab,
  end,
}: {
  store: MapStore;
  tab: string;
  onTab: (tab: string) => void;
  /** At the end of the tab bar: the button that folds the pane. */
  end?: ReactNode;
}) {
  const t = useT();
  useMapRevision(store);
  const count = store.features().length;
  return (
    <Tabs value={tab} onValueChange={onTab} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-end gap-1">
        <TabsList className="min-w-0 flex-1">
          <TabsTrigger value="add">{t(MS.tabAdd)}</TabsTrigger>
          <TabsTrigger value="features">
            {t(MS.tabOnMap)}
            <span className="ms-1.5 rounded-full bg-muted px-1.5 text-xs tabular-nums">
              {count}
            </span>
          </TabsTrigger>
        </TabsList>
        {end}
      </div>
      <TabsContent value="add" className="min-h-0 flex-1 overflow-y-auto pt-3">
        <AddList store={store} />
      </TabsContent>
      <TabsContent value="features" className="min-h-0 flex-1 overflow-y-auto pt-3">
        <FeatureList store={store} />
      </TabsContent>
    </Tabs>
  );
}

export function AddList({ store }: { store: MapStore }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ed = useMapEditor();
  const [query, setQuery] = useState("");
  const editable = ed.access === "edit";
  const q = fold(query.trim());
  const list = ed.library
    .filter((i) => !q || fold(i.label).includes(q))
    .map((i) => ({ item: i, on: !!store.featureOf(i.target) }));
  // Not on the map first, each group in the library's order (places by position, then items).
  const rows = [...list.filter((r) => !r.on), ...list.filter((r) => r.on)];
  return (
    <div className="flex flex-col gap-3">
      <label className="relative">
        <span className="sr-only">{t(MS.search)}</span>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(MS.search)}
          className="ps-8"
        />
      </label>
      {ed.collections.length ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">
            {t(MS.showItemsOf)}
          </legend>
          {ed.collections.map((c) => {
            const key = String(c.key);
            return (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={ed.shown.includes(key)}
                  onChange={(e) =>
                    ed.setShown(
                      e.target.checked ? [...ed.shown, key] : ed.shown.filter((k) => k !== key),
                    )
                  }
                />
                <span className="truncate">{pickText(c.name, [ed.locale, ui]) ?? key}</span>
              </label>
            );
          })}
        </fieldset>
      ) : null}
      {editable ? <p className="text-xs text-muted-foreground">{t(MS.dragHint)}</p> : null}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {q ? t(MS.noMatch, { query: query.trim() }) : t(MS.nothingToAdd)}
        </p>
      ) : (
        <ul className="-mx-1 flex flex-col" aria-label={t(MS.library)}>
          {rows.map(({ item, on }) => (
            <LibraryRow
              key={`${item.target.entity}:${item.target.id}`}
              item={item}
              on={on}
              store={store}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function LibraryRow({ item, on, store }: { item: MapItem; on: boolean; store: MapStore }) {
  const t = useT();
  const ed = useMapEditor();
  const editable = ed.access === "edit" && !on;
  const kind =
    item.target.entity === "place"
      ? t(MS.placeKind)
      : (pickText(
          ed.collections.find((c) => `collection:${String(c.key)}` === item.target.entity)?.name,
          [ed.locale],
        ) ?? item.target.entity.slice("collection:".length));
  return (
    <li
      draggable={editable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, dragPayload(item.target));
        e.dataTransfer.setData("text/plain", item.label);
        e.dataTransfer.effectAllowed = "copy";
      }}
      data-map-item={`${item.target.entity}:${item.target.id}`}
      className={cn(
        "group flex items-center gap-2 rounded-md px-1 py-1.5 hover:bg-muted/60",
        editable && "cursor-grab active:cursor-grabbing",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{item.label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {kind}
          {item.target.entity === "place" && !item.position && !on ? (
            <> · {t(MS.noCoordinates)}</>
          ) : null}
        </span>
      </span>
      {on ? (
        <>
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
          <span className="sr-only">{t(MS.onMap)}</span>
          <Tooltip content={t(MS.showOnMap, { name: item.label })}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t(MS.showOnMap, { name: item.label })}
              onClick={() => {
                const f = store.features().find((x) => sameTarget(x.target, item.target));
                if (f) ed.select(f.id, { reveal: true });
              }}
            >
              <Crosshair />
            </Button>
          </Tooltip>
        </>
      ) : ed.access === "edit" ? (
        <Tooltip content={t(MS.placeAtCenter, { name: item.label })}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t(MS.placeAtCenter, { name: item.label })}
            onClick={() => ed.place(item.target)}
          >
            <MapPinPlus />
          </Button>
        </Tooltip>
      ) : null}
    </li>
  );
}

export function FeatureList({ store }: { store: MapStore }) {
  const t = useT();
  const toast = useToast();
  const ed = useMapEditor();
  const label = useFeatureLabel();
  const features = store.features();
  const editable = ed.access === "edit";
  const drafts = features.filter((f) => f.status !== "published" && !store.isNew(f.id));
  if (!features.length) {
    return <p className="text-sm text-muted-foreground">{t(MS.featuresEmpty)}</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{t(MS.featuresHint)}</p>
      {ed.canPublish && drafts.length ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            for (const f of drafts) store.setPublished(f.id, true);
            toast({ title: t(MS.publishedDrafts, { count: drafts.length }), tone: "success" });
          }}
        >
          <Send aria-hidden="true" />
          {t(MS.publishDrafts, { count: drafts.length })}
        </Button>
      ) : null}
      <SortableList
        items={features}
        getId={(f) => f.id}
        itemLabel={(f) => label(f)}
        disabled={!editable}
        onReorder={(next) => store.reorder(next.map((f) => f.id))}
        className="-mx-1 flex flex-col"
        renderItem={({ item: f, handle }) => {
          const selected = ed.selection === f.id;
          const state = publicationState(f as never);
          return (
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-md px-1 py-1",
                selected ? "bg-primary/10 ring-1 ring-primary/40" : "hover:bg-muted/60",
              )}
              data-feature-row={f.id}
            >
              {editable ? (
                <span className="shrink-0 text-muted-foreground [&_button]:cursor-grab">
                  {handle}
                </span>
              ) : (
                <GripVertical aria-hidden="true" className="size-4 shrink-0 opacity-0" />
              )}
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => ed.select(selected ? null : f.id, { reveal: true })}
                className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 text-start text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ShapeIcon type={f.geometry.type} className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{label(f)}</span>
                {!f.target ? <span className="sr-only">{t(MS.scenery)}</span> : null}
                <Badge tone={state === "published" ? "success" : "neutral"} className="shrink-0">
                  {t(state === "published" ? ST.published : ST.draft)}
                </Badge>
              </button>
            </div>
          );
        }}
      />
    </div>
  );
}
