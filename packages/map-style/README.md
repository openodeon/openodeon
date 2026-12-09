# @openodeon/map-style

How an openodeon map looks, defined once: the MapLibre style of a map on a surface, the GeoJSON its features draw from, and the icon sprite and glyphs the style names.

The package is pure TypeScript with no runtime dependency besides `@openodeon/schema`. It runs in the server (which builds and names the styles), in the browser (the website's map module, the admin's editor) and in tests. It holds no host or path: the caller gives every URL.

## The style

The website's style, with the paths CONTRACT.md ("The map") gives it:

```ts
import {
  buildMapStyle,
  MAP_ASSETS_VERSION,
  mapStyleName,
  siteMapColors,
} from "@openodeon/map-style";

const assets = `/_/assets/map/${MAP_ASSETS_VERSION}`;
const style = buildMapStyle({
  colors: siteMapColors(site.theme),            // or appMapColors(app.theme)
  map,                                          // an EventMapItem, or null for places without a map
  locale: "fr",                                 // basemap labels: name:fr, then name
  urls: {
    glyphs: `${assets}/glyphs/{fontstack}/{range}.pbf`,
    sprite: `${assets}/sprite/sprite`,          // MapLibre adds .json, .png and @2x
    // When `tiles.name` names a file, whatever `tiles.state` says.
    tiles: `pmtiles:///_/map/${org}/${map.tiles.name}.pmtiles`,
    // `<org>/<media>/<signature>` of the image, from its public URL; null leaves it out.
    overlay: (imageId) => {
      const path = mediaPath(imageId);
      return path ? `/_/media/${path}/w2048.webp` : null;
    },
  },
});
const name = mapStyleName(style);               // sha256 of the canonical JSON
```

The `app` style is the same with `odeon://map` for `assets`, `pmtiles://odeon://map-tiles/<org>/<name>.pmtiles` and `odeon://media/<org>/<media>/<signature>/w2048.webp` (see "The app style's URLs"). The server builds both with `mapStyleUrls` (`packages/core/src/map-styles.ts`).

- Streets are drawn only for `basemap: "streets"` with a `tiles` URL; otherwise the theme's background alone.
- Layers, bottom to top: the background; the basemap (`basemap-*`, Protomaps basemap schema v4, no points of interest); one raster per overlay (`overlay-<id>`); the feature layers (`MAP_FEATURE_LAYER_IDS`).
- The camera (`center`, `zoom`, `bearing`, `pitch`) is in the style. A style cannot hold bounds: the camera's limit is the client's. Keep the centre inside `mapMaxBounds(map)` (`mapClampCenter`) and the zoom at or above `mapMinZoom(bounds, viewSize)`, where the whole area fits; not MapLibre's `maxBounds`, which holds the whole screen inside and keeps a feature at the edge from being centred.
- Where the map opens is not the style's camera: `mapOpeningView(map, collection)` is the box to fit (the map's `view`, else its features, else its bounds) with its padding, closest zoom, bearing and pitch. `mapCameraView(camera, size)` is the `view` of a camera, what the admin's "Use this view" saves.

## The features

The style's `features` source is declared empty. A client fills it:

```ts
const collection = mapFeatureCollection({
  map,
  features,
  places,
  tags,
  collections, // custom items features target, by feed name `collection:<key>`
  collectionSchemas, // their collections' `jsonSchema`, by the same name (the `collections` feed)
});
map.getSource("features").setData(collection);
for (const id of mapMediaIcons(collection)) {
  map.addImage(mediaIconName(id), await image64(id), { pixelRatio: 2 }); // 64 × 64 px
}
```

Every feature carries flat properties (`MapFeatureProperties`): `id`, `layer` (of `MAP_LAYERS`), `position`, `minZoom`, and as they apply `color`/`onColor`, `opacity`, `height`/`base`, `icon`/`iconKind`, `size`, `label`, `targetEntity`/`targetId`. Defaults are resolved here, from the schema's constants. A custom item's `label` is `presentCollectionItem(schema, item).title`.

- Icons keep their size on screen (`MAP_ICON_SIZES`). Collisions are the renderer's, by `position`: lower wins, the loser hides until there is room. A label gives way before its icon.
- `minZoom` is a layer filter, read at whole zoom levels.
- Selection is a filter, not a feature state (MapLibre Native has none, and an icon's size is a layout property): apply `mapSelectionFilters(id)` with `setFilter` for each layer, `null` to clear. The selected feature's icon is drawn larger and over every other symbol, and its area or path is outlined.
- An uploaded icon (`media:<id>`) is drawn as it is; add it as a 64 × 64 image at pixel ratio 2, so its badge matches the built-in ones.

A browser that only draws a style it was given imports `@openodeon/map-style/runtime`: the layer ids, `mapSelectionFilters`, `mediaIconName` and `emptyGlyphRange`, without the schema (the website's map module stays MapLibre and a few kilobytes).

`packages/schema/vectors/map.json` fixes the colours, the styles, the selection filters, the feature collections, the label points and the app styles' URLs. The apps do not port this package: they call the Rust core (`crates/core/src/map/`, through UniFFI), which ports `mapFeatureCollection`, `ringLabelPoint`, `mapMediaIcons`, `mapSelectionFilters`, `mapMaxBounds`, `mapOpeningView`, `mapAppStyle` and `mapAppStyleFiles`, runs the same cases, and writes the same bytes as `JSON.stringify` of this package's results (`crates/bindings-node/test/map-bytes.test.js`).

## The app style's URLs

The `app` style names `odeon://` placeholders (CONTRACT.md, "The map"). `mapAppStyle(style, { assets, apiBase, files? })` rewrites them: `odeon://map/` to the app's copy of `assets/`, tile files and overlay images to the API's `/v1/map-tiles/` and `/v1/media-files/`, or with `files` to `<files>/map-tiles/` and `<files>/media/`. `mapAppStyleFiles(style, apiBase)` lists the files to download for offline use, `{ path, url }` by path.

## Sprite and glyphs

`assets/sprite/` is one SDF sprite of the 23 `MapIcon`s, at 1× and 2×: a disc with Lucide's glyph cut out of it (ISC, `assets/sprite/LICENSE.lucide.txt`). `icon-color` tints the disc and `icon-halo-color` rings it and fills the glyph. Rebuild with `pnpm --filter @openodeon/map-style sprite`.

`assets/glyphs/Space Grotesk Medium/` holds the SDF ranges of the site's body font at weight 500 (OFL, `assets/glyphs/space-grotesk.OFL.txt`), the only fontstack the style names (`MAP_FONTSTACK`). A server answers a range it has no file for with `emptyGlyphRange(fontstack, range)`. Rebuild with `pnpm --filter @openodeon/map-style glyphs`.

Both scripts compute distance fields from the outlines and write the same bytes on every run, then write `MAP_ASSETS_VERSION` (`src/assets-version.ts`): the first 10 hex digits of the sha256 of the served files. Servers serve them under it, `/_/assets/map/<version>/sprite/sprite...` and `.../glyphs/<fontstack>/<range>.pbf`, as immutable, so a style that names them changes when they do. `@openodeon/map-style/files` (Node) lists them (`assetFiles`).
