// The commercial license token: what verifies, what does not, and what a license gives.
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  checkLicense,
  createLicenseGate,
  describeLicense,
  LICENSE_KEYS,
  LICENSE_PREFIX,
  licenseGives,
  type LicenseKey,
} from "../src/license/index.ts";

const pair = generateKeyPairSync("ed25519");
const KEYS: LicenseKey[] = [
  {
    kid: "test",
    publicKey: pair.publicKey
      .export({ format: "der", type: "spki" })
      .subarray(-32)
      .toString("base64"),
  },
];
const NOW = new Date("2027-03-01T12:00:00Z");

function token(payload: Record<string, unknown>, key = pair.privateKey): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${LICENSE_PREFIX}${body}.${sign(null, Buffer.from(body, "utf8"), key).toString("base64url")}`;
}

const payload = (over: Record<string, unknown> = {}) => ({
  v: 1,
  kid: "test",
  licensee: "Agency Example",
  features: ["white_label"],
  issuedAt: "2027-01-01T00:00:00.000Z",
  expiresAt: "2028-01-01T00:00:00.000Z",
  ...over,
});

describe("a license token", () => {
  it("verifies against the key it names and gives its features until it ends", () => {
    const t = token(payload());
    expect(checkLicense(t, NOW, KEYS)).toEqual({
      ok: true,
      license: {
        kid: "test",
        licensee: "Agency Example",
        features: ["white_label"],
        issuedAt: "2027-01-01T00:00:00.000Z",
        expiresAt: "2028-01-01T00:00:00.000Z",
      },
    });
    expect(licenseGives(t, "white_label", NOW, KEYS)).toBe(true);
    expect(licenseGives(` ${t}\n`, "white_label", NOW, KEYS)).toBe(true);
    // The instant it ends is past it.
    const end = new Date("2028-01-01T00:00:00Z");
    expect(checkLicense(t, end, KEYS)).toEqual({ ok: false, reason: "expired" });
    expect(licenseGives(t, "white_label", end, KEYS)).toBe(false);
  });

  it("has no end when it names none", () => {
    const t = token(payload({ expiresAt: null }));
    expect(licenseGives(t, "white_label", new Date("2099-01-01T00:00:00Z"), KEYS)).toBe(true);
  });

  it("gives nothing it does not list, and ignores a feature this release does not know", () => {
    const t = token(payload({ features: ["priority_support"] }));
    const r = checkLicense(t, NOW, KEYS);
    expect(r.ok && r.license.features).toEqual([]);
    expect(licenseGives(t, "white_label", NOW, KEYS)).toBe(false);
  });

  it("is refused when its payload was changed, or another key signed it", () => {
    const t = token(payload());
    const [, sig] = t.slice(LICENSE_PREFIX.length).split(".");
    const forged = Buffer.from(JSON.stringify(payload({ expiresAt: null })), "utf8").toString(
      "base64url",
    );
    expect(checkLicense(`${LICENSE_PREFIX}${forged}.${sig}`, NOW, KEYS)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(checkLicense(token(payload(), other), NOW, KEYS)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("is refused under a key name the server does not hold: openodeon's own keys do not know the test's", () => {
    expect(checkLicense(token(payload({ kid: "gone" })), NOW, KEYS)).toEqual({
      ok: false,
      reason: "unknown_key",
    });
    expect(checkLicense(token(payload()), NOW)).toEqual({ ok: false, reason: "unknown_key" });
    expect(checkLicense(token(payload({ kid: LICENSE_KEYS[0]!.kid })), NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("is malformed without its prefix, its two parts or a readable payload", () => {
    const t = token(payload());
    for (const bad of [
      "",
      "odeon_op_abc",
      t.slice(LICENSE_PREFIX.length),
      `${t}.extra`,
      `${LICENSE_PREFIX}bm90IGpzb24.c2ln`,
      token(payload({ v: 2 })),
      token(payload({ licensee: "" })),
      token(payload({ issuedAt: "yesterday" })),
      token(payload({ expiresAt: "2028-01-01" })),
      token(payload({ features: "white_label" })),
    ]) {
      expect(checkLicense(bad, NOW, KEYS)).toEqual({ ok: false, reason: "malformed" });
    }
  });
});

describe("the install's license", () => {
  it("gives nothing without a token", () => {
    expect(createLicenseGate(undefined).whiteLabel()).toBe(false);
    expect(createLicenseGate("").whiteLabel()).toBe(false);
    expect(describeLicense(undefined, NOW)).toBeNull();
  });

  it("is checked at each use, so it ends without a restart", () => {
    let now = NOW;
    const gate = createLicenseGate(token(payload()), { now: () => now, keys: KEYS });
    expect(gate.whiteLabel()).toBe(true);
    now = new Date("2028-06-01T00:00:00Z");
    expect(gate.whiteLabel()).toBe(false);
  });

  it("is described for the operator, valid or not", () => {
    expect(describeLicense(token(payload()), NOW, KEYS)).toEqual({
      valid: true,
      reason: null,
      licensee: "Agency Example",
      features: ["white_label"],
      expiresAt: "2028-01-01T00:00:00.000Z",
    });
    expect(describeLicense("nonsense", NOW, KEYS)).toEqual({
      valid: false,
      reason: "malformed",
      licensee: null,
      features: [],
      expiresAt: null,
    });
  });
});
