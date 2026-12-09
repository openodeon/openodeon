/**
 * The map's own settings in the inspector, when no shape is selected: its
 * name and venue, the background, the area (drawn as a rectangle, with its size against the 20 km
 * limit), the opening view ("use this view"), the streets' state with what to do about it, the
 * plans, and deleting the map with its shapes.
 */
import { EventMap, mapBoundsSchema, type MapBounds } from "@openodeon/schema";
import { MAP_ATTRIBUTION_DEFAULT, mapCameraView } from "@openodeon/map-style";
import { Alert, Button, ConfirmDialog, Field, Select, Spinner, useToast } from "@openodeon/ui";
import { useNavigate } from "@tanstack/react-router";
import { Crosshair, Eye, RefreshCw, SquareDashed, Trash2 } from "lucide-react";
import { useState, type RefObject } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { ST } from "../content/status.tsx";
import { EditorFieldRow } from "../editor/widgets/field-row.tsx";
import { describeEntity } from "../forms/describe.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { codeMessage, errorMessage, LIMIT_REACHED } from "../i18n/errors.ts";
import { useStreetsSource } from "./data.ts";
import { useMapEditor } from "./editor-context.ts";
import { boundsSizeKm } from "./geometry.ts";
import type { MapValue } from "./model.ts";
import { Plans } from "./overlays.tsx";
import { mapsPath, useEditionBase } from "./paths.ts";
import type { MapStore } from "./store.ts";
import { MS } from "./strings.ts";

const mapFields = describeEntity(EventMap.schema);
const nameField = mapFields.find((f) => f.name === "name")!;
const placeField = mapFields.find((f) => f.name === "placeId")!;
const basemapField = mapFields.find((f) => f.name === "basemap")!;

const SECTION = "flex min-w-0 flex-col gap-3 border-t pt-4";
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * The `view` "Use this view" saves: what the canvas shows looking straight down, inside the map's
 * area when it has one. Null when that is not a valid area (wider than 20 km with no area).
 */
function viewOf(
  camera: { center: [number, number]; zoom: number; bearing: number },
  size: { width: number; height: number },
  bounds: MapBounds | undefined,
): MapBounds | null {
  let v = mapCameraView(camera, size);
  if (bounds) {
    const clipped = {
      west: Math.max(v.west, bounds.west),
      south: Math.max(v.south, bounds.south),
      east: Math.min(v.east, bounds.east),
      north: Math.min(v.north, bounds.north),
    };
    v = clipped.west < clipped.east && clipped.south < clipped.north ? clipped : bounds;
  }
  return mapBoundsSchema.safeParse(v).success ? v : null;
}

export function MapSettings({
  store,
  headingRef,
}: {
  store: MapStore;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useT();
  const ed = useMapEditor();
  const map = store.map();
  if (!map) return null;
  const editable = ed.access === "edit";
  const set = (patch: Record<string, unknown>) => store.updateMap(patch);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t(MS.mapSettings)}
        </h2>
        <p className="text-xs text-muted-foreground">{t(MS.mapSettingsHelp)}</p>
      </div>
      <EditorFieldRow
        field={nameField}
        value={map.name}
        disabled={ed.access === "read"}
        onChange={(v) => v && set({ name: v })}
      />
      <EditorFieldRow
        field={placeField}
        value={map.placeId}
        disabled={!editable}
        onChange={(v) => set({ placeId: v ?? null })}
      />
      <Area map={map} editable={editable} set={set} />
      <View map={map} editable={editable} set={set} />
      <Streets map={map} store={store} editable={editable} set={set} />
      <Plans store={store} />
      {editable ? <DeleteMap store={store} map={map} /> : null}
    </div>
  );
}

