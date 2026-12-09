// `--lan` (`lanUrl` in `src/stack.ts`): the address the links name is the first IPv4 one a phone on
// the same network can reach.
import type { NetworkInterfaceInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { lanUrl, PORTS } from "../src/stack.ts";

const address = (address: string, o: Partial<NetworkInterfaceInfo> = {}) =>
  ({ address, family: "IPv4", internal: false, ...o }) as NetworkInterfaceInfo;

describe("lanUrl", () => {
  it("skips the loopback, IPv6 and link-local addresses", () => {
    expect(
      lanUrl({
        lo0: [address("127.0.0.1", { internal: true })],
        en5: [address("169.254.12.7")],
        en0: [address("fe80::1", { family: "IPv6" }), address("192.168.1.20")],
        utun4: [address("10.8.0.2")],
      }),
    ).toBe(`http://192.168.1.20:${PORTS.server}`);
  });

  it("says so when this machine is on no network", () => {
    expect(() => lanUrl({ lo0: [address("127.0.0.1", { internal: true })] })).toThrow(/--lan/);
  });
});
