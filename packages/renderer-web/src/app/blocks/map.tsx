/**
 * `map@1` in the app (`MapBlockView`, `InlineMap`, `Map/MapBlocks.swift`): the heading and the
 * map in a rounded frame, 260 points tall, or 420 for `full`. The block always shows, as in the
 * app: a map without features is its frame on the theme's fill.
 *
 * A screen whose only block is a `full` map is the map screen (`MapScreen`, `Map/MapScreen.swift`):
 * the map filling the screen, the round "Show my position" button at its top trailing corner and
 * the sheet at its collapsed height (`MapSheet`): the grabber, the search field and, when the
 * places on the map hold two or more tags of one kind, chips for them. "No map yet" shows over a
 * map with nothing to draw. The frame draws the button, the field and the chips; they do nothing.
 * Not drawn: the sheet's other heights with the list of features, the chosen feature's card
 * (`MapItemCard`), the compass and the attribution line.
 */
import { mapBlock, msg, type PlaceItem, type TagItem } from "@openodeon/schema";
import { findMap, mapModel } from "../../map.tsx";
import type { RenderContext } from "../../types.ts";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha, SUBTLE_FILL } from "../css.ts";
import { editionPlaces, mapHasFeatures, MapView } from "../map.tsx";
import {
  Chips,
  EmptyState,
  Heading,
  Icon,
  pickedFilter,
  sp,
  Svg,
  text,
  type FilterOption,
} from "../ui.tsx";

const messages = {
  seeOnMap: msg("app.map.seeOnMap", "See on map"),
  empty: msg("app.map.empty", "No map yet"),
  locate: msg("app.map.locate", "Show my position"),
  search: msg("app.map.search", "Search the map"),
  all: msg("app.map.all", "All"),
  tags: msg("app.filter.tags", "Filter"),
};

/** The name of the map drawn, when it has one: what the map is called for assistive technology. */
function mapName(ctx: AppContext, mapId: string | undefined): string | undefined {
  return findMap(ctx as unknown as RenderContext, mapId)?.name || undefined;
}

/**
 * The sheet's chips (`MapBrowse.chipKind`, `MapBrowse.chips`): the tags of the kind most places
 * on the map are tagged with, the first kind in the tags' order on a tie, in the tags' order.
 */
function sheetChips(
  ctx: AppContext,
  mapId: string | undefined,
  places: readonly PlaceItem[],
): FilterOption[] {
  const web = ctx as unknown as RenderContext;
  const map = findMap(web, mapId);
  if (mapId && !map) return [];
  const seen = new Set<string>();
  const entries: string[][] = [];
  for (const { properties: p } of mapModel(web, map, places).collection.features) {
    if (seen.has(p.id) || !p.name) continue;
    seen.add(p.id);
    const place =
      p.targetEntity === "place" && p.targetId ? ctx.data.get("places", p.targetId) : undefined;
    entries.push(place?.tagIds ?? []);
  }
  const tags = ctx.data.query({ source: "tags", sort: "position" }) as TagItem[];
  const byId = new Map(tags.map((t) => [t.id, t]));
  const count = new Map<string, number>();
  for (const ids of entries) {
    for (const kind of new Set(ids.flatMap((id) => byId.get(id)?.kind ?? []))) {
      count.set(kind, (count.get(kind) ?? 0) + 1);
    }
  }
  const best = Math.max(0, ...count.values());
  const kind = tags.map((t) => t.kind).find((k) => count.get(k) === best);
  if (!kind) return [];
  const used = new Set(entries.flat());
  return tags
    .filter((t) => t.kind === kind && used.has(t.id))
    .map((t) => ({ value: t.id, label: t.name }));
}

