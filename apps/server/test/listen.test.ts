import http from "node:http";
import net from "node:net";
import { afterEach, expect, it } from "vitest";
import { listen, somaxconn, type Listening } from "../src/listen.ts";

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

it("gives the app the connection's peer", async () => {
  const l = await start((_req, peer) => new Response(peer.address() ?? "none"));
  expect(await get(l.port)).toBe("127.0.0.1");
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
