/**
 * The open map's store read by React through `useSyncExternalStore`, so an edit re-renders what
 * shows it and not the route.
 */
import { useSyncExternalStore } from "react";
import type { MapStore } from "./store.ts";

/** Re-renders on every change of the store; returns its revision. */
export function useMapRevision(store: MapStore): number {
  return useSyncExternalStore(store.subscribe, () => store.revision);
}
