import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { clientAddress, trustedProxies } from "../src/client-address.ts";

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
    peer === undefined ? undefined : { address: () => peer },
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
});
