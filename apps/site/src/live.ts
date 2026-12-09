/**
 * The site's end of the live channel: one Server-Sent Events stream per
 * edition, `GET /v1/live?edition=`. Events are `feed` (a collection changed), `resync` (read every
 * feed) and `layout` (the site was published, rolled back or unpublished).
 *
 * The stream is retried for as long as it is wanted. A refusal's `Retry-After` is honoured
 * (`live_full`), else the stream's own `retry:` hint, else a delay that doubles up to a
 * minute. A stream that carries nothing for longer than three heartbeats is a proxy buffering it:
 * it is closed and retried, and the caller polls meanwhile.
 */
import { ApiError, type ApiClient } from "./api.ts";

export interface LiveHandlers {
  /** The stream is open. Events sent while it was not are lost, so everything may be stale. */
  up(): void;
  down(): void;
  feed(collection: string): void;
  resync(): void;
  layout(): void;
}

export interface LiveOptions {
  /** Without a byte for this long the stream counts as dead. The server beats every 25 s. */
  silenceMs?: number;
  /** First delay between attempts, doubled after each failure. */
  retryMs?: number;
  maxRetryMs?: number;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

const SILENCE_MS = 80_000;
const RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;

/** Splits a stream of bytes into Server-Sent Events. `push` returns the events completed. */
export function sseParser() {
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    push(chunk: Uint8Array): { event: string; data: string; retry?: number }[] {
      buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, "\n");
      const out: { event: string; data: string; retry?: number }[] = [];
      for (;;) {
        const end = buffer.indexOf("\n\n");
        if (end === -1) break;
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let event = "";
        let retry: number | undefined;
        const data: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith(":")) continue;
          const colon = line.indexOf(":");
          const field = colon === -1 ? line : line.slice(0, colon);
          const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (field === "event") event = value;
          else if (field === "data") data.push(value);
          else if (field === "retry" && /^\d+$/.test(value)) retry = Number(value);
        }
        if (event || data.length || retry !== undefined) {
          out.push({ event, data: data.join("\n"), ...(retry !== undefined ? { retry } : {}) });
        }
      }
      return out;
    },
  };
}

export class LiveStream {
  readonly #api: ApiClient;
  readonly #edition: string;
  readonly #handlers: LiveHandlers;
  readonly #o: Required<Omit<LiveOptions, "log">> & Pick<LiveOptions, "log">;
  #up = false;
  #closed = false;
  #abort: AbortController | undefined;
  #wake: (() => void) | undefined;

  constructor(api: ApiClient, edition: string, handlers: LiveHandlers, options: LiveOptions = {}) {
    this.#api = api;
    this.#edition = edition;
    this.#handlers = handlers;
    this.#o = {
      silenceMs: options.silenceMs ?? SILENCE_MS,
      retryMs: options.retryMs ?? RETRY_MS,
      maxRetryMs: options.maxRetryMs ?? MAX_RETRY_MS,
      log: options.log,
    };
    void this.#run();
  }

  /** True while the stream is open: changes are announced, so nothing needs polling. */
  get up(): boolean {
    return this.#up;
  }

  close(): void {
    this.#closed = true;
    this.#up = false;
    this.#abort?.abort();
    this.#wake?.();
  }

  async #run() {
    let failures = 0;
    while (!this.#closed) {
      const abort = new AbortController();
      this.#abort = abort;
      let wait: number | undefined;
      let reason = "ended";
      try {
        const res = await this.#api.live(this.#edition, abort.signal);
        failures = 0;
        this.#up = true;
        this.#handlers.up();
        wait = await this.#read(res.body!, abort);
      } catch (err) {
        if (err instanceof ApiError) {
          reason = err.code ?? String(err.status);
          if (err.retryAfter !== undefined) wait = err.retryAfter * 1000;
        } else {
          reason = abort.signal.aborted ? "silent" : "failed";
        }
      }
      abort.abort();
      if (this.#closed) return;
      if (this.#up) {
        this.#up = false;
        this.#handlers.down();
      }
      failures += 1;
      const backoff = Math.min(this.#o.maxRetryMs, this.#o.retryMs * 2 ** (failures - 1));
      const delay = wait ?? backoff;
      this.#o.log?.("site.live_down", { edition: this.#edition, reason, retryInMs: delay });
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        timer.unref();
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.#wake = undefined;
    }
  }

  /** Reads events until the stream ends. Returns the stream's `retry:` hint, when it gave one. */
  async #read(
    body: ReadableStream<Uint8Array>,
    abort: AbortController,
  ): Promise<number | undefined> {
    const parser = sseParser();
    const reader = body.getReader();
    let retry: number | undefined;
    let watchdog: NodeJS.Timeout | undefined;
    const beat = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        abort.abort();
        void reader.cancel().catch(() => {});
      }, this.#o.silenceMs);
      watchdog.unref();
    };
    const stop = () => void reader.cancel().catch(() => {});
    abort.signal.addEventListener("abort", stop, { once: true });
    try {
      beat();
      for (;;) {
        const { done, value } = await reader.read();
        if (done || this.#closed) return retry;
        beat();
        for (const e of parser.push(value)) {
          if (e.retry !== undefined) retry = e.retry;
          if (e.event === "feed") {
            let collection: unknown;
            try {
              collection = (JSON.parse(e.data) as { collection?: unknown }).collection;
            } catch {
              // Not an event this site understands.
            }
            if (typeof collection === "string") this.#handlers.feed(collection);
          } else if (e.event === "resync") this.#handlers.resync();
          else if (e.event === "layout") this.#handlers.layout();
        }
      }
    } finally {
      clearTimeout(watchdog);
      abort.signal.removeEventListener("abort", stop);
    }
  }
}
