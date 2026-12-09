/**
 * Two things the open editor does by itself: reading the map again, and placing what the
 * address asks for.
 */
import type { MapTarget } from "@openodeon/schema";
import { useEffect, useRef } from "react";
import type { MapStore } from "../store.ts";
import type { MapData } from "./use-map-data.ts";

/** How often the open map is read again, and while its streets are being prepared. */
const REFRESH_MS = 30_000;
const TILES_POLL_MS = 3_000;

export function useAddFromAddress(
  search: { add?: string },
  places: MapData["places"],
  place: (target: MapTarget, at?: [number, number]) => void,
) {
  // `?add=place:<id>` (a place's form) puts it on the map once open.
  const added = useRef(false);
  useEffect(() => {
    if (added.current || !search.add || !places.items.length) return;
    added.current = true;
    const [entity, id] = [
      search.add.slice(0, search.add.lastIndexOf(":")),
      search.add.slice(search.add.lastIndexOf(":") + 1),
    ];
    if (entity !== "place" || !id) return;
    const p = places.items.find((x) => x.id === id);
    if (!p) return;
    const at =
      typeof p.longitude === "number" && typeof p.latitude === "number"
        ? ([p.longitude, p.latitude] as [number, number])
        : undefined;
    // After the canvas has its camera.
    setTimeout(() => place({ entity, id }, at), 300);
  }, [search.add, places.items, place]);
}

export function useMapRefresh(store: MapStore, building: boolean) {
  // Reading the map again: on focus, every 30 s, every 3 s while its streets are prepared.
  useEffect(() => {
    const refresh = () => void store.refreshAll();
    const onFocus = () => document.visibilityState === "visible" && refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const timer = setInterval(
      () => {
        if (document.visibilityState === "visible") refresh();
      },
      building ? TILES_POLL_MS : REFRESH_MS,
    );
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      clearInterval(timer);
    };
  }, [store, building]);
}
