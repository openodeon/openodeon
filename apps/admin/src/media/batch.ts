/** Reads of single rows, gathered into as few list requests as their number allows. */
import { isUuidShaped } from "@openodeon/schema";

/** The most ids one request of the media list takes (`ids`). */
export const IDS_MAX = 100;

interface Waiting<T> {
  promise: Promise<T | null>;
  resolve: (row: T | null) => void;
  reject: (err: unknown) => void;
}

/**
 * A read of one row by its id. The ids asked for in one turn of the event loop go out together,
 * at most `max` to a request, each once. A read answers null only when the server has answered
 * without the row; when its request fails, it fails.
 */
export function rowReader<T extends { id: string }>(
  list: (ids: string[]) => Promise<readonly T[]>,
  max = IDS_MAX,
): (id: string) => Promise<T | null> {
  let waiting = new Map<string, Waiting<T>>();
  const send = async (batch: [string, Waiting<T>][]) => {
    try {
      const rows = new Map((await list(batch.map(([id]) => id))).map((r) => [r.id, r]));
      for (const [id, w] of batch) w.resolve(rows.get(id) ?? null);
    } catch (err) {
      for (const [, w] of batch) w.reject(err);
    }
  };
  const flush = () => {
    const all = [...waiting];
    waiting = new Map();
    for (let i = 0; i < all.length; i += max) void send(all.slice(i, i + max));
  };
  return (asked) => {
    // What is no id names nothing, and would have the whole request refused.
    if (!isUuidShaped(asked)) return Promise.resolve(null);
    const id = asked.toLowerCase();
    const same = waiting.get(id);
    if (same) return same.promise;
    if (waiting.size === 0) setTimeout(flush, 0);
    const w = {} as Waiting<T>;
    w.promise = new Promise<T | null>((resolve, reject) => Object.assign(w, { resolve, reject }));
    waiting.set(id, w);
    return w.promise;
  };
}
