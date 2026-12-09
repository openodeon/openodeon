import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  clientAddress,
  DEFAULT_TRUSTED_PROXIES,
  trustedProxies,
  trustedProxyList,
} from "../src/client-address.ts";

/** The address the helper reads for a request from `peer` with this `X-Forwarded-For`. */
async function address(
  forwarded: string | undefined,
  peer: string | undefined,
  trusted?: string[],
): Promise<string | null> {
  const app = new Hono();
  if (trusted) app.use(trustedProxies(trusted));
  app.get("/", (c) => c.json({ address: clientAddress(c) }));
  const res = await app.request(
    "http://server/",
    { headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded } },
    peer === undefined ? undefined : { incoming: { socket: { remoteAddress: peer } } },
  );
  return ((await res.json()) as { address: string | null }).address;
}

describe("clientAddress", () => {
  it("skips trusted proxies from the right of X-Forwarded-For", async () => {
    // Caddy on the Compose network appended the client it accepted.
    expect(await address("198.51.100.4", "172.18.0.5")).toBe("198.51.100.4");
    expect(await address("198.51.100.4, 10.0.0.2, 192.168.1.1", "127.0.0.1")).toBe("198.51.100.4");
    // What the client wrote before the first trusted hop is not believed.
    expect(await address("1.2.3.4, 198.51.100.4", "172.18.0.5")).toBe("198.51.100.4");
    expect(await address(" 2001:db8::9 ,fd00::2", "::1")).toBe("2001:db8::9");
  });

  it("a peer that is not a trusted proxy is the client, whatever it sent", async () => {
    expect(await address("1.2.3.4", "198.51.100.4")).toBe("198.51.100.4");
    expect(await address(undefined, "198.51.100.4")).toBe("198.51.100.4");
    expect(await address("1.2.3.4", "::ffff:198.51.100.4")).toBe("198.51.100.4");
  });

  it("an IPv4-mapped peer is its IPv4 address", async () => {
    expect(await address("198.51.100.4", "::ffff:172.18.0.5")).toBe("198.51.100.4");
  });

  it("with only trusted hops the request came from inside: the leftmost", async () => {
    expect(await address("10.0.0.7, 10.0.0.2", "127.0.0.1")).toBe("10.0.0.7");
    expect(await address(undefined, "127.0.0.1")).toBe("127.0.0.1");
  });

  it("ignores what is not an address, and answers null when nothing names one", async () => {
    expect(await address("unknown, 198.51.100.4", "10.0.0.1")).toBe("198.51.100.4");
    expect(await address("[2001:db8::9]", "10.0.0.1")).toBe("2001:db8::9");
    expect(await address(undefined, undefined)).toBeNull();
    expect(await address("garbage", undefined)).toBeNull();
    // Without a connection (tests), the header alone.
    expect(await address("198.51.100.4, 10.0.0.2", undefined)).toBe("198.51.100.4");
  });

  it("trusts the operator's list instead of the default", async () => {
    const trusted = ["203.0.113.0/24", "2001:db8::1"];
    expect(await address("198.51.100.4, 203.0.113.9", "203.0.113.10", trusted)).toBe(
      "198.51.100.4",
    );
    expect(await address("198.51.100.4", "2001:db8::1", trusted)).toBe("198.51.100.4");
    // The private ranges are no longer trusted.
    expect(await address("198.51.100.4", "10.0.0.1", trusted)).toBe("10.0.0.1");
    expect(await address("198.51.100.4", "10.0.0.1", [])).toBe("10.0.0.1");
  });

  it("refuses an entry that is not an address or a range", () => {
    expect(() => trustedProxyList(DEFAULT_TRUSTED_PROXIES)).not.toThrow();
    for (const bad of ["proxy.local", "10.0.0.0/33", "::1/129", "10.0.0.0/8/8", "10.0.0.0/x", ""]) {
      expect(() => trustedProxyList([bad]), bad).toThrow(/not an address/);
    }
  });
});
