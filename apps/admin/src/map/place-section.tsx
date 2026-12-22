/**
 * A place's coordinates in its form: the latitude and longitude fields with
 * a small map beside them (a click puts the place, its pin drags), on the edition's first map, and
 * "On the map": for each map of the edition, a link to the place's shape in the map editor, or one
 * that adds it there.
 */
import { mapFeatureCollection } from "@openodeon/map-style";
import { roundCoordinate, type MapPosition } from "@openodeon/schema";
import { Button } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, MapPinPlus } from "lucide-react";
import { useMemo } from "react";
import { mapChoicesQuery, placeFeaturesQuery } from "./queries.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx, useLookup } from "../content/context.tsx";
import type { Resource } from "../content/resources.ts";
import type { FieldDesc } from "../forms/describe.ts";
import { FieldRow, type CustomRow } from "../forms/schema-form.tsx";
import { useT } from "../i18n/i18n.tsx";
import type { Scene } from "./canvas/types.ts";
import {
  lacksStreets,
  mapMediaIds,
  placeItems,
  useMapColors,
  useMediaUrls,
  useStreetsSource,
} from "./data.ts";
import { frameOf } from "./geometry.ts";
import { LazyPointPicker } from "./lazy-canvas.tsx";
import { mapPath, mapsPath, useEditionBase } from "./paths.ts";
import { MS } from "./strings.ts";

export function placeCoordinatesRow(
  fields: FieldDesc[],
  locales: string[],
  locale: string,
  placeId: string | null,
): CustomRow {
  const lat = fields.find((f) => f.name === "latitude")!;
  const lng = fields.find((f) => f.name === "longitude")!;
  return {
    covers: ["latitude", "longitude"],
    render: ({ values, set, errors, disabled }) => (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-5">
          {[lat, lng].map((f) => (
            <FieldRow
              key={f.name}
              field={f}
              value={values[f.name]}
              onChange={(v) => set(f.name, v)}
              error={errors[f.name]}
              locales={locales}
              locale={locale}
              disabled={disabled}
              inRow
            />
          ))}
        </div>
        <PlacePicker
          value={
            typeof values.latitude === "number" && typeof values.longitude === "number"
              ? [values.longitude, values.latitude]
              : null
          }
          disabled={disabled}
          placeId={placeId}
          onChange={([lo, la]) => {
            set("latitude", roundCoordinate(la));
            set("longitude", roundCoordinate(lo));
          }}
        />
        {placeId ? (
          <OnTheMap
            placeId={placeId}
            located={typeof values.latitude === "number" && typeof values.longitude === "number"}
          />
        ) : null}
      </div>
    ),
  };
}

function useEditionMaps() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useQuery({
    ...mapChoicesQuery(org.id, ctx.edition?.id),
    enabled: !!ctx.edition,
    staleTime: 30_000,
  });
}

