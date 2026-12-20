// Manifest signatures and the release keyring: cosign bundles made by the release signer
// (scripts/release/sign.sh) for keys whose signatures stay out of the transparency log, checked
// against a keyring and its rotation statements.
// Nothing here talks to Rekor. Needs cosign; skipped without it.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadManifest } from "../src/manifest.ts";
import {
  applyRotations,
  findRotations,
  verifySignature,
  verifyWithKeyring,
  type ReleaseKey,
  type ReleaseKeyring,
  type RotationStatement,
} from "../src/release-keys.ts";

const validManifest = {
  manifestVersion: 1,
  version: "0.2.0",
  channel: "stable",
  releasedAt: "2026-12-01T10:00:00Z",
  images: { server: `sha256:${"a".repeat(64)}` },
  migrations: { head: 1 },
  minPreviousVersion: null,
  protocols: { served: [1] },
  lts: false,
  upgradeNote: "docs/upgrades/0.2.0.md",
};
const repo = join(import.meta.dirname, "..", "..", "..");
const hasCosign = spawnSync("cosign", ["version"], { stdio: "ignore" }).status === 0;
const tmp = mkdtempSync(join(tmpdir(), "odeon-sig-"));
const file = join(tmp, "manifest.json");
const env = { ...process.env, COSIGN_PASSWORD: "" };
const KEYS = ["release", "other", "next"];
/** The keyring sign.sh looks the signing key up in: every test key, none logging. */
const signerKeyring = join(tmp, "signer-keys.json");

function keyPair(prefix: string) {
  const r = spawnSync("cosign", ["generate-key-pair", "--output-key-prefix", prefix], {
    cwd: tmp,
    env,
  });
  if (r.status !== 0) throw new Error(String(r.stderr));
}

function signer(prefix: string, files: string[], keyring = signerKeyring) {
  return spawnSync(
    "sh",
    [
      join(repo, "scripts", "release", "sign.sh"),
      "--key",
      join(tmp, `${prefix}.key`),
      "--keyring",
      keyring,
      ...files,
    ],
    { env, encoding: "utf8" },
  );
}

function sign(prefix: string, ...files: string[]) {
  const r = signer(prefix, files);
  if (r.status !== 0) throw new Error(r.stderr);
}

const key = (
  id: string,
  validFrom: string,
  validUntil: string | null = null,
  transparencyLog = false,
): ReleaseKey => ({
  id,
  publicKey: readFileSync(join(tmp, `${id}.pub`), "utf8"),
  validFrom,
  validUntil,
  transparencyLog,
  development: false,
});
const ring = (...keys: ReleaseKey[]): ReleaseKeyring => ({ keyringVersion: 1, keys });
const online = (keyring: ReleaseKeyring) => ({ keyring, offline: false });
const NOW = new Date("2026-11-19T00:00:00Z");