function Area({
  map,
  editable,
  set,
}: {
  map: MapValue;
  editable: boolean;
  set: (patch: Record<string, unknown>) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const ed = useMapEditor();
  const b = map.bounds;
  const size = b ? boundsSizeKm(b) : null;
  const drawing = ed.tool === "bounds";
  return (
    <div className={SECTION}>
      <Field label={t(MS.area)} help={t(MS.areaHelp)} group>
        <div className="flex flex-col gap-2">
          <p className="text-sm tabular-nums">
            {size
              ? t(MS.areaSize, {
                  width: fmt.number(round(size.width, 2)),
                  height: fmt.number(round(size.height, 2)),
                })
              : t(MS.areaNone)}
          </p>
          {editable ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant={drawing ? "secondary" : "outline"}
                size="sm"
                aria-pressed={drawing}
                onClick={() => ed.setTool(drawing ? "select" : "bounds")}
              >
                <SquareDashed aria-hidden="true" />
                {t(b ? MS.redrawArea : MS.drawArea)}
              </Button>
              {b ? (
                <Button variant="ghost" size="sm" onClick={() => set({ bounds: null })}>
                  {t(MS.clearArea)}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Field>
    </div>
  );
}

function View({
  map,
  editable,
  set,
}: {
  map: MapValue;
  editable: boolean;
  set: (patch: Record<string, unknown>) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const ed = useMapEditor();
  const has = map.center !== undefined && map.zoom !== undefined;
  return (
    <div className={SECTION}>
      <Field label={t(MS.view)} help={t(MS.viewHelp)} group>
        <div className="flex flex-col gap-2">
          <p className="text-sm tabular-nums">
            {has
              ? t(MS.viewSaved, {
                  zoom: fmt.number(round(map.zoom!, 1)),
                  bearing: fmt.number(Math.round(map.bearing ?? 0)),
                  pitch: fmt.number(Math.round(map.pitch ?? 0)),
                })
              : t(MS.viewNone)}
          </p>
          <div className="flex flex-wrap gap-2">
            {editable ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const canvas = ed.canvas();
                  const c = canvas?.camera();
                  if (!canvas || !c) return;
                  const bearing = round(((c.bearing % 360) + 360) % 360, 1);
                  set({
                    center: { latitude: round(c.center[1], 7), longitude: round(c.center[0], 7) },
                    zoom: round(c.zoom, 2),
                    bearing: bearing >= 360 ? 0 : bearing,
                    pitch: round(c.pitch, 1),
                    // What every screen fits when the map opens, wide or narrow.
                    view: viewOf(c, canvas.size(), map.bounds),
                  });
                  ed.announce(t(MS.viewUsed));
                }}
              >
                <Crosshair aria-hidden="true" />
                {t(MS.useView)}
              </Button>
            ) : null}
            {has ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  ed.canvas()?.setCamera({
                    center: [map.center!.longitude, map.center!.latitude],
                    zoom: map.zoom!,
                    bearing: map.bearing ?? 0,
                    pitch: map.pitch ?? 0,
                  })
                }
              >
                <Eye aria-hidden="true" />
                {t(MS.goToView)}
              </Button>
            ) : null}
          </div>
        </div>
      </Field>
    </div>
  );
}

