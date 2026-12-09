// The Rust core's map functions write exactly the bytes `JSON.stringify` writes for
// @openodeon/map-style's results: the vectors compare values, this compares text, numbers
// included (JavaScript's formatting, ties to the even digit).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  mapFeatureCollection,
  mapMaxBounds,
  mapOpeningView,
  mapSelectionFilters,
  ringLabelPoint,
} from "../../../packages/map-style/src/index.ts";
import * as core from "../index.js";

const doc = JSON.parse(
  readFileSync(new URL("../../../packages/schema/vectors/map.json", import.meta.url), "utf8"),
);

test("map functions write what JSON.stringify writes", () => {
  for (const c of doc.collections) {
    const input = JSON.stringify(c.input);
    assert.equal(core.mapFeatureCollection(input), JSON.stringify(mapFeatureCollection(c.input)));
  }
  for (const c of doc.labelPoints) {
    assert.equal(
      core.ringLabelPoint(JSON.stringify(c.ring)),
      JSON.stringify(ringLabelPoint(c.ring)),
    );
  }
  for (const id of [null, "fea70000-0000-4000-8000-000000000002", 'a "quoted" id']) {
    assert.equal(core.mapSelectionFilters(id), JSON.stringify(mapSelectionFilters(id)));
  }
  const map = { bounds: { west: 4.8, south: 45.7, east: 4.9, north: 45.8 } };
  assert.equal(core.mapMaxBounds(JSON.stringify(map)), JSON.stringify(mapMaxBounds(map)));
  for (const c of doc.openingViews) {
    assert.equal(
      core.mapOpeningView(JSON.stringify(c.map), JSON.stringify(c.collection)),
      JSON.stringify(mapOpeningView(c.map, c.collection)),
    );
  }
});

test("numbers of every magnitude are written as JavaScript writes them", () => {
  // A fixed pseudo-random sequence, so a failure reproduces.
  let s = 42;
  const r = () => ((s = (s * 1103515245 + 12345) % 2 ** 31), s / 2 ** 31);
  for (let i = 0; i < 3000; i++) {
    const scale = [1e-9, 1e-7, 1e-5, 1e-3, 1, 180, 1e15, 1e22][i % 8] * (i % 3 ? 1 : Math.PI);
    const x = (r() - 0.5) * scale;
    const y = (r() - 0.5) * scale;
    const ring = [
      [x, y],
      [x + r() * scale, y],
      [x + r() * scale, y + r() * scale],
      [x, y],
    ];
    const input = {
      map: { id: "m" },
      features: [
        {
          id: "a",
          mapId: "m",
          position: r() * 10,
          minZoom: r() * 22,
          opacity: r(),
          geometry: { type: "Point", coordinates: [x, y] },
          name: "P",
        },
        {
          id: "b",
          mapId: "m",
          position: 1,
          height: r() * 3,
          geometry: { type: "Polygon", coordinates: [ring] },
          name: "A",
          color: "#7f7f7f",
        },
      ],
      places: [{ id: "p", kind: "stage", name: "S", position: 2, latitude: y, longitude: x }],
    };
    assert.equal(
      core.mapFeatureCollection(JSON.stringify(input)),
      JSON.stringify(mapFeatureCollection(input)),
      `case ${i}`,
    );
  }
});
