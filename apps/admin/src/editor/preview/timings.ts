/**
 * The last renders' timings (the budget: compile, resolve and render of one page under
 * 16 ms at the median). Kept on `window.__odeonPreview.timings`, to read in the browser's console.
 * The engine runs on the main thread because it stays inside one frame. Over this budget it
 * belongs in a worker, which is not built.
 */
import type { RenderTimings } from "./engine.ts";

const KEEP = 200;
const timings: RenderTimings[] = [];

declare global {
  interface Window {
    __odeonPreview?: { timings: RenderTimings[] };
  }
}

export function recordTiming(t: RenderTimings): void {
  timings.push(t);
  if (timings.length > KEEP) timings.splice(0, timings.length - KEEP);
  if (typeof window !== "undefined") window.__odeonPreview = { timings };
}
