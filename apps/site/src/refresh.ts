/**
 * When something the site holds of the server is read again, and when a request waits for it. The
 * snapshot pointers, the feeds, the hosts and the checkout's catalogs each hold one `Refresher`.
 *
 * - Nothing held yet: the request waits for the read.
 * - Past the check interval, the next request starts a read and is served what is held, so the time
 *   the server takes to answer is not the visitor's.
 * - Past the maximum age (`HELD_MAX_AGE_MS`) without an answer, or when a change was announced, a
 *   request waits for the read in flight until `CATCH_UP_WAIT_MS` after that read began.
 * - One read is in flight at a time, and one that failed is not tried again for `RETRY_PAUSE_MS`.
 */

/**
 * The age past which what is held is not served without waiting: twice the minute between checks,
 * so a site with visitors has it checked well before, and a first visit after a quiet time reads
 * what the site holds now.
 */
export const HELD_MAX_AGE_MS = 120_000;
/** How long after a read began the requests that need its answer wait for it. */
export const CATCH_UP_WAIT_MS = 2_000;
/** From a read that failed to the next one. */
export const RETRY_PAUSE_MS = 5_000;

const NEVER = Number.NEGATIVE_INFINITY;

/** Resolves with `promise`, or after `ms` whichever comes first. Never rejects. */
function within(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    promise.then(done, done);
  });
}

export class Refresher {
  readonly #clock: () => number;
  readonly #read: () => Promise<boolean>;
  #answeredAt = NEVER;
  #failedAt = NEVER;
  #startedAt = NEVER;
  #pending: Promise<void> | undefined;
  /** The changes announced so far, and how many of them the last answer came after. */
  #announced = 0;
  #seen = 0;

  /** `read` asks the server and keeps the answer. False: it did not answer. It never rejects. */
  constructor(clock: () => number, read: () => Promise<boolean>) {
    this.#clock = clock;
    this.#read = read;
  }

  /** The server has answered once. */
  get answered(): boolean {
    return this.#answeredAt !== NEVER;
  }

  get pending(): Promise<void> | undefined {
    return this.#pending;
  }

  /** Milliseconds since the server last answered. */
  get age(): number {
    return this.#clock() - this.#answeredAt;
  }

  /** Whether the last read failed less than the pause ago. */
  get paused(): boolean {
    return this.#clock() - this.#failedAt < RETRY_PAUSE_MS;
  }

  /** What is held may be out of date: requests wait until a read that starts from now answers. */
  announce(): void {
    this.#announced += 1;
  }

  /** Starts a read, or gives the one in flight. */
  start(): Promise<void> {
    if (this.#pending) return this.#pending;
    const announced = this.#announced;
    this.#startedAt = this.#clock();
    const pending = this.#read().then((answered) => {
      this.#pending = undefined;
      if (answered) {
        this.#answeredAt = this.#clock();
        this.#failedAt = NEVER;
        this.#seen = announced;
      } else {
        this.#failedAt = this.#clock();
      }
    });
    this.#pending = pending;
    return pending;
  }

  /**
   * Called by each request before it reads what is held: starts the read that is due after `every`
   * and waits for it when it must (see above).
   */
  async ready(every: number, maxAge: number): Promise<void> {
    if (!this.answered) return this.start();
    const stale = this.#announced !== this.#seen;
    const { age } = this;
    if ((stale || age >= every) && !this.paused) void this.start();
    if (this.#pending && (stale || age >= maxAge)) {
      const left = this.#startedAt + CATCH_UP_WAIT_MS - this.#clock();
      if (left > 0) await within(this.#pending, left);
    }
  }
}
