// The server's tests of the same rule (apps/server/test/client-address.test.ts), on the site's copy.
import { describe, expect, it } from "vitest";
import {
  clientAddress,
  DEFAULT_TRUSTED_PROXIES,
  forwardedFor,
  fromTrustedProxy,
  trustedProxyList,
} from "../src/client-address.ts";

const defaults = trustedProxyList(DEFAULT_TRUSTED_PROXIES);

/** The address read for a request from `peer` with this `X-Forwarded-For`. */
const address = (forwarded: string | undefined, peer: string | undefined, trusted?: string[]) =>
  clientAddress(forwarded, peer, trusted ? trustedProxyList(trusted) : defaults);

describe("clientAddress", () => {
  it("skips trusted proxies from the right of X-Forwarded-For", () => {
    // Caddy on the Compose network appended the client it accepted.
    expect(address("198.51.100.4", "172.18.0.5")).toBe("198.51.100.4");
    expect(address("198.51.100.4, 10.0.0.2, 192.168.1.1", "127.0.0.1")).toBe("198.51.100.4");
    // What the client wrote before the first trusted hop is not believed.
    expect(address("1.2.3.4, 198.51.100.4", "172.18.0.5")).toBe("198.51.100.4");
    expect(address(" 2001:db8::9 ,fd00::2", "::1")).toBe("2001:db8::9");
  });

  it("a peer that is not a trusted proxy is the client, whatever it sent", () => {
    expect(address("1.2.3.4", "198.51.100.4")).toBe("198.51.100.4");
    expect(address(undefined, "198.51.100.4")).toBe("198.51.100.4");
    expect(address("1.2.3.4", "::ffff:198.51.100.4")).toBe("198.51.100.4");
  });

  it("an IPv4-mapped peer is its IPv4 address", () => {
    expect(address("198.51.100.4", "::ffff:172.18.0.5")).toBe("198.51.100.4");
  });

  it("with only trusted hops the request came from inside: the leftmost", () => {
    expect(address("10.0.0.7, 10.0.0.2", "127.0.0.1")).toBe("10.0.0.7");
    expect(address(undefined, "127.0.0.1")).toBe("127.0.0.1");
  });

  it("ignores what is not an address, and answers null when nothing names one", () => {
    expect(address("unknown, 198.51.100.4", "10.0.0.1")).toBe("198.51.100.4");
    expect(address("[2001:db8::9]", "10.0.0.1")).toBe("2001:db8::9");
    expect(address(undefined, undefined)).toBeNull();
    expect(address("garbage", undefined)).toBeNull();
    // Without a connection (tests), the header alone.
    expect(address("198.51.100.4, 10.0.0.2", undefined)).toBe("198.51.100.4");
  });

  it("trusts the operator's list instead of the default", () => {
    const trusted = ["203.0.113.0/24", "2001:db8::1"];
    expect(address("198.51.100.4, 203.0.113.9", "203.0.113.10", trusted)).toBe("198.51.100.4");
    expect(address("198.51.100.4", "2001:db8::1", trusted)).toBe("198.51.100.4");
    // The private ranges are no longer trusted.
    expect(address("198.51.100.4", "10.0.0.1", trusted)).toBe("10.0.0.1");
    expect(address("198.51.100.4", "10.0.0.1", [])).toBe("10.0.0.1");
  });

  it("refuses an entry that is not an address or a range", () => {
    expect(() => trustedProxyList(DEFAULT_TRUSTED_PROXIES)).not.toThrow();
    for (const bad of ["proxy.local", "10.0.0.0/33", "::1/129", "10.0.0.0/8/8", "10.0.0.0/x", ""]) {
      expect(() => trustedProxyList([bad]), bad).toThrow(/not an address/);
    }
  });
});

describe("fromTrustedProxy", () => {
  it("believes a trusted peer, and a request without a connection", () => {
    expect(fromTrustedProxy("172.18.0.5", defaults)).toBe(true);
    expect(fromTrustedProxy("::ffff:127.0.0.1", defaults)).toBe(true);
    expect(fromTrustedProxy(undefined, defaults)).toBe(true);
    expect(fromTrustedProxy("198.51.100.4", defaults)).toBe(false);
    expect(fromTrustedProxy("172.18.0.5", trustedProxyList([]))).toBe(false);
  });
});

describe("forwardedFor", () => {
  it("appends the peer to the list received, as a proxy does", () => {
    expect(forwardedFor("198.51.100.4", "172.18.0.5")).toBe("198.51.100.4, 172.18.0.5");
    expect(forwardedFor(undefined, "::ffff:198.51.100.4")).toBe("198.51.100.4");
    expect(forwardedFor("198.51.100.4", undefined)).toBe("198.51.100.4");
    expect(forwardedFor(undefined, undefined)).toBeUndefined();
  });
});
