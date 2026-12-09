/**
 * `map@1`: a map of the edition, `mapId`'s or the edition's map (its first public one by
 * `position`), with all its public features and the edition's places with coordinates that no
 * feature stands for, as points. Without any map in the `maps` feed, those places alone on the
 * theme's background, framed to fit.
 *
 * - `inline`: the map in the page, above the list. Page scroll passes over it; zooming takes a
 *   modifier key or two fingers.
 * - `full`: a taller map that takes every gesture.
 *
 * Below the map, the same as without script: a list of what is on the map, each named feature
 * once, in draw order, whether or not the map draws its name (`showLabel`). A name links to its
 * place's detail page, or its custom item's page, when the site has them (the quick view opens it,
 * and so does a click on the feature). The list is the page without script or WebGL, and the
 * accessible alternative to the canvas. Under an `inline` map a list of more than
 * `OPEN_LIST_MAX` rows is closed under a line that opens it, so the map does not push the rest of
 * the page a screen down.
 *
 * Nothing on the map and no place with coordinates: the block renders nothing.
 */
import {
  customFeedKey,
  mapBlock,
  msg,
  presentCollectionItem,
  type PlaceItem,
} from "@openodeon/schema";
import { collectionItemHref, collectionItems, collectionSchemas } from "../collections.tsx";
import { findMap, MapFrame, mapCss, mapModel, ShowOnMap } from "../map.tsx";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, cx, detailHref, QuickView } from "./helpers.tsx";

interface Row {
  id: string;
  name: string;
  href: string | null;
}

/** Each named feature once, in draw order, with its place's or custom item's page when it has one. */
function rows(ctx: RenderContext, model: ReturnType<typeof mapModel>): Row[] {
  const seen = new Set<string>();
  const out: Row[] = [];
  let schemas: Map<string, unknown> | undefined;
  const itemHref = (entity: string, id: string): string | null => {
    const key = customFeedKey(entity);
    if (key === null) return null;
    schemas ??= collectionSchemas(ctx.data);
    const item = schemas.has(key)
      ? collectionItems(ctx.data, key).find((i) => i.id === id)
      : undefined;
    return item
      ? collectionItemHref(ctx, key, item, presentCollectionItem(schemas.get(key), item).title)
      : null;
  };
  for (const { properties: p } of model.collection.features) {
    if (seen.has(p.id) || !p.name) continue;
    seen.add(p.id);
    let href: string | null = null;
    if (p.targetEntity === "place" && p.targetId) {
      const place = ctx.data.get("places", p.targetId);
      href = place ? detailHref(ctx, "places", place) : null;
    } else if (p.targetEntity && p.targetId) {
      href = itemHref(p.targetEntity, p.targetId);
    }
    out.push({ id: p.id, name: p.name, href });
  }
  return out;
}

/** The longest list an `inline` map shows open. */
const OPEN_LIST_MAX = 8;

const messages = {
  list: msg("site.block.map.list", "Everything on the map"),
};

export const mapBlockCss = `
.map-list>summary{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-block-size:3rem;padding-inline:.25rem;font-weight:700;cursor:pointer;list-style:none;border-block-end:1px solid var(--line)}
.map-list>summary::-webkit-details-marker{display:none}
.map-list>summary:hover{color:var(--accent-text)}
.map-list-count{margin-inline:.6em auto;color:var(--muted);font-weight:500;font-variant-numeric:tabular-nums}
.map-list>summary::after{content:"";inline-size:.55em;block-size:.55em;margin-inline:.4em;border-inline-end:2px solid var(--accent-icon);border-block-end:2px solid var(--accent-icon);transform:translateY(-25%) rotate(45deg);transition:transform .2s ease-out}
.map-list[open]>summary::after{transform:translateY(15%) rotate(-135deg)}
.map-list .map-items{border-block-start:0}
.map-inline .map-frame{margin-block-end:.75rem}
.map-items{list-style:none;margin:0;padding:0;display:grid;border-block-start:1px solid var(--line)}
.map-item{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.25rem 1rem;padding-block:.7rem;padding-inline:.25rem;border-block-end:1px solid var(--line)}
.map-item-name{margin:0;font-size:1.05rem;font-weight:600}
.map-item-name a{text-decoration:none}
.map-item-name a:hover{color:var(--accent-text)}
.map-item .map-show{margin:0}
@media(min-width:720px){.map-items{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:2rem}}
`;

export default defineBlockRenderer({
  definition: mapBlock,
  css: mapCss + mapBlockCss,
  reads: ["maps", "map-features", "places", "tags"],
  render: ({ ctx, props, variant }) => {
    const map = findMap(ctx, props.mapId);
    // A map that is named and not public draws nothing; the edition's places stand in for none.
    if (props.mapId && !map) return null;
    const places = ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[];
    const model = mapModel(ctx, map, places);
    if (model.collection.features.length === 0) return null;
    const list = rows(ctx, model);
    const full = variant === "full";
    const items = (
      <ul class="map-items">
        {list.map((row) => (
          <li class="map-item" data-odeon-map-feature={row.id}>
            <p class="map-item-name">
              {row.href ? (
                <a href={row.href} data-odeon-quick="">
                  {row.name}
                </a>
              ) : (
                row.name
              )}
            </p>
            <ShowOnMap ctx={ctx} name={row.name} />
          </li>
        ))}
      </ul>
    );
    return (
      <section class={cx("band map", `map-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <MapFrame ctx={ctx} model={model} variant={full ? "full" : "inline"} />
          {!list.length ? null : !full && list.length > OPEN_LIST_MAX ? (
            <details class="map-list">
              <summary>
                {ctx.t(messages.list)}
                <span class="map-list-count">{list.length}</span>
              </summary>
              {items}
            </details>
          ) : (
            items
          )}
          {list.some((row) => row.href) ? <QuickView ctx={ctx} /> : null}
        </div>
      </section>
    );
  },
});
