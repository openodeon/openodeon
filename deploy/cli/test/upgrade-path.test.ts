import { describe, expect, it } from "vitest";
import { compareVersions, upgradePath, type ReleaseNode } from "../src/upgrade-path.ts";

const r = (
  version: string,
  minPreviousVersion: string | null = null,
  channel: ReleaseNode["channel"] = "stable",
): ReleaseNode => ({
  version,
  channel,
  minPreviousVersion,
});

describe("compareVersions", () => {
  it("orders by semver precedence", () => {
    const sorted = [
      "1.0.0",
      "0.10.0",
      "1.0.0-beta.2",
      "0.2.0",
      "1.0.0-beta.10",
      "1.0.0-alpha",
      "0.2.1",
    ].sort(compareVersions);
    expect(sorted).toEqual([
      "0.2.0",
      "0.2.1",
      "0.10.0",
      "1.0.0-alpha",
      "1.0.0-beta.2",
      "1.0.0-beta.10",
      "1.0.0",
    ]);
  });
});

describe("upgradePath", () => {
  it("jumps straight to the latest inside a major", () => {
    expect(
      upgradePath("1.1.0", [r("1.0.0"), r("1.1.0"), r("1.2.0"), r("1.3.0"), r("1.4.2")]),
    ).toEqual(["1.4.2"]);
  });

  it("is empty when already at the target", () => {
    expect(upgradePath("1.4.2", [r("1.4.2")])).toEqual([]);
  });

  it("steps through the last release of each major", () => {
    const all = [
      r("1.0.0"),
      r("1.5.0"),
      r("1.6.1"),
      r("2.0.0"),
      r("2.3.0"),
      r("3.0.0"),
      r("3.1.0"),
    ];
    expect(upgradePath("1.2.0", all)).toEqual(["1.6.1", "2.3.0", "3.1.0"]);
    expect(upgradePath("1.6.1", all)).toEqual(["2.3.0", "3.1.0"]);
    expect(upgradePath("1.2.0", all, { to: "2.0.0" })).toEqual(["1.6.1", "2.0.0"]);
  });

  it("works for 0.x the same way", () => {
    expect(upgradePath("0.1.0", [r("0.1.0"), r("0.2.0", "0.1.0"), r("0.3.0", "0.1.0")])).toEqual([
      "0.3.0",
    ]);
  });

  it("respects minPreviousVersion by stopping at the newest release that allows the jump", () => {
    const all = [r("1.0.0"), r("1.2.0"), r("1.3.0", "1.1.0"), r("1.5.0", "1.3.0")];
    expect(upgradePath("1.0.0", all)).toEqual(["1.2.0", "1.3.0", "1.5.0"]);
    expect(upgradePath("1.1.0", all)).toEqual(["1.3.0", "1.5.0"]);
  });

  it("applies minPreviousVersion across a major too", () => {
    const all = [r("1.0.0"), r("1.9.0"), r("2.0.0", "1.9.0"), r("2.2.0", "1.9.0")];
    expect(upgradePath("1.0.0", all)).toEqual(["1.9.0", "2.2.0"]);
  });

  it("fails when no release allows the jump", () => {
    expect(() => upgradePath("1.0.0", [r("1.0.0"), r("1.1.0", "1.0.5")])).toThrow(
      /no supported upgrade path/,
    );
  });

  it("fails when a major is missing on the way", () => {
    expect(() => upgradePath("1.0.0", [r("1.0.0"), r("3.0.0")])).toThrow(/no release for major 2/);
  });

  it("only sees releases of the channel and the more stable ones", () => {
    const all = [
      r("1.0.0"),
      r("1.1.0"),
      r("1.2.0-beta.1", null, "beta"),
      r("1.3.0-rc.0", null, "edge"),
    ];
    expect(upgradePath("1.0.0", all)).toEqual(["1.1.0"]);
    expect(upgradePath("1.0.0", all, { channel: "beta" })).toEqual(["1.2.0-beta.1"]);
    expect(upgradePath("1.0.0", all, { channel: "edge" })).toEqual(["1.3.0-rc.0"]);
    expect(() => upgradePath("1.0.0", all, { to: "1.2.0-beta.1" })).toThrow(
      /no stable release manifest/,
    );
  });

  it("refuses a downgrade and an unknown target", () => {
    expect(() => upgradePath("1.2.0", [r("1.1.0")], { to: "1.1.0" })).toThrow(
      /downgrades are not supported/,
    );
    expect(() => upgradePath("1.2.0", [r("1.3.0")], { to: "1.4.0" })).toThrow(
      /no stable release manifest for 1.4.0/,
    );
  });
});