describe.skipIf(!hasCosign)("signatures", () => {
  beforeAll(() => {
    for (const k of KEYS) keyPair(k);
    writeFileSync(
      signerKeyring,
      JSON.stringify(ring(...KEYS.map((k) => key(k, "2026-01-01T00:00:00Z")))),
    );
    writeFileSync(file, '{"version":"0.1.0"}\n');
    sign("release", file);
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it("requires the log entry exactly for keys that declare it, and not under --offline", async () => {
    const logging = ring(key("release", "2026-01-01T00:00:00Z", null, true));
    await expect(verifyWithKeyring(file, online(logging))).rejects.toMatchObject({
      code: "bad_signature",
    });
    expect((await verifyWithKeyring(file, { keyring: logging, offline: true })).key.id).toBe(
      "release",
    );
    const quiet = ring(key("release", "2026-01-01T00:00:00Z"));
    expect(await verifyWithKeyring(file, online(quiet))).toMatchObject({
      key: { id: "release" },
      loggedAt: null,
    });
  });

  it("refuses another key, a changed file and a missing bundle", async () => {
    await expect(
      verifySignature(file, { key: join(tmp, "other.pub"), tlog: false }),
    ).rejects.toMatchObject({ code: "bad_signature" });

    const changed = join(tmp, "changed.json");
    writeFileSync(changed, '{"version":"9.9.9"}\n');
    copyFileSync(`${file}.bundle`, `${changed}.bundle`);
    await expect(
      verifySignature(changed, { key: join(tmp, "release.pub"), tlog: false }),
    ).rejects.toMatchObject({ code: "bad_signature" });

    const unsigned = join(tmp, "unsigned.json");
    writeFileSync(unsigned, "{}\n");
    await expect(
      verifySignature(unsigned, { key: join(tmp, "release.pub"), tlog: false }),
    ).rejects.toMatchObject({ code: "unsigned_manifest" });
  });

  it("trusts a key for releases made while it was valid only", async () => {
    const dir = join(tmp, "releases", validManifest.version);
    mkdirSync(dir, { recursive: true });
    const manifest = join(dir, "manifest.json");
    writeFileSync(manifest, JSON.stringify(validManifest)); // released 2026-12-01
    sign("release", manifest);
    const at = (validFrom: string, validUntil: string | null) =>
      online(ring(key("release", validFrom, validUntil)));
    expect((await loadManifest(manifest, at("2026-01-01T00:00:00Z", null))).version).toBe("0.2.0");
    await expect(
      loadManifest(manifest, at("2026-01-01T00:00:00Z", "2026-06-01T00:00:00Z")),
    ).rejects.toMatchObject({ code: "bad_signature" });
    await expect(loadManifest(manifest, at("2027-01-01T00:00:00Z", null))).rejects.toMatchObject({
      code: "bad_signature",
    });
  });

  it("lets a development key sign prereleases only", async () => {
    const dev = online(ring({ ...key("release", "2026-01-01T00:00:00Z"), development: true }));
    const full = join(tmp, "releases", validManifest.version, "manifest.json");
    await expect(loadManifest(full, dev)).rejects.toMatchObject({
      code: "bad_signature",
      message: expect.stringMatching(/development key release, which signs prereleases only/),
    });
    const version = "0.2.0-rc.1";
    const dir = join(tmp, "releases", version);
    mkdirSync(dir, { recursive: true });
    const pre = join(dir, "manifest.json");
    writeFileSync(
      pre,
      JSON.stringify({ ...validManifest, version, upgradeNote: `docs/upgrades/${version}.md` }),
    );
    sign("release", pre);
    expect((await loadManifest(pre, dev)).version).toBe(version);
  });

  describe("rotation statements", () => {
    const releases = join(tmp, "rotations");
    const statement = (
      id: string,
      signedBy: string,
      validFrom: string,
      retire: RotationStatement["retire"] = null,
      name = id,
    ) => {
      mkdirSync(join(releases, "keys"), { recursive: true });
      const f = join(releases, "keys", `${name}.json`);
      const s: RotationStatement = {
        statementVersion: 1,
        signedBy,
        key: key(id, validFrom),
        retire,
      };
      writeFileSync(f, JSON.stringify(s));
      return f;
    };
    const pinned = () => ring(key("release", "2026-01-01T00:00:00Z"));
    const apply = (keyring: ReleaseKeyring, now = NOW) =>
      applyRotations(keyring, findRotations(releases), { offline: false, now });
    const fresh = () => rmSync(releases, { recursive: true, force: true });

    afterAll(fresh);

    it("adds keys a trusted key signed, in a chain, and retires the old one", async () => {
      fresh();
      sign(
        "release",
        statement("next", "release", "2027-01-01T00:00:00Z", {
          id: "release",
          validUntil: "2027-02-01T00:00:00Z",
        }),
      );
      sign("next", statement("other", "next", "2028-01-01T00:00:00Z"));
      const { keyring, added } = await apply(pinned());
      expect(added).toEqual(["next", "other"]);
      expect(keyring.keys.map((k) => [k.id, k.validUntil])).toEqual([
        ["release", "2027-02-01T00:00:00Z"],
        ["next", null],
        ["other", null],
      ]);
      // Applied again, nothing changes; later, after the retirement, still nothing.
      expect((await apply(keyring)).added).toEqual([]);
      expect((await apply(keyring, new Date("2030-01-01T00:00:00Z"))).added).toEqual([]);
    });

    it("leaves out a statement signed by an untrusted key, and stops at a forged one", async () => {
      fresh();
      // Names a signer the install does not trust: left out.
      sign("other", statement("next", "other", "2027-01-01T00:00:00Z"));
      expect((await apply(pinned())).added).toEqual([]);
      // Names a trusted signer, but another key signed it: refused.
      fresh();
      sign("other", statement("next", "release", "2027-01-01T00:00:00Z"));
      await expect(apply(pinned())).rejects.toMatchObject({ code: "bad_signature" });
    });

    it("refuses a new key backdated into a closed window or before its signer", async () => {
      // An old key, retired at 2027-02-01, signs a forever-valid key that starts inside its own
      // window: the window closed, so the key cannot be backdated into it.
      fresh();
      sign("release", statement("other", "release", "2026-03-01T00:00:00Z"));
      const rotated = ring(
        key("release", "2026-01-01T00:00:00Z", "2027-02-01T00:00:00Z"),
        key("next", "2027-01-01T00:00:00Z"),
      );
      await expect(apply(rotated)).rejects.toMatchObject({
        code: "bad_rotation",
        message: expect.stringMatching(/before the end of release/),
      });
      // A key that starts before its signer did.
      fresh();
      sign("next", statement("other", "next", "2026-06-01T00:00:00Z"));
      await expect(apply(ring(key("next", "2026-09-01T00:00:00Z")))).rejects.toMatchObject({
        code: "bad_rotation",
        message: expect.stringMatching(/starts before its signer/),
      });
    });
  });
});
