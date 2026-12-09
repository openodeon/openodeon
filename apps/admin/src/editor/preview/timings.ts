/**
 * The last renders' timings (the budget: compile, resolve and render of one page under
 * 16 ms at the median). Kept for the e2e run, which reads `window.__odeonPreview.timings`.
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

/** The median of a list of numbers. */
export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
