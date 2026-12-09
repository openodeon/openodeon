/**
 * The map editor's draft store (built on the block editor's draft store): a feature per document,
 * one undo stack for the map, limits checked before anything is sent, a `412` re-read and the edits
 * applied again, and a removed feature restored by undo with its id.
 */
import { MAP_FEATURES_MAX } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { MapEditError, dragPayload, readDragPayload } from "../../src/map/model.ts";
import { settle } from "../site/fakes.tsx";
import { fakeMap, feature } from "./fakes.ts";

const square = (lng: number, lat: number, d = 0.0005) => ({
  type: "Polygon" as const,
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
    ],
  ],
});

describe("the map's store", () => {
  it("creates a feature, rounds and closes its ring, and saves it at the end of the order", async () => {
    const { api, store } = await fakeMap([feature("f1", { position: 3 })]);
    const id = store.createFeature({ geometry: square(6.123456789, 45.987654321) });
    const f = store.feature(id)!;
    expect(f.position).toBe(4);
    expect(f.status).toBe("draft");
    const ring = (f.geometry as { coordinates: number[][][] }).coordinates[0]!;
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual([6.1234568, 45.9876543]);
    expect(ring[4]).toEqual(ring[0]);
    await store.flush();
    expect(api.sent.map((s) => s.op)).toEqual(["create"]);
    expect(api.features.get(id)!.value.geometry.type).toBe("Polygon");
    expect(store.save().status).toBe("saved");
  });

  it("refuses shapes outside the schema's limits before anything is sent", async () => {
    const { api, store } = await fakeMap();
    const tooFew = {
      type: "Polygon" as const,
      coordinates: [
        [
          [6, 45],
          [6.001, 45],
        ],
      ],
    };
    expect(() => store.createFeature({ geometry: tooFew })).toThrow(MapEditError);
    const line = {
      type: "LineString" as const,
      coordinates: Array.from({ length: 501 }, (_, i) => [6 + i * 1e-5, 45]),
    };
    try {
      store.createFeature({ geometry: line });
      expect.unreachable();
    } catch (e) {
      expect((e as MapEditError).code).toBe("too_many_points");
    }
    expect(store.features()).toHaveLength(0);
    await store.flush();
    expect(api.sent).toEqual([]);
  });

  it("refuses a second feature for the same target, and a feature past the map's limit", async () => {
    const place = { entity: "place", id: "00000000-0000-4000-8000-0000000000p1".replace("p", "0") };
    const { store } = await fakeMap([feature("f1", { target: place })]);
    expect(() =>
      store.createFeature({ geometry: { type: "Point", coordinates: [6, 45] }, target: place }),
    ).toThrow(/target_on_map/);
    const full = Array.from({ length: MAP_FEATURES_MAX }, (_, i) =>
      feature(`x${i}`, { position: i }),
    );
    const { store: fullStore } = await fakeMap(full);
    expect(() =>
      fullStore.createFeature({ geometry: { type: "Point", coordinates: [6, 45] } }),
    ).toThrow(/map_full/);
  });

  it("undoes and redoes across features as one stack, each undo a saved edit", async () => {
    const { api, store } = await fakeMap([feature("f1")]);
    store.updateFeature("f1", { color: "#E4572E" });
    const id = store.createFeature({ geometry: square(6.1, 45.9) });
    await store.flush();
    expect(store.undoLast()).toBe(true);
    expect(store.feature(id)).toBeNull();
    expect(store.undoLast()).toBe(true);
    expect(store.feature("f1")!.color).toBeUndefined();
    await store.flush();
    expect(api.features.get(id)!.deleted).toBe(true);
    expect(api.features.get("f1")!.value.color).toBeUndefined();
    // Redo brings the removed feature back with its id: restored, not created again.
    expect(store.redoLast()).toBe(true);
    expect(store.redoLast()).toBe(true);
    await store.flush();
    expect(api.sent.map((s) => s.op).slice(-2)).toEqual(["update", "restore"]);
    expect(api.features.get(id)!.deleted).toBe(false);
    expect(store.feature("f1")!.color).toBe("#E4572E");
  });

  it("merges typing in one field into one entry and one request", async () => {
    const { api, store } = await fakeMap([feature("f1")], undefined, 600);
    store.updateFeature("f1", { name: { en: "L" } });
    store.updateFeature("f1", { name: { en: "La" } });
    store.updateFeature("f1", { name: { en: "Lake" } });
    await store.flush();
    expect(api.sent.filter((s) => s.op === "update")).toHaveLength(1);
    expect(store.undoLast()).toBe(true);
    expect(store.feature("f1")!.name).toBeUndefined();
    expect(store.canUndo()).toBe(false);
  });

  it("re-reads a feature on 412 and sends the edit again when another field changed", async () => {
    const { api, store } = await fakeMap([feature("f1")]);
    api.touchFeature("f1", { color: "#111111" });
    store.updateFeature("f1", { opacity: 0.4 });
    await store.flush();
    await settle();
    await store.flush();
    expect(store.save().status).toBe("saved");
    expect(api.features.get("f1")!.value).toMatchObject({ color: "#111111", opacity: 0.4 });
  });

  it("stops on 412 when the same field changed on both sides, until a choice is made", async () => {
    const { api, store } = await fakeMap([feature("f1")]);
    api.touchFeature("f1", { opacity: 0.9 });
    store.updateFeature("f1", { opacity: 0.4 });
    await store.flush();
    await settle();
    expect(store.save().status).toBe("conflict");
    store.resolve("feature:f1", "mine");
    await store.flush();
    expect(api.features.get("f1")!.value.opacity).toBe(0.4);
  });

  it("saves the map quietly when the tiles job wrote it meanwhile", async () => {
    const { api, store } = await fakeMap();
    api.touchMap({ tiles: { state: "building" } });
    store.updateMap({ name: { en: "Site" } });
    await store.flush();
    await settle();
    await store.flush();
    expect(store.save().status).toBe("saved");
    expect(api.map.name).toEqual({ en: "Site" });
    expect(store.map()!.tiles).toEqual({ state: "building" });
  });

  it("reorders by writing the positions that changed, as one undo entry", async () => {
    const { api, store } = await fakeMap([
      feature("a", { position: 0 }),
      feature("b", { position: 1 }),
      feature("c", { position: 2 }),
    ]);
    store.reorder(["c", "a", "b"]);
    expect(store.features().map((f) => f.id)).toEqual(["c", "a", "b"]);
    await store.flush();
    expect(api.sent.filter((s) => s.op === "update")).toHaveLength(3);
    store.undoLast();
    expect(store.features().map((f) => f.id)).toEqual(["a", "b", "c"]);
  });

  it("publishes a feature without putting it on the undo stack", async () => {
    const { api, store } = await fakeMap([feature("f1")]);
    store.setPublished("f1", true);
    await store.flush();
    expect(api.features.get("f1")!.value.status).toBe("published");
    expect(store.canUndo()).toBe(false);
  });

  it("drops what the server refused and says why", async () => {
    const place = { entity: "place", id: "00000000-0000-4000-8000-000000000011" };
    const { api, store } = await fakeMap();
    // Someone put the place on the map meanwhile: the server refuses the second one.
    api.features.set("other", { value: feature("other", { target: place }), deleted: false });
    const id = store.createFeature({
      geometry: { type: "Point", coordinates: [6, 45] },
      target: place,
    });
    await store.flush();
    expect(store.save().error?.code).toBe("target_on_map");
    expect(store.feature(id)).toBeNull();
  });

  it("takes features added and removed elsewhere when refreshed", async () => {
    const { api, store } = await fakeMap([feature("a"), feature("b")]);
    api.features.get("a")!.deleted = true;
    api.features.set("c", { value: feature("c", { position: 5 }), deleted: false });
    await store.refreshAll();
    expect(store.features().map((f) => f.id)).toEqual(["b", "c"]);
  });

  it("creates a point from a row dropped on the map", async () => {
    const target = { entity: "collection:food-trucks", id: "00000000-0000-4000-8000-000000000021" };
    const dropped = readDragPayload(dragPayload(target));
    expect(dropped).toEqual(target);
    expect(readDragPayload("not json")).toBeNull();
    expect(readDragPayload(JSON.stringify({ entity: "session", id: "x" }))).toBeNull();
    const { store } = await fakeMap();
    const id = store.createFeature({
      geometry: { type: "Point", coordinates: [6.13, 45.9] },
      target: dropped!,
    });
    expect(store.feature(id)!.target).toEqual(target);
  });

  it("clears a raised area's height when it becomes a point", async () => {
    const { store } = await fakeMap([
      feature("f1", { geometry: square(6, 45), height: 10, base: 2 }),
    ]);
    store.updateFeature("f1", { geometry: { type: "Point", coordinates: [6, 45] } });
    expect(store.feature("f1")!.height).toBeUndefined();
    expect(store.feature("f1")!.base).toBeUndefined();
  });
});
