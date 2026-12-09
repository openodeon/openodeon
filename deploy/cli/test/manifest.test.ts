import { describe, expect, it } from "vitest";
import { parseManifest } from "../src/manifest.ts";

const digest = "a".repeat(64);
export const validManifest = {
  manifestVersion: 1,
  version: "0.2.0",
  channel: "stable",
  releasedAt: "2026-12-01T10:00:00Z",
  images: { server: `ghcr.io/example/server@sha256:${digest}` },
  migrations: { head: 6, checksums: { "6": "b".repeat(64) } },
  minPreviousVersion: "0.1.0",
  protocols: { served: [1] },
  lts: false,
  upgradeNote: "docs/upgrades/0.2.0.md",
};

describe("release manifest", () => {
  it("accepts a valid manifest", () => {
    expect(parseManifest(validManifest).version).toBe("0.2.0");
  });

  it("accepts a local image id and a null minPreviousVersion", () => {
    const m = parseManifest({
      ...validManifest,
      images: { server: `sha256:${digest}` },
      minPreviousVersion: null,
    });
    expect(m.images.server).toBe(`sha256:${digest}`);
  });

  it.each([
    ["an unknown manifestVersion", { manifestVersion: 2 }],
    ["a tag instead of a digest", { images: { server: "ghcr.io/example/server:0.2.0" } }],
    ["a missing server image", { images: {} }],
    ["a bad version", { version: "v0.2" }],
    ["an unknown channel", { channel: "nightly" }],
    ["an upgrade note for another version", { upgradeNote: "docs/upgrades/0.1.0.md" }],
    ["an unknown field", { extra: true }],
    ["no protocols", { protocols: { served: [] } }],
  ])("rejects %s", (_, patch) => {
    expect(() => parseManifest({ ...validManifest, ...patch })).toThrow(/invalid release manifest/);
  });
});
