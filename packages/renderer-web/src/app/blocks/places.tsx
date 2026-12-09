/**
 * `places@1` in the app (`PlacesBlockView`, `PlacesBlock.swift`): the places of the block's query
 * as cards two to a row (`grid`, `PlaceCard`), as rows in one card (`list`, `PlaceRow`), or as a
 * map with the rows under it (`map`, `PlacesMap`: drawn when a place has coordinates).
 * `groupByKind` puts them under a heading per kind, in the schema's order. A place opens a detail
 * screen in the app: here it is drawn and leads nowhere.
 *
 * Promos of the `places` slot go through the list, as on the website: before a card or a row,
 * before a kind's group when grouped, under the map on the map variant.
 */
import { msg, placesBlock, type PlaceItem } from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import { MapView } from "../map.tsx";
import { appGroupPromo, appListParts } from "../promo.tsx";
import {
  Card,
  GroupHeading,
  Heading,
  markdownPlain,
  MediaFill,
  queryItems,
  RowChevron,
  sp,
  Svg,
  text,
} from "../ui.tsx";

const messages = {
  venue: msg("app.places.kind.venue", "Venues"),
  stage: msg("app.places.kind.stage", "Stages"),
  room: msg("app.places.kind.room", "Rooms"),
  pitch: msg("app.places.kind.pitch", "Pitches"),
  poi: msg("app.places.kind.poi", "Points of interest"),
  seeOnMap: msg("app.map.seeOnMap", "See on map"),
} as const;

const KINDS = ["venue", "stage", "room", "pitch", "poi"] as const;

interface Group {
  key: string;
  label: string;
  items: PlaceItem[];
}

/** The places under each kind, in the schema's order; a kind without a name comes last. */
function groupsOf(ctx: AppContext, places: PlaceItem[], byKind: boolean | undefined): Group[] {
  if (!byKind) return [{ key: "", label: "", items: places }];
  const known: readonly string[] = KINDS;
  const groups: Group[] = KINDS.map((k) => ({
    key: k,
    label: ctx.t(messages[k]),
    items: places.filter((p) => p.kind === k),
  }));
  groups.push({
    key: "other",
    label: ctx.t(messages.poi),
    items: places.filter((p) => !known.includes(p.kind)),
  });
  return groups.filter((g) => g.items.length > 0);
}

/** A pin with a round head (`mappin`), standing in a ring on a card (`mappin.and.ellipse`). */
function Pin({ ring }: { ring?: boolean }) {
  return (
    <Svg class="oa-places-pin">
      <circle cx="12" cy={ring ? 5.5 : 6.5} r="3" fill="currentColor" />
      <path d={ring ? "M12 8.5v10" : "M12 9.5v11"} />
      {ring ? (
        <path d="M8.5 15.6C5.8 16.1 4 17.1 4 18.3c0 1.7 3.6 3 8 3s8-1.3 8-3c0-1.2-1.8-2.2-4.5-2.7" />
      ) : null}
    </Svg>
  );
}

function PlaceCard({ ctx, place }: { ctx: AppContext; place: PlaceItem }) {
  const excerpt = markdownPlain(place.description, 80);
  return (
    <li>
      <Card class="oa-places-card">
        <MediaFill
          ctx={ctx}
          id={place.imageId}
          seed={place.id}
          class="oa-places-image"
          widths={[240, 480, 720]}
          sizes="50vw"
        >
          <span class="oa-places-glyph">
            <Pin ring />
          </span>
        </MediaFill>
        <span class="oa-places-card-texts">
          <span class="oa-places-card-name">{place.name}</span>
          {excerpt ? <span class="oa-places-card-excerpt">{excerpt}</span> : null}
        </span>
      </Card>
    </li>
  );
}

function PlaceRow({ ctx, place }: { ctx: AppContext; place: PlaceItem }) {
  const excerpt = markdownPlain(place.description, 90);
  return (
    <li class="oa-places-row">
      <MediaFill
        ctx={ctx}
        id={place.imageId}
        seed={place.id}
        class="oa-places-thumb"
        widths={[96, 192]}
        sizes="48px"
      >
        <span class="oa-places-glyph">
          <Pin />
        </span>
      </MediaFill>
      <span class="oa-places-row-texts">
        <span class="oa-places-row-name">{place.name}</span>
        {excerpt ? <span class="oa-places-row-excerpt">{excerpt}</span> : null}
      </span>
      <RowChevron />
    </li>
  );
}