function Streets({
  map,
  store,
  editable,
  set,
}: {
  map: MapValue;
  store: MapStore;
  editable: boolean;
  set: (patch: Record<string, unknown>) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const source = useStreetsSource();
  const tiles = map.tiles;
  const streets = map.basemap === "streets";
  let note: { tone: "info" | "warning" | "danger" | "success"; text: string } | null = null;
  if (!streets) note = { tone: "info", text: t(MS.streetsOff) };
  else if (!source && !tiles?.name) note = { tone: "warning", text: t(MS.streetsNoSource) };
  else if (!map.bounds) note = { tone: "info", text: t(MS.streetsNoArea) };
  else if (tiles?.state === "building") note = { tone: "info", text: t(MS.streetsBuilding) };
  else if (tiles?.state === "failed")
    note = {
      tone: "danger",
      text: t(MS.streetsFailed, {
        // The new tile file would take the organization past its storage limit.
        reason:
          tiles.code === "limit_reached"
            ? t(LIMIT_REACHED.storage_bytes!)
            : codeMessage(t, tiles.code ?? "internal"),
      }),
    };
  else if (tiles?.state === "ready")
    note = { tone: "success", text: t(MS.streetsReady, { size: fmt.bytes(tiles.size ?? 0) }) };
  else note = { tone: "info", text: t(MS.streetsNone) };
  const rebuilding = useWrite({
    run: async () => {
      await store.flush();
      store.takeMap((await api.maps.rebuildTiles(map.id)) as MapValue);
    },
    done: t(MS.rebuilding),
  });
  const busy = rebuilding.isPending;
  const rebuild = () => rebuilding.mutate();
  return (
    <div className={SECTION}>
      <Field label={t(MS.background)}>
        <Select
          value={map.basemap}
          disabled={!editable}
          onChange={(e) => set({ basemap: e.target.value })}
          className="max-w-xs"
        >
          {(basemapField.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {"text" in o.label ? o.label.text : t(o.label)}
            </option>
          ))}
        </Select>
      </Field>
      {note ? (
        <Alert tone={note.tone}>
          <span className="flex items-center gap-2" data-tiles-state={tiles?.state ?? "none"}>
            {tiles?.state === "building" && streets ? <Spinner /> : null}
            {note.text}
          </span>
        </Alert>
      ) : null}
      {streets && source && map.bounds && editable && tiles?.state !== "building" ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={busy}
          onClick={() => void rebuild()}
        >
          <RefreshCw aria-hidden="true" />
          {t(MS.rebuild)}
        </Button>
      ) : null}
      {streets && tiles?.name ? (
        <p className="text-xs text-muted-foreground">
          {t(MS.attribution, { attribution: tiles.attribution || MAP_ATTRIBUTION_DEFAULT })}
        </p>
      ) : null}
    </div>
  );
}

function DeleteMap({ store, map }: { store: MapStore; map: MapValue }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const base = useEditionBase();
  const ed = useMapEditor();
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const count = store.features().length;
  const name = ed.locale
    ? ((map.name as Record<string, string>)[ed.locale] ?? Object.values(map.name)[0] ?? "")
    : "";
  const run = async () => {
    try {
      await store.flush();
      // The API keeps a map with shapes (`map_not_empty`): its shapes go first, one by one.
      const ids = store
        .features()
        .filter((f) => !store.isNew(f.id))
        .map((f) => f.id);
      setProgress({ done: 0, total: ids.length });
      let done = 0;
      for (const id of ids) {
        await api.mapFeatures.delete(id).catch((err: unknown) => {
          if ((err as { code?: string }).code !== "not_found") throw err;
        });
        setProgress({ done: ++done, total: ids.length });
      }
      await api.maps.delete(map.id);
      store.dispose();
      toast({ title: t(MS.deleted), tone: "success" });
      await navigate({ to: mapsPath(base) });
    } catch (err) {
      toast({ title: errorMessage(t, err), tone: "danger" });
      setProgress(null);
    }
  };
  return (
    <div className={SECTION}>
      <Button
        variant="ghost"
        size="sm"
        className="self-start text-destructive hover:text-destructive"
        onClick={() => setOpen(true)}
      >
        <Trash2 aria-hidden="true" />
        {t(MS.deleteMap)}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t(MS.deleteTitle, { name })}
        description={t(MS.deleteBody)}
        destructive
        confirmLabel={count ? t(MS.deleteGoShapes, { count }) : t(MS.deleteGo)}
        cancelLabel={t(ST.cancel)}
        onConfirm={run}
      >
        {count ? <p className="text-sm">{t(MS.deleteWithShapes, { count })}</p> : null}
        {progress ? (
          <p className="text-sm text-muted-foreground" role="status">
            {t(MS.deleting, { done: progress.done, total: progress.total })}
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