function PlacePicker({
  value,
  disabled,
  placeId,
  onChange,
}: {
  value: MapPosition | null;
  disabled: boolean;
  placeId: string | null;
  onChange: (p: MapPosition) => void;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const maps = useEditionMaps();
  const places = useLookup("place");
  const colors = useMapColors("site");
  const source = useStreetsSource();
  const map = (maps.data?.items[0] as Resource | undefined) ?? null;
  const others = useMemo(
    () => places.items.filter((p) => p.id !== placeId),
    [places.items, placeId],
  );
  // The other places, for bearings.
  const collection = useMemo(
    () => mapFeatureCollection({ map: null, places: placeItems(others, ctx.locales) }),
    [others, ctx.locales],
  );
  const media = useMediaUrls(
    mapMediaIds((map as unknown as Scene["map"] | null)?.overlays, collection),
  );
  const scene = useMemo((): Scene => {
    const m = map as unknown as Scene["map"] | null;
    return {
      colors,
      map: m
        ? {
            id: m.id,
            basemap: m.basemap,
            ...(m.bounds ? { bounds: m.bounds } : {}),
            ...(m.overlays ? { overlays: m.overlays } : {}),
            ...(m.tiles ? { tiles: m.tiles } : {}),
          }
        : { id: "", basemap: "none" },
      locale: ctx.defaultLocale,
      ...(m?.basemap === "streets" && m.tiles?.name && map?.tilesUrl
        ? { tiles: `pmtiles://${location.origin}${new URL(String(map.tilesUrl)).pathname}` }
        : {}),
      overlayUrl: media.overlay,
      iconUrl: media.icon,
      collection,
      selectedId: null,
      editing: null,
      snapTo: [],
      bounds: null,
    };
  }, [map, colors, ctx.defaultLocale, media, collection]);
  const start = useMemo(() => {
    const b =
      (map?.bounds as { west: number; south: number; east: number; north: number } | undefined) ??
      frameOf(
        others.flatMap((p) =>
          typeof p.longitude === "number" && typeof p.latitude === "number"
            ? [[p.longitude, p.latitude] as MapPosition]
            : [],
        ),
      );
    return b
      ? {
          frame: [
            [b.west, b.south],
            [b.east, b.north],
          ] as [MapPosition, MapPosition],
        }
      : {};
  }, [map, others]);
  if (maps.isLoading || places.isLoading)
    return <div className="h-56 rounded-md border bg-muted/40" />;
  return (
    <div className="flex flex-col gap-1.5">
      <LazyPointPicker
        scene={scene}
        value={value}
        onChange={onChange}
        disabled={disabled}
        label={t(MS.placePickerLabel)}
        start={start}
        className="h-56 overflow-hidden rounded-md border"
      />
      <p className="text-xs text-muted-foreground">{t(MS.placePicker)}</p>
      {/* Why the map is a plain colour, where it is looked at. */}
      {lacksStreets(map, source) ? (
        <p className="text-xs text-muted-foreground" data-testid="no-streets">
          {t(MS.streetsNoSource)}
        </p>
      ) : null}
    </div>
  );
}

function OnTheMap({ placeId, located }: { placeId: string; located: boolean }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const base = useEditionBase();
  const maps = useEditionMaps();
  const features = useQuery(placeFeaturesQuery(org.id, placeId));
  const list = (maps.data?.items ?? []) as Resource[];
  const on = new Map(
    ((features.data?.items ?? []) as Resource[]).map((f) => [String(f.mapId), f.id] as const),
  );
  return (
    <section className="flex flex-col gap-2 rounded-md border p-3" aria-labelledby="place-on-map">
      <h3 id="place-on-map" className="text-sm font-medium">
        {t(MS.placeOnMap)}
      </h3>
      {list.length === 0 && !maps.isLoading ? (
        <p className="text-sm text-muted-foreground">
          <Link to={mapsPath(base)} className="underline-offset-4 hover:underline">
            {t(MS.placeNoMap)}
          </Link>
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {list.map((m) => {
            const name = pickText(m.name, ctx.locales) ?? t(MS.untitled);
            const feature = on.get(m.id);
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
                {feature ? (
                  <Button asChild variant="outline" size="sm">
                    <Link to={mapPath(base, m.id)} search={{ feature } as never}>
                      <ExternalLink aria-hidden="true" />
                      {t(MS.placeOpen, { map: name })}
                    </Link>
                  </Button>
                ) : (
                  <>
                    <Button asChild variant="outline" size="sm">
                      <Link to={mapPath(base, m.id)} search={{ add: `place:${placeId}` } as never}>
                        <MapPinPlus aria-hidden="true" />
                        {t(MS.placeAdd, { map: name })}
                      </Link>
                    </Button>
                    {located && m === list[0] ? (
                      <span className="text-xs text-muted-foreground">
                        {t(MS.placeShown, { map: name })}
                      </span>
                    ) : null}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
