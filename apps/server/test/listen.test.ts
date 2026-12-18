import { readFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { afterEach, expect, it } from "vitest";
import {
  KEEP_ALIVE_S,
  listen,
  listenersFor,
  MAX_LISTENERS,
  SOCKET_BACKLOG,
  somaxconn,
  type Listening,
  type Peer,
} from "../src/listen.ts";

const open: Listening[] = [];
afterEach(() => {
  for (const l of open.splice(0)) l.cut();
});

async function start(
  fetch: Parameters<typeof listen>[0] = () => new Response("ok"),
  backlog = 4096,
): Promise<Listening> {
  const l = listen(fetch, {
    port: 0,
    hostname: "127.0.0.1",
    backlog,
    maxBacklog: await somaxconn(),
  });
  open.push(l);
  return l;
}

/** One request on a connection of its own, as a phone opening the app makes. */
function get(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get({ port, host: "127.0.0.1", path: "/", agent: false }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c.toString()));
      res.on("end", () => resolve(body));
    });
    req.on("error", reject);
  });
}

it("listens on as many sockets as hold the backlog, on Linux", () => {
  const linux = process.platform === "linux";
  expect(listenersFor(65_535, 65_535)).toBe(linux ? MAX_LISTENERS : 1);
  expect(listenersFor(65_535, 4096)).toBe(linux ? 8 : 1);
  expect(listenersFor(65_535, null)).toBe(linux ? MAX_LISTENERS : 1);
  expect(listenersFor(1, 4096)).toBe(1);
  expect(listenersFor(1_000_000, 1_000_000)).toBe(linux ? MAX_LISTENERS : 1);
});

it("serves the app from every socket", async () => {
  const l = await start();
  expect(l.listeners).toBe(listenersFor(4096, await somaxconn()));
  expect(l.backlog).toBe(l.listeners * Math.min(SOCKET_BACKLOG, (await somaxconn()) ?? Infinity));
  // Enough connections that the kernel hands some to most sockets: each one reaches the app.
  // Fewer than 128, macOS's default somaxconn, which resets connections past it.
  const bodies = await Promise.all(Array.from({ length: 100 }, () => get(l.port)));
  expect(new Set(bodies)).toEqual(new Set(["ok"]));
});

it("gives the app the connection's peer", async () => {
  const l = await start((_req, peer) => new Response(peer.address() ?? "none"));
  expect(await get(l.port)).toBe("127.0.0.1");
});

// Hono's body limit reads a body without a length and puts another Request in place of the
// one the listener accepted: the peer is still that of the connection.
it("knows the peer of a request whose body has no length", async () => {
  const app = new Hono<{ Bindings: Peer }>();
  app.use(bodyLimit({ maxSize: 1024 }));
  app.post("/", async (c) => c.text(`${await c.req.text()} ${c.env.address()}`));
  const l = await start(app.fetch);
  const answer = await new Promise<string>((resolve, reject) => {
    const req = http.request(
      { port: l.port, host: "127.0.0.1", path: "/", method: "POST", agent: false },
      (res) => {
        let body = "";
        res.on("data", (c: Buffer) => (body += c.toString()));
        res.on("end", () => resolve(body));
      },
    );
    req.on("error", reject);
    // No Content-Length: sent chunked.
    req.write("hello");
    req.end();
  });
  expect(answer).toBe("hello 127.0.0.1");
});

it("stops once the requests in flight are answered, and closes idle connections", async () => {
  let answer = () => {};
  let asked = () => {};
  const arrived = new Promise<void>((r) => (asked = r));
  const l = await start((req) => {
    if (new URL(req.url).pathname !== "/slow") return new Response("ok");
    asked();
    return new Promise<Response>((r) => (answer = () => r(new Response("late"))));
  });
  // A keep-alive connection that has been answered and waits for its next request.
  const idle = net.connect({ port: l.port, host: "127.0.0.1" });
  const idleClosed = new Promise<void>((r) => idle.once("close", () => r()));
  await new Promise<void>((resolve) => {
    idle.once("data", () => resolve());
    idle.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
  });
  const slow = fetch(`http://127.0.0.1:${l.port}/slow`);
  await arrived;

  let stopped = false;
  open.splice(open.indexOf(l), 1);
  const done = l.stop().then(() => (stopped = true));
  await idleClosed;
  await new Promise((r) => setTimeout(r, 100));
  expect(stopped).toBe(false);
  answer();
  expect(await (await slow).text()).toBe("late");
  await done;
  expect(stopped).toBe(true);
  await expect(get(l.port)).rejects.toThrow();
});

it("cuts the connections that are left", async () => {
  const l = await start(() => new Promise<Response>(() => {}));
  const so = net.connect({ port: l.port, host: "127.0.0.1" });
  const closed = new Promise<void>((r) => so.once("close", () => r()));
  await new Promise<void>((r) => so.once("connect", () => r()));
  so.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
  await new Promise((r) => setTimeout(r, 50));
  l.cut();
  await closed;
});

// The sockets' backlogs hold a burst of connections while the loop computes: past them the
// kernel drops the SYNs and clients retry seconds later.
it.runIf(process.platform === "linux")(
  "holds a burst of connections while the event loop is blocked",
  async () => {
    const burst = Math.min(2000, (await somaxconn()) ?? 0);
    if (burst < 1000) return;
    // Twice the burst: the kernel spreads connections over the sockets by a hash, not evenly.
    const l = await start(undefined, burst * 2);
    const before = await listenDrops();
    const sockets: net.Socket[] = [];
    const connected = Promise.all(
      Array.from({ length: burst }, () => {
        const s = net.connect({ port: l.port, host: "127.0.0.1" });
        sockets.push(s);
        return new Promise<void>((resolve, reject) => {
          s.once("connect", () => resolve());
          s.once("error", reject);
        });
      }),
    );
    // Let the connects go out, then keep this process's loop from accepting for a while.
    await new Promise((r) => setTimeout(r, 50));
    const until = Date.now() + 300;
    while (Date.now() < until);
    await connected;
    expect((await listenDrops()) - before).toBe(0);
    for (const s of sockets) s.destroy();
  },
);

async function listenDrops(): Promise<number> {
  const lines = (await readFile("/proc/net/netstat", "utf8")).split("\n");
  const i = lines.findIndex((l) => l.startsWith("TcpExt:"));
  const keys = lines[i]!.split(/\s+/);
  const vals = lines[i + 1]!.split(/\s+/);
  return Number(vals[keys.indexOf("ListenDrops")]);
}

it("keeps an idle connection open, and for longer than a proxy in front reuses it", async () => {
  expect(KEEP_ALIVE_S).toBeGreaterThan(120);
  // Bun's most.
  expect(KEEP_ALIVE_S).toBeLessThanOrEqual(255);
  // Past Bun's own ten seconds, the connection still answers.
  const l = await start();
  const so = net.connect({ port: l.port, host: "127.0.0.1" });
  const request = () =>
    new Promise<string>((resolve) => {
      so.once("data", (d: Buffer) => resolve(d.toString()));
      so.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
    });
  expect(await request()).toMatch(/^HTTP\/1\.1 200/);
  await new Promise((r) => setTimeout(r, 13_000));
  expect(await request()).toMatch(/^HTTP\/1\.1 200/);
  so.destroy();
}, 20_000);
