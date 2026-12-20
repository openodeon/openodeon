import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { safeFetch, type FetchPolicy } from "../../src/media/fetch.ts";

let server: Server;
let port: number;
const body = new Uint8Array(1000).fill(7);

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    const hops = Number(url.searchParams.get("n") ?? 0);
    switch (url.pathname) {
      case "/ok":
        res.writeHead(200, { "content-type": "image/png" }).end(body);
        return;
      case "/redirect":
        res.writeHead(302, { location: `/ok` }).end();
        return;
      case "/loop":
        res.writeHead(301, { location: `/loop?n=${hops + 1}` }).end();
        return;
      case "/to":
        res.writeHead(307, { location: url.searchParams.get("u")! }).end();
        return;
      case "/big":
        res.writeHead(200, { "content-length": "5000" }).end(new Uint8Array(5000));
        return;
      case "/stream": {
        // No Content-Length: the limit applies while reading.
        res.writeHead(200);
        const chunk = new Uint8Array(500);
        let sent = 0;
        const t = setInterval(() => {
          if (sent >= 10 || res.destroyed) {
            clearInterval(t);
            res.end();
            return;
          }
          sent++;
          res.write(chunk);
        }, 5);
        return;
      }
      case "/slow":
        // Never answers.
        return;
      default:
        res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** `img.test` and `other.test` are this machine; only 127.0.0.1 is reachable, on any port. */
const local = (extra: Partial<FetchPolicy> = {}): Partial<FetchPolicy> => ({
  resolve: async (host) => {
    if (host === "img.test" || host === "other.test") return ["127.0.0.1"];
    throw new Error("no such host");
  },
  addressAllowed: (ip) => ip === "127.0.0.1",
  portAllowed: () => true,
  maxBytes: 2000,
  ...extra,
});

const reason = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    const e = err as { code: string; details: { reason?: string; status?: number } };
    return `${e.code}${e.details?.reason ? `:${e.details.reason}` : ""}`;
  }
  return "ok";
};

describe("fetching a URL", () => {
  it("fetches, connecting to the address it checked", async () => {
    // img.test does not resolve in real DNS: only the checked address is used.
    const r = await safeFetch(`http://img.test:${port}/ok`, local());
    expect(r.bytes).toEqual(body);
  });

  it("checks every redirect target", async () => {
    const to = (u: string) => `http://img.test:${port}/to?u=${encodeURIComponent(u)}`;
    expect(await reason(safeFetch(to(`http://127.0.0.2:${port}/ok`), local()))).toBe(
      "url_not_allowed:address",
    );
    expect(await reason(safeFetch(to("http://169.254.169.254/latest/meta-data/"), local()))).toBe(
      "url_not_allowed:address",
    );
    expect(await reason(safeFetch(to("file:///etc/passwd"), local()))).toBe(
      "url_not_allowed:scheme",
    );
    expect((await safeFetch(to(`http://other.test:${port}/ok`), local())).bytes).toEqual(body);
  });
});

describe("what the default rules refuse", () => {
  const refused = async (url: string, policy: Partial<FetchPolicy> = {}) =>
    reason(safeFetch(url, { timeoutMs: 2000, ...policy }));

  it("loopback, private, link-local and other special addresses, however written", async () => {
    for (const u of [
      "http://127.0.0.1/",
      "http://127.1/",
      "http://0x7f.1/",
      "http://2130706433/",
      "http://0.0.0.0/",
      "http://10.1.2.3/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://100.64.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://224.0.0.1/",
      "http://[::1]/",
      "http://[::]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:a9fe:a9fe]/",
      "http://[fe80::1]/",
      "http://[fd00::1]/",
      "http://[64:ff9b::7f00:1]/",
      "https://[2002:7f00:1::]/",
    ]) {
      expect(await refused(u), u).toBe("url_not_allowed:address");
    }
  });

  it("host names that resolve to such an address, even among public ones", async () => {
    const resolve = async (host: string) =>
      host === "localhost"
        ? ["127.0.0.1", "::1"]
        : host === "mixed.test"
          ? ["93.184.215.14", "10.0.0.5"]
          : ["fd12::1"];
    expect(await refused("http://localhost/", { resolve })).toBe("url_not_allowed:address");
    expect(await refused("http://mixed.test/", { resolve })).toBe("url_not_allowed:address");
    expect(await refused("https://v6.test/", { resolve })).toBe("url_not_allowed:address");
    // The real resolver too.
    expect(await refused("http://localhost/")).toBe("url_not_allowed:address");
  });
});