const css = `
.oa-mapblock{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-mapscreen{position:fixed;inset-inline:0;inset-block:var(--safe-top) 0;overflow:hidden;background:var(--bg)}
.oa-mapscreen>.oa-map-fill{position:absolute;inset:0;margin:0;border-radius:0;box-shadow:none}
.oa-mapscreen-empty{position:absolute;inset:0;display:grid;align-content:center;padding-block-end:120px}
.oa-mapscreen-control{position:absolute;inset-block-start:8px;inset-inline-end:12px;display:grid;place-items:center;inline-size:44px;block-size:44px;border-radius:50%;font-size:18px;color:rgb(0 0 0/.8);background:rgb(250 250 250/.82);-webkit-backdrop-filter:blur(20px) saturate(1.8);backdrop-filter:blur(20px) saturate(1.8);box-shadow:0 2px 12px rgb(0 0 0/.15)}
.oa-mapscreen-sheet{position:absolute;inset-inline:0;inset-block-end:0;display:flex;flex-direction:column;block-size:calc(88px + var(--safe-bottom));background:var(--surface);border-start-start-radius:22px;border-start-end-radius:22px;box-shadow:0 -2px 32px rgb(0 0 0/.18)}
.oa-mapscreen-sheet-chips{block-size:calc(132px + var(--safe-bottom))}
/* The map's own corner controls (the scale, the attribution) stay above the sheet. */
.oa-mapscreen .maplibregl-ctrl-bottom-left,.oa-mapscreen .maplibregl-ctrl-bottom-right{inset-block-end:calc(88px + var(--safe-bottom))}
.oa-mapscreen:has(.oa-mapscreen-sheet-chips) :is(.maplibregl-ctrl-bottom-left,.maplibregl-ctrl-bottom-right){inset-block-end:calc(132px + var(--safe-bottom))}
.oa-mapscreen-grabber{display:grid;place-items:center;min-block-size:20px;flex:none}
.oa-mapscreen-grabber::before{content:"";inline-size:38px;block-size:5px;border-radius:999px;background:${alpha("var(--muted)", 40)}}
.oa-mapscreen-browse{display:flex;flex-direction:column;gap:10px}
.oa-mapscreen-search{display:flex;align-items:center;gap:8px;block-size:44px;margin-inline:16px;padding-inline:14px;border-radius:999px;background:${SUBTLE_FILL};${text("body")};color:${alpha("var(--text)", 26)}}
.oa-mapscreen-search>svg{font-size:19px;color:var(--muted)}
`;

export default defineAppBlock({
  definition: mapBlock,
  css,
  reads: ["maps", "map-features", "places", "tags"],
  render: ({ ctx, props, variant }) => (
    <section class="oa-mapblock">
      <Heading text={props.heading} />
      <MapView
        ctx={ctx}
        mapId={props.mapId}
        places={editionPlaces(ctx)}
        height={variant === "full" ? 420 : 260}
        label={mapName(ctx, props.mapId) ?? ctx.t(messages.seeOnMap)}
      />
    </section>
  ),
  screen: ({ ctx, props, variant }) => {
    if (variant !== "full") return null;
    const places = editionPlaces(ctx);
    const chips = sheetChips(ctx, props.mapId, places);
    const hasChips = chips.length > 1;
    return (
      <section class="oa-mapscreen">
        <MapView
          ctx={ctx}
          mapId={props.mapId}
          places={places}
          fill
          label={mapName(ctx, props.mapId) ?? ctx.screen?.title ?? ""}
        />
        {mapHasFeatures(ctx, props.mapId, places) ? null : (
          <div class="oa-mapscreen-empty">
            <EmptyState icon="map" title={ctx.t(messages.empty)} />
          </div>
        )}
        <span class="oa-mapscreen-control" role="button" aria-label={ctx.t(messages.locate)}>
          <Svg d="M3 11 22 2l-9 19-2-8-8-2Z" />
        </span>
        <div
          class={hasChips ? "oa-mapscreen-sheet oa-mapscreen-sheet-chips" : "oa-mapscreen-sheet"}
        >
          <span class="oa-mapscreen-grabber" aria-hidden="true" />
          <div class="oa-mapscreen-browse">
            <div class="oa-mapscreen-search" role="search">
              <Icon name="magnifyingglass" />
              <span>{ctx.t(messages.search)}</span>
            </div>
            <Chips
              ctx={ctx}
              param="tag"
              label={ctx.t(messages.tags)}
              options={chips}
              picked={pickedFilter(ctx, "tag", chips)}
              allLabel={ctx.t(messages.all)}
            />
          </div>
        </div>
      </section>
    );
  },
});
