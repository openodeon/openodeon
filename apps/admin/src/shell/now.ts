import { useSyncExternalStore } from "react";

/** How often what depends on the time is drawn again. */
const TICK_MS = 30_000;

let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

const read = () => {
  const at = Date.now();
  // The same value for every reader of one render; a second is finer than anything shown.
  if (Math.abs(at - now) >= 1000) now = at;
  return now;
};

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  timer ??= setInterval(() => {
    for (const tell of listeners) tell();
  }, TICK_MS);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
};

/**
 * The time, in milliseconds, for what a screen shows by it (scheduled or published, open or
 * closed, online or not): read again every half minute, so a state that the clock changes
 * changes on screen without anything else drawing the screen again.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, read, read);
}
