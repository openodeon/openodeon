/**
 * Admission control (B8): two semaphores in this process, taken before a ticketing write asks
 * the request pool for a connection, so a rush on one event never takes every connection.
 *
 * - Per event: at most `min(4, floor(poolSize × 0.4))` order creations at once, divided by the
 *   number of server tasks of the install, at least 1. The database then sees about the same
 *   number of waiters on a hot pool whatever the number of tasks.
 * - Per process: at most `floor(poolSize × 0.6)` ticketing writes at once (creating orders,
 *   starting payments, settling them), leaving the rest of the pool to feeds, the admin and other
 *   organizations.
 *
 * Both wrap a database transaction only, never a call to a payment provider. A request that finds
 * one full waits up to `ADMISSION_WAIT_MS` for a slot, then is refused with 429 `sales_busy` and
 * `Retry-After`; the checkout page retries by itself.
 */
import { ServiceError } from "../errors.ts";

/** How long a write waits for a slot before it is refused. */
export const ADMISSION_WAIT_MS = 1_000;
/** What `Retry-After` says to a refused request, in seconds. */
export const ADMISSION_RETRY_AFTER_S = 2;

export interface AdmissionOptions {
  /** The request pool's size (`ODEON_DATABASE_POOL_SIZE`). */
  poolSize: number;
  /** How many server tasks the install runs (`ODEON_SERVER_TASKS`). */
  serverTasks?: number;
  waitMs?: number;
}

export interface Admission {
  /** Runs `fn` holding a slot of the process, and of `eventId`'s creations when `creation`. */
  run<T>(eventId: string, creation: boolean, fn: () => Promise<T>): Promise<T>;
  readonly limits: { perEvent: number; total: number };
}

class Semaphore {
  private used = 0;
  private readonly waiting: (() => void)[] = [];
  readonly size: number;
  constructor(size: number) {
    this.size = size;
  }

  /** A slot within `ms`, or false. */
  acquire(ms: number): Promise<boolean> {
    if (this.used < this.size) {
      this.used++;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const grant = () => {
        clearTimeout(timer);
        this.used++;
        resolve(true);
      };
      const timer = setTimeout(() => {
        const i = this.waiting.indexOf(grant);
        if (i >= 0) this.waiting.splice(i, 1);
        resolve(false);
      }, ms);
      this.waiting.push(grant);
    });
  }

  release(): void {
    this.used--;
    const next = this.waiting.shift();
    if (next) next();
  }

  get idle(): boolean {
    return this.used === 0 && this.waiting.length === 0;
  }
}

const busy = () => new ServiceError("sales_busy", 429, { retryAfter: ADMISSION_RETRY_AFTER_S });

export function createAdmission(o: AdmissionOptions): Admission {
  const tasks = Math.max(1, o.serverTasks ?? 1);
  const perEvent = Math.max(1, Math.floor(Math.min(4, Math.floor(o.poolSize * 0.4)) / tasks));
  const total = Math.max(1, Math.floor(o.poolSize * 0.6));
  const waitMs = o.waitMs ?? ADMISSION_WAIT_MS;
  const all = new Semaphore(total);
  const events = new Map<string, Semaphore>();

  return {
    limits: { perEvent, total },
    async run(eventId, creation, fn) {
      let event: Semaphore | undefined;
      if (creation) {
        event = events.get(eventId);
        if (!event) {
          event = new Semaphore(perEvent);
          events.set(eventId, event);
        }
        if (!(await event.acquire(waitMs))) throw busy();
      }
      try {
        if (!(await all.acquire(waitMs))) throw busy();
        try {
          return await fn();
        } finally {
          all.release();
        }
      } finally {
        if (event) {
          event.release();
          if (event.idle) events.delete(eventId);
        }
      }
    },
  };
}
