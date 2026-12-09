/**
 * Rate limits in process memory, for the public writes of the server (website forms,
 * app installs). Fixed windows in a map: a window starts with its first hit and ends
 * `ms` later. With several server processes each keeps its own counts, so a limit multiplies by
 * the number of processes; the strict controls are elsewhere (single-use challenges). A database
 * write per public request is not wanted here. Sign-in uses the limiter in Postgres
 * (`createSharedWindowLimiter`, rate-shared.ts), which every process shares.
 */

export type WindowDecision =
  | { ok: true }
  | {
      ok: false;
      /** Seconds until the window that refused ends. */
      retryAfter: number;
      /** This is the window's first refusal. */
      first: boolean;
    };

export interface WindowLimiter {
  /** Counts one hit on `key` and decides on it: at most `limit` hits in `ms`. */
  hit(key: string, limit: number, ms: number): WindowDecision;
  /** Decides as the next hit on `key` would, without counting it. */
  peek(key: string, limit: number): WindowDecision;
  /** Entries held, expired ones included until a sweep. */
  readonly size: number;
}

interface Window {
  start: number;
  ms: number;
  count: number;
}

/** Entries kept before expired windows are swept. */
const SWEEP_AT = 10_000;
/** The least time between two sweeps: a sweep walks every entry. */
const SWEEP_EVERY_MS = 60_000;

export function createWindowLimiter(now: () => number = Date.now): WindowLimiter {
  const windows = new Map<string, Window>();
  let swept = -Infinity;

  function sweep(t: number) {
    swept = t;
    for (const [key, w] of windows) if (t - w.start >= w.ms) windows.delete(key);
  }

  const refused = (w: Window, t: number, count: number, limit: number): WindowDecision => ({
    ok: false,
    retryAfter: Math.max(1, Math.ceil((w.start + w.ms - t) / 1000)),
    first: count === limit + 1,
  });

  return {
    hit(key, limit, ms) {
      const t = now();
      let w = windows.get(key);
      if (!w || t - w.start >= w.ms) {
        if (windows.size >= SWEEP_AT && t - swept >= SWEEP_EVERY_MS) sweep(t);
        windows.set(key, (w = { start: t, ms, count: 0 }));
      }
      w.count++;
      return w.count <= limit ? { ok: true } : refused(w, t, w.count, limit);
    },
    peek(key, limit) {
      const t = now();
      const w = windows.get(key);
      if (!w || t - w.start >= w.ms || w.count < limit) return { ok: true };
      return refused(w, t, w.count + 1, limit);
    },
    get size() {
      return windows.size;
    },
  };
}