const css = `
.oa-places{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-places-groups{display:flex;flex-direction:column;gap:${sp(18)}}
.oa-places-group{display:flex;flex-direction:column;gap:8px}
.oa-places-group>.oa-group-heading{padding-inline:calc(var(--inset) + 4px);line-height:18px}
.oa-places-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start;padding-inline:var(--inset)}
.oa-places-card{display:flex;flex-direction:column;overflow:hidden}
.oa-places-image{aspect-ratio:4/3}
.oa-places-glyph{position:absolute;inset:0;display:grid;place-items:center;color:#fff}
.oa-places-image .oa-places-glyph{font-size:34px;color:rgb(255 255 255/.9)}
.oa-places-thumb .oa-places-glyph{font-size:20px}
.oa-places-card-texts{display:flex;flex-direction:column;gap:2px;padding:10px}
.oa-places-card-name{${text("headline")};color:var(--text);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-places-card-excerpt{${text("footnote")};color:var(--muted);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-places-rows{margin-inline:var(--inset)}
.oa-places-row{position:relative;display:flex;align-items:center;gap:14px;padding:10px 14px}
.oa-places-row+.oa-places-row{border-block-start:1px solid transparent}
.oa-places-row+.oa-places-row::before{content:"";position:absolute;inset-block-start:-1px;inset-inline:76px 0;block-size:1px;background:${alpha("var(--border)", 80)}}
.oa-places-thumb{inline-size:48px;block-size:48px;flex:none;border-radius:var(--radius-small)}
.oa-places-row-texts{display:flex;flex-direction:column;gap:2px;flex:1;min-inline-size:0}
.oa-places-row>.oa-row-chevron{font-size:20px;margin-inline:-7px}
.oa-places-row-name{${text("body", "semibold")};color:var(--text)}
.oa-places-row-excerpt{${text("subheadline")};color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

export default defineAppBlock({
  definition: placesBlock,
  css,
  reads: ["maps", "map-features", "tags"],
  promo: ({ ctx, props }) => {
    const places = queryItems(ctx, "places", props.query, { sort: "position" });
    return props.groupByKind
      ? { slot: "places", groups: groupsOf(ctx, places, true).map((g) => g.items.length) }
      : { slot: "places", rows: places.length };
  },
  render: ({ ctx, block, props, variant }) => {
    const places = queryItems(ctx, "places", props.query, { sort: "position" });
    if (places.length === 0) return null;
    const mapped =
      variant === "map" &&
      places.some((p) => p.latitude !== undefined && p.longitude !== undefined);
    return (
      <section class="oa-places">
        <Heading text={props.heading} />
        {mapped ? (
          <MapView ctx={ctx} places={places} height={260} label={ctx.t(messages.seeOnMap)} />
        ) : null}
        <div class="oa-places-groups">
          {groupsOf(ctx, places, props.groupByKind).map((g, index) => (
            <>
              {props.groupByKind ? appGroupPromo(ctx, block.id, "places", index) : null}
              <div class="oa-places-group">
                {g.label ? <GroupHeading text={g.label} /> : null}
                {(props.groupByKind
                  ? [{ promo: null, rows: g.items }]
                  : appListParts(ctx, block.id, "places", g.items)
                ).map((part) => (
                  <>
                    {part.promo}
                    {variant === "grid" ? (
                      <ul class="oa-places-grid">
                        {part.rows.map((p) => (
                          <PlaceCard ctx={ctx} place={p} />
                        ))}
                      </ul>
                    ) : (
                      <Card class="oa-places-rows">
                        <ul>
                          {part.rows.map((p) => (
                            <PlaceRow ctx={ctx} place={p} />
                          ))}
                        </ul>
                      </Card>
                    )}
                  </>
                ))}
              </div>
            </>
          ))}
        </div>
      </section>
    );
  },
});
