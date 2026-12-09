/**
 * A map inside a screen (`InlineMap`, `apps/ios/Sources/Map/MapBlocks.swift`), shared by the
 * `map@1` and `places@1` blocks: the website's map module draws it, with the app theme's colours,
 * into a frame of the app's shape. Where the module is not loaded, and in placeholder mode, the
 * app's flat stand-in shows instead.
 */
import type { PlaceItem } from "@openodeon/schema";
import { raw } from "hono/html";
import { dataJson } from "../head.tsx";
import { findMap, mapConfig, mapModel } from "../map.tsx";
import type { RenderContext } from "../types.ts";
import type { AppContext } from "./contract.ts";
import { Icon } from "./icons.tsx";

/** The context the website's map helpers read, over the app's palette. */
function mapContext(ctx: AppContext): RenderContext {
  return {
    ...ctx,
    snapshot: { ...ctx.snapshot, theme: { colors: ctx.tokens.colors, fonts: {} } },
  } as unknown as RenderContext;
}

/** The edition's places, in order: what a map draws as points where no feature stands for one. */
export function editionPlaces(ctx: AppContext): PlaceItem[] {
  return ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[];
}

/** Whether a map of `mapId` (the edition's when absent) over `places` has anything to draw. */
export function mapHasFeatures(
  ctx: AppContext,
  mapId: string | undefined,
  places: readonly PlaceItem[],
): boolean {
  const web = mapContext(ctx);
  const map = findMap(web, mapId);
  if (mapId && !map) return false;
  return mapModel(web, map, places).collection.features.length > 0;
}

/**
 * The map in a rounded frame `height` points tall, or filling its positioned parent (`fill`: the
 * map screen). `places` are drawn as points where the map has no feature for them; `mapId` names
 * a map, else the edition's.
 */
export function MapView({
  ctx,
  mapId,
  places,
  height,
  fill,
  label,
}: {
  ctx: AppContext;
  mapId?: string | undefined;
  places: readonly PlaceItem[];
  height?: number;
  fill?: boolean;
  label: string;
}) {
  const web = mapContext(ctx);
  const map = findMap(web, mapId);
  const module = ctx.assets.map ? `${ctx.urls.assets}${ctx.assets.map}` : undefined;
  const live = ctx.media === "live" && !!module && !(mapId && !map);
  const model = live ? mapModel(web, map, places) : null;
  return (
    <div
      class={fill ? "oa-map oa-map-fill" : "oa-map"}
      style={fill ? undefined : `block-size:${height ?? 260}px`}
      role="img"
      aria-label={label}
    >
      {model && model.collection.features.length > 0 ? (
        <div data-odeon-map="" data-odeon-map-module={module}>
          <script type="application/json" data-odeon-map-config="">
            {raw(dataJson(mapConfig(web, model, fill ? "full" : "inline")))}
          </script>
        </div>
      ) : (
        <span class="oa-map-standin">
          <Icon name="map" />
        </span>
      )}
    </div>
  );
}
