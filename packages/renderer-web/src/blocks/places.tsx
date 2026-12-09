/**
 * `places@1`: the places of the block's data query.
 *
 * - `grid`: cards with the picture on top.
 * - `list`: rows with a square picture.
 * - `map`: the queried places on the edition's map, above the rows of `list`. Each row
 *   keeps its coordinates as `data-lat` and `data-lng` and a link that opens the place on
 *   OpenStreetMap, as the place's detail page does: that list is the page without script, without
 *   WebGL, and the accessible alternative to the canvas. The map (`MapFrame`, `../map.tsx`) draws
 *   the map's scenery, its features standing for the queried places, and the other queried places
 *   with coordinates as points. Without a map in the `maps` feed, the places alone on the theme's
 *   background, framed to fit. A row on the map names its feature and gets a "Show on map"
 *   button; a name with a detail page opens it in the block's quick view.
 *
 * `groupByKind` puts them under a heading per kind (venues, stages, rooms, pitches, points of
 * interest), in that order. A name links to the place's page when the site has detail pages for
 * places, and the link covers the card.
 *
 * Promos of the `places` slot go through the list, where the core places them: before a row or
 * a card, before a kind's group when grouped. On the map variant they go through the list under
 * the map.
 *
 * A query that resolves to nothing renders nothing, the heading included.
 */
import { msg, PLACE_KINDS, placesBlock, type PlaceItem } from "@openodeon/schema";
import { findMap, MapFrame, mapCss, mapModel, ShowOnMap, type MapModel } from "../map.tsx";
import { messages as shared } from "../messages.ts";
import { groupPromo, listParts } from "../promo-view.tsx";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import {
  BlockHeading,
  cx,
  detailHref,
  markdownExcerpt,
  mediaImage,
  MediaImage,
  queryItems,
  QuickView,
} from "./helpers.tsx";
import { placesCss } from "./places.css.ts";

const KIND_LABELS = {
  venue: msg("site.block.places.kind.venue", "Venues"),
  stage: msg("site.block.places.kind.stage", "Stages"),
  room: msg("site.block.places.kind.room", "Rooms"),
  pitch: msg("site.block.places.kind.pitch", "Pitches"),
  poi: msg("site.block.places.kind.poi", "Points of interest"),
} as const;

interface Group {
  kind: string;
  label: string;
  items: PlaceItem[];
}

/** The places under each kind, kinds in the schema's order. A kind this renderer has no name for comes last, unnamed. */
function kindGroups(ctx: RenderContext, items: PlaceItem[]): Group[] {
  const order: string[] = [...PLACE_KINDS];
  const groups = new Map<string, Group>();
  for (const item of items) {
    const known = Object.hasOwn(KIND_LABELS, item.kind);
    const kind = known ? item.kind : "";
    let group = groups.get(kind);
    if (!group) {
      group = { kind, label: known ? ctx.t(KIND_LABELS[item.kind]) : "", items: [] };
      groups.set(kind, group);
    }
    group.items.push(item);
  }
  const rank = (kind: string) => (kind === "" ? order.length : order.indexOf(kind));
  return [...groups.values()].sort((a, b) => rank(a.kind) - rank(b.kind));
}

const initial = (name: string) => Array.from(name.trim())[0] ?? "";

/** Where a place is on OpenStreetMap, as on its detail page. Null without coordinates. */
function mapHref(place: PlaceItem): string | null {
  const { latitude: lat, longitude: lng } = place;
  return lat !== undefined && lng !== undefined
    ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`
    : null;
}

function Place({
  ctx,
  item,
  variant,
  level,
  model,
}: {
  ctx: RenderContext;
  item: PlaceItem;
  variant: string;
  level: "h3" | "h4";
  /** The map variant's map. */
  model: MapModel | null;
}) {
  const to = detailHref(ctx, "places", item);
  const excerpt = markdownExcerpt(item.description, 160);
  const map = variant === "map" ? mapHref(item) : null;
  const feature = model?.featureOf("place", item.id);
  const Name = level;
  return (
    <li
      class="places-item"
      data-card=""
      data-place-id={variant === "map" ? item.id : undefined}
      data-lat={map ? item.latitude : undefined}
      data-lng={map ? item.longitude : undefined}
      data-odeon-map-feature={feature}
    >
      {mediaImage(ctx, item.imageId) ? (
        <MediaImage
          ctx={ctx}
          id={item.imageId}
          class="places-image"
          {...(variant === "grid"
            ? {
                ratio: 3 / 2,
                widths: [360, 480, 720, 960],
                width: 480,
                sizes: "(min-width: 720px) 30vw, 100vw",
              }
            : {
                ratio: 1,
                widths: [96, 192, 288, 384],
                width: 192,
                sizes: "(min-width: 600px) 9rem, 6rem",
              })}
        />
      ) : (
        <span class="places-ph" aria-hidden="true">
          {initial(item.name)}
        </span>
      )}
      <div class="places-body">
        <Name class="places-name">
          {to ? (
            <a href={to} data-card-link="" data-odeon-quick={model ? "" : undefined}>
              {item.name}
            </a>
          ) : (
            item.name
          )}
        </Name>
        {excerpt ? <p class="places-excerpt">{excerpt}</p> : null}
        {map ? (
          <p class="places-map-link">
            <a href={map} rel="noopener">
              {ctx.t(shared.detailMap)}
              <span class="visually-hidden">: {item.name}</span>
            </a>
          </p>
        ) : null}
        {feature ? <ShowOnMap ctx={ctx} name={item.name} /> : null}
      </div>
    </li>
  );
}

export default defineBlockRenderer({
  definition: placesBlock,
  css: placesCss + mapCss,
  reads: ["maps", "map-features", "tags"],
  promo: ({ ctx, props }) => {
    const items = queryItems(ctx, "places", props.query, { sort: "position" });
    return props.groupByKind
      ? { slot: "places", groups: kindGroups(ctx, items).map((g) => g.items.length) }
      : { slot: "places", rows: items.length };
  },
  render: ({ ctx, block, props, variant }) => {
    const items = queryItems(ctx, "places", props.query, { sort: "position" });
    if (items.length === 0) return null;
    const model = variant === "map" ? mapModel(ctx, findMap(ctx), items) : null;
    const quick = !!model && items.some((item) => detailHref(ctx, "places", item));
    const groups: Group[] = props.groupByKind
      ? kindGroups(ctx, items)
      : [{ kind: "", label: "", items }];
    return (
      <section class={cx("band places", `places-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          {model ? <MapFrame ctx={ctx} model={model} variant="inline" /> : null}
          {groups.map((group, index) => (
            <>
              {props.groupByKind
                ? groupPromo(ctx, block.id, "places", index, items.length, items.length)
                : null}
              <div class="places-group" data-kind={group.kind || undefined}>
                {group.label ? <h3 class="places-kind">{group.label}</h3> : null}
                {(props.groupByKind
                  ? [{ promo: null, rows: group.items }]
                  : listParts(ctx, block.id, "places", group.items)
                ).map((part) => (
                  <>
                    {part.promo}
                    <ul class="places-items">
                      {part.rows.map((item) => (
                        <Place
                          ctx={ctx}
                          item={item}
                          variant={variant}
                          level={group.label ? "h4" : "h3"}
                          model={model}
                        />
                      ))}
                    </ul>
                  </>
                ))}
              </div>
            </>
          ))}
          {quick ? <QuickView ctx={ctx} /> : null}
        </div>
      </section>
    );
  },
});
