/**
 * Log lines to the server, in batches, with secrets masked before they leave the machine. Best
 * effort: a failing send never fails the build; lines are kept (bounded) and sent again, and the
 * server stores each `seq` once.
 */
export const MAX_LINES_PER_CALL = 500;
const MAX_BUFFER = 5000;
const MIN_SECRET_LENGTH = 6;
const MAX_LINE = 8000;

export class LogStream {
  private buffer: string[] = [];
  private next = 0;
  private secrets: string[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private flushing: Promise<void> = Promise.resolve();
  private readonly sink: (from: number, lines: string[]) => Promise<void>;
  private readonly options: { flushMs?: number; echo?: (line: string) => void; from?: number };

  constructor(
    sink: (from: number, lines: string[]) => Promise<void>,
    options: { flushMs?: number; echo?: (line: string) => void; from?: number } = {},
  ) {
    this.sink = sink;
    this.options = options;
    this.next = options.from ?? 0;
    if (options.flushMs !== 0) {
      this.timer = setInterval(() => void this.flush(), options.flushMs ?? 2000);
      this.timer.unref?.();
    }
  }

  /** Masks `secret` from now on, and each long line of a multi-line one (a PEM key). */
  addSecret(secret: string | undefined): void {
    if (!secret) return;
    const parts = [
      secret,
      ...secret.split(/\r?\n/).filter((l) => l.length >= 16 && !l.startsWith("-----")),
    ];
    for (const p of parts) {
      if (p.length >= MIN_SECRET_LENGTH && !this.secrets.includes(p)) this.secrets.push(p);
    }
    this.secrets.sort((a, b) => b.length - a.length);
  }

  redact(line: string): string {
    let out = line;
    for (const s of this.secrets) out = out.split(s).join("***");
    return out;
  }

  log(text: string): void {
    for (const raw of text.split(/\r?\n/)) {
      const line = this.redact(raw).slice(0, MAX_LINE);
      this.options.echo?.(line);
      this.buffer.push(line);
    }
    if (this.buffer.length > MAX_BUFFER) {
      const dropped = this.buffer.length - MAX_BUFFER;
      this.buffer.splice(0, dropped);
      this.next += dropped;
    }
    if (this.buffer.length >= MAX_LINES_PER_CALL) void this.flush();
  }

  flush(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      while (this.buffer.length) {
        const lines = this.buffer.slice(0, MAX_LINES_PER_CALL);
        try {
          await this.sink(this.next, lines);
        } catch {
          return;
        }
        this.buffer.splice(0, lines.length);
        this.next += lines.length;
      }
    });
    return this.flushing;
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }
}
