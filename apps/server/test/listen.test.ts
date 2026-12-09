import { readFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { afterEach, expect, it } from "vitest";
import { ACCEPTORS, KEEP_ALIVE_MS, listen, somaxconn, type Listening } from "../src/listen.ts";

const open: Listening[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((l) => new Promise<void>((r) => l.close(r))));
});

function start(backlog = 1024): Promise<{ l: Listening; port: number }> {
  return new Promise((resolve) => {
    const l = listen(
      () => new Response("ok"),
      { port: 0, hostname: "127.0.0.1", backlog },
      (info) => resolve({ l, port: info.port }),
    );
    open.push(l);
  });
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

it("serves the app, on several accepting sockets on Linux", async () => {
  const { l, port } = await start();
  expect(l.acceptors).toBe(process.platform === "linux" ? ACCEPTORS : 1);
  // Enough connections that the kernel hands some to most sockets: each one reaches the app.
  // Fewer than 128, macOS's default somaxconn, which resets connections past it.
  const bodies = await Promise.all(Array.from({ length: 100 }, () => get(port)));
  expect(new Set(bodies)).toEqual(new Set(["ok"]));
});

it("closes once the last connection, from any socket, has closed", async () => {
  const { l, port } = await start();
  const sockets = await Promise.all(
    Array.from(
      { length: 50 },
      () =>
        new Promise<net.Socket>((resolve) => {
          const s = net.connect({ port, host: "127.0.0.1" }, () => resolve(s));
        }),
    ),
  );
  // Accepted on the server's side before closing.
  await new Promise((r) => setTimeout(r, 100));
  let closed = false;
  open.splice(open.indexOf(l), 1);
  const done = new Promise<void>((r) =>
    l.close(() => {
      closed = true;
      r();
    }),
  );
  await new Promise((r) => setTimeout(r, 100));
  expect(closed).toBe(false);
  for (const s of sockets) s.destroy();
  await done;
  expect(closed).toBe(true);
});

// The backlog is what holds a burst of connections while the event loop is busy: with Node's
// default of 511 the kernel drops the SYNs past it and clients retry seconds later.
it.runIf(process.platform === "linux")(
  "holds a burst of connections while the event loop is blocked",
  async () => {
    const burst = Math.min(2000, (await somaxconn()) ?? 0);
    if (burst < 1000) return;
    const { port } = await start(burst + 100);
    const before = await listenDrops();
    const sockets: net.Socket[] = [];
    const connected = Promise.all(
      Array.from({ length: burst }, () => {
        const s = net.connect({ port, host: "127.0.0.1" });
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

it("keeps an idle connection longer than the two minutes a proxy in front reuses it for", async () => {
  const { l } = await start();
  expect(KEEP_ALIVE_MS).toBeGreaterThan(120_000);
  expect((l.server as http.Server).keepAliveTimeout).toBe(KEEP_ALIVE_MS);
});
