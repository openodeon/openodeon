// The rule the server applies too (apps/server/src/client-address.ts), on the site's copy.
import { describe, expect, it } from "vitest";
import { clientAddress, DEFAULT_TRUSTED_PROXIES, trustedProxyList } from "../src/client-address.ts";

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

  it("refuses an entry that is not an address or a range", () => {
    expect(() => trustedProxyList(DEFAULT_TRUSTED_PROXIES)).not.toThrow();
    for (const bad of ["proxy.local", "10.0.0.0/33", "::1/129", "10.0.0.0/8/8", "10.0.0.0/x", ""]) {
      expect(() => trustedProxyList([bad]), bad).toThrow(/not an address/);
    }
  });
});
