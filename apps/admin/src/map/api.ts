/**
 * The map editor's calls, through the SDK: the generic `maps` and `map-features` resources
 * (CONTRACT.md, "The map"). Nothing here is private to the admin.
 */
import { errorCode } from "../api/client.ts";
import { api } from "../api/client.ts";
import type { MapApi } from "./store.ts";
import type { FeatureValue, MapValue } from "./model.ts";

const opts = (ifMatch: string | null) => (ifMatch ? { ifMatch } : {});

/** Every live feature of a map, page by page. */
export async function listMapFeatures(mapId: string): Promise<FeatureValue[]> {
  const out: FeatureValue[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.mapFeatures.list({
      map: mapId,
      sort: "position",
      limit: 500,
      ...(cursor ? { cursor } : {}),
    });
    out.push(...(page.items as FeatureValue[]));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

export const mapApi: MapApi = {
  getMap: async (id) => (await api.maps.get(id)) as MapValue,
  updateMap: async (id, patch, ifMatch) =>
    (await api.maps.update(id, patch as never, opts(ifMatch))) as MapValue,
  listFeatures: listMapFeatures,
  async getFeature(id) {
    try {
      return (await api.mapFeatures.get(id)) as FeatureValue;
    } catch (err) {
      if (errorCode(err) === "not_found") return null;
      throw err;
    }
  },
  createFeature: async (body) => (await api.mapFeatures.create(body as never)) as FeatureValue,
  updateFeature: async (id, patch, ifMatch) =>
    (await api.mapFeatures.update(id, patch as never, opts(ifMatch))) as FeatureValue,
  deleteFeature: async (id, ifMatch) => {
    await api.mapFeatures.delete(id, opts(ifMatch));
  },
  restoreFeature: async (id) => (await api.mapFeatures.restore(id)) as FeatureValue,
  publishFeature: async (id, ifMatch) =>
    (await api.mapFeatures.publish(id, opts(ifMatch))) as FeatureValue,
  unpublishFeature: async (id, ifMatch) =>
    (await api.mapFeatures.unpublish(id, opts(ifMatch))) as FeatureValue,
};
