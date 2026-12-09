import { mapFeatureBounds } from "@openodeon/map-style";
import { FIXTURE_MAP_FEATURES, FIXTURE_PLACES } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, goldenBlock, mapConfigOf, STYLE_WEB } from "../harness.ts";

goldenBlock("places");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "places@1",
  ...(variant ? { variant } : {}),
  props,
});
const ALL = { source: "places", sort: "position" } as const;
const withPages = () =>
  fixtureContext("en", {
    change: (s) => {
      s.site!.detailPages = { places: s.pages![0]!.id };
    },
  });
const names = (html: string) =>
  [...html.matchAll(/class="places-name">(?:<a [^>]*>)?([^<]+)/g)].map((m) => m[1]);

describe("places@1", () => {
  it("shows the places of the query in its order, as cards by default", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: ALL }));
    expect(html).toMatch(/^<section data-block-id="b" class="band places places-grid">/);
    expect(names(html)).toEqual([
      "Festival grounds",
      "Main gate",
      "Main stage",
      "The Club",
      "Talks tent",
    ]);
    expect(html).toContain('<h3 class="places-name">Main stage</h3>');
    expect(html).toContain('<p class="places-excerpt">Open air, standing only.</p>');
    // The default query is the same one.
    expect(renderBlock(fixtureContext(), block(undefined, {}))).toBe(html);
  });

  it("renders nothing, the heading included, when the query is empty", () => {
    const query = { source: "places", filter: { kind: "pitch" } };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "Places", query }))).toBe("");
  });

  it("links a name only when places have detail pages, and only a place with a slug", () => {
    expect(renderBlock(fixtureContext(), block("list", { query: ALL }))).not.toContain("<a ");
    const html = renderBlock(withPages(), block("list", { query: ALL }));
    expect(html).toContain('<a href="/practical-info/main-stage" data-card-link="">Main stage</a>');
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it("groups by kind in the schema's order, names one level down", () => {
    const html = renderBlock(fixtureContext(), block("list", { query: ALL, groupByKind: true }));
    expect([...html.matchAll(/<h3 class="places-kind">([^<]+)/g)].map((m) => m[1])).toEqual([
      "Venues",
      "Stages",
      "Rooms",
      "Points of interest",
    ]);
    expect(html).toContain('<div class="places-group" data-kind="stage">');
    expect(html).toContain('<h4 class="places-name">Main stage</h4>');
    expect(names(html)).toEqual([
      "Festival grounds",
      "Main stage",
      "The Club",
      "Talks tent",
      "Main gate",
    ]);
  });

  it("the map variant lists places with their coordinates and a link to OpenStreetMap", () => {
    const html = renderBlock(withPages(), block("map", { query: ALL }));
    expect(html).toMatch(/^<section data-block-id="b" class="band places places-map">/);
    expect(html).toContain(
      `<li class="places-item" data-card="" data-place-id="${FIXTURE_PLACES.main}" data-lat="45.7581" data-lng="4.8327" data-odeon-map-feature="${FIXTURE_MAP_FEATURES.main}">`,
    );
    expect(html).toContain(
      '<a href="https://www.openstreetmap.org/?mlat=45.7581&amp;mlon=4.8327#map=17/45.7581/4.8327" rel="noopener">Open in maps<span class="visually-hidden">: Main stage</span></a>',
    );
    // A place without coordinates is listed without them, and off the map.
    expect(html).toContain(
      `<li class="places-item" data-card="" data-place-id="${FIXTURE_PLACES.club}">`,
    );
    expect(html.match(/openstreetmap/g)).toHaveLength(2);
    // No tile, script or frame of a third party: the map's data is a JSON block.
    expect(html).not.toMatch(/<(iframe|link)|<script(?! type="application\/json")/);
    expect(html).not.toMatch(/https?:\/\/(?!www\.openstreetmap\.org)/);
    // Other variants carry no coordinates and no map.
    expect(renderBlock(withPages(), block("list", { query: ALL }))).not.toMatch(
      /data-lat|data-odeon-map/,
    );
  });

  it("the map variant draws the edition's map above the list, its rows naming their features", () => {
    const html = renderBlock(withPages(), block("map", { query: ALL }));
    const frame = html.indexOf("data-odeon-map=");
    expect(frame).toBeGreaterThan(-1);
    expect(frame).toBeLessThan(html.indexOf('class="places-group"'));
    const config = mapConfigOf(html);
    expect(config.style).toBe(`/_/map/styles/${STYLE_WEB}.json`);
    expect(config.fallback).toBeUndefined();
    expect(config.bounds).toEqual([
      [4.826, 45.754],
      [4.838, 45.762],
    ]);
    // The fixture's map has no view: it opens on its features, with its own bearing and pitch.
    expect(config.opening).toMatchObject({ padding: 40, maxZoom: 17 });
    expect(config.opening?.bounds).toEqual(mapFeatureBounds(config.features));
    const ids = new Set(config.features.features.map((f) => f.properties.id));
    // The map's features standing for the queried places, and its scenery (the river walk).
    expect(ids).toEqual(
      new Set([FIXTURE_MAP_FEATURES.gate, FIXTURE_MAP_FEATURES.main, FIXTURE_MAP_FEATURES.path]),
    );
    // A row on the map gets its button, hidden until the map is drawn; a name with a page opens it
    // in the quick view.
    expect(html).toContain(
      '<button type="button" class="map-show" data-odeon-map-show="" hidden="">Show on map<span class="visually-hidden">: Main stage</span></button>',
    );
    expect(html).toContain('data-odeon-quick=""');
    expect(html).toContain("data-odeon-quick-dialog");
  });

  it("the map variant draws places alone, framed, when the edition has no map", () => {
    const ctx = withPages();
    const data = ctx.data;
    ctx.data = {
      ...data,
      list: ((feed: string) => (feed === "maps" ? [] : data.list!(feed as never))) as never,
    };
    const html = renderBlock(ctx, block("map", { query: ALL }));
    const config = mapConfigOf(html);
    expect(config.style).toBeUndefined();
    expect(config.fallback?.layers.map((l) => l.id)).toContain("feature-icons");
    expect(config.fallback?.sources).not.toHaveProperty("basemap");
    expect(config.opening).toEqual({
      bounds: mapFeatureBounds(config.features),
      padding: 40,
      maxZoom: 17,
      bearing: 0,
      pitch: 0,
    });
    expect(config.bounds).toBeUndefined();
    expect(config.features.features.map((f) => f.properties.id)).toEqual([
      `place:${FIXTURE_PLACES.grounds}`,
      `place:${FIXTURE_PLACES.main}`,
    ]);
    expect(html).toContain(`data-odeon-map-feature="place:${FIXTURE_PLACES.main}"`);
  });

  it("names the map module and reads the map's files from the caller's paths", () => {
    const ctx = withPages();
    ctx.assets = { map: "map.abc.js" };
    ctx.urls = {
      media: "/v1/media-files",
      assets: "/admin/assets/site/",
      map: { style: "/v1/map-styles/{name}", tiles: "/v1/map-tiles/" },
    };
    const html = renderBlock(ctx, block("map", { query: ALL }));
    expect(html).toContain('data-odeon-map-module="/admin/assets/site/map.abc.js"');
    const config = mapConfigOf(html);
    expect(config.style).toBe(`/v1/map-styles/${STYLE_WEB}`);
    expect(config.rewrite).toEqual([
      ["/_/assets/", "/admin/assets/site/"],
      ["/_/media/", "/v1/media-files/"],
      ["/_/map/", "/v1/map-tiles/"],
    ]);
  });
});
