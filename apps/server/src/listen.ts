import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import net, { type AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";

type Fetch = Parameters<typeof createAdaptorServer>[0]["fetch"];

/**
 * Listening sockets on the same port (Linux, `SO_REUSEPORT`). Node accepts one connection per
 * listening socket per turn of its event loop, so with one socket a busy loop accepts a few
 * hundred connections a second while thousands wait in the kernel's queue. The kernel
 * spreads new connections over the sockets; every one feeds the same HTTP server.
 *
 * Sixteen is measured: a test server with eight sockets accepted eight connections per turn, and
 * with sixteen the queue of 16,000 connections opened in the second after a live event was empty
 * three seconds later.
 */
export const ACCEPTORS = 16;

export interface Listening {
  /** The HTTP server every connection is handed to. */
  server: Server;
  /** Listening sockets: `ACCEPTORS` on Linux, 1 elsewhere. */
  acceptors: number;
  /**
   * Stops accepting on every socket; `done` runs once every connection, from any socket, closed.
   */
  close(done: () => void): void;
}

/**
 * How long the server keeps an idle connection open. A reverse proxy in front keeps its
 * connections to the server and sends the next request on one: Caddy for two minutes. Node's
 * default is five seconds, so a request the proxy sent on a connection the server was closing
 * was reset, and the proxy answered 502 for a request it may not send twice (an upload, any
 * POST). The server holds its idle connections longer than the proxy does.
 */
export const KEEP_ALIVE_MS = 150_000;

/**
 * Starts the HTTP server with an explicit listen backlog. `@hono/node-server`'s
 * `serve()` takes none, so Node's default of 511 applied: thousands of apps connecting in the
 * same second after a live event overflowed it, and the kernel dropped their SYNs.
 *
 * The backlog needs the acceptors beside it. With a backlog of 65,535 and one socket nothing was
 * dropped, but 6,000 to 7,500 connections waited in the queue for ten seconds and feed p95 after
 * a change rose from 2.5 s to 13 s: clients the kernel had dropped retried after 1 to 3 s, sooner
 * than one socket accepted the queued ones.
 */
export function listen(
  fetch: Fetch,
  o: { port: number; hostname?: string; backlog: number; acceptors?: number },
  onListening?: (info: AddressInfo) => void,
): Listening {
  const server = createAdaptorServer({ fetch }) as Server;
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  const acceptors = process.platform === "linux" ? Math.max(1, o.acceptors ?? ACCEPTORS) : 1;
  const reusePort = acceptors > 1;
  const extra: net.Server[] = [];
  let open = 0;
  let closing: (() => void) | null = null;
  const settle = () => {
    if (closing && open === 0) {
      const done = closing;
      closing = null;
      done();
    }
  };
  // Every connection, from whichever socket accepted it, is counted until it closes.
  server.on("connection", (s: net.Socket) => {
    open++;
    s.once("close", () => {
      open--;
      settle();
    });
  });
  server.listen({ port: o.port, host: o.hostname, backlog: o.backlog, reusePort }, () => {
    const info = server.address() as AddressInfo;
    for (let i = 1; i < acceptors; i++) {
      const s = net.createServer((sock) => server.emit("connection", sock));
      s.listen({ port: info.port, host: o.hostname, backlog: o.backlog, reusePort });
      extra.push(s);
    }
    onListening?.(info);
  });
  return {
    server,
    acceptors,
    close(done) {
      closing = done;
      for (const s of extra) s.close();
      server.close();
      settle();
    },
  };
}

/** The kernel's cap on any listen backlog (`net.core.somaxconn`), or null when not on Linux. */
export async function somaxconn(): Promise<number | null> {
  try {
    const n = Number((await readFile("/proc/sys/net/core/somaxconn", "utf8")).trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
