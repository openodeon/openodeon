// Checks the release files, in CI (lint job, and on a release tag) and at the end of cut.sh:
//
// - .changeset/config.json versions exactly the public packages: every workspace package that is
//   not MIT-licensed is in `ignore`, and nothing else is.
// - deploy/releases/release-keys.json is a valid release keyring, and each rotation statement in
//   deploy/releases/keys/ verifies against it and names a key the keyring lists, with the same
//   validity: the keyring a new install pins and the one an old install reaches by rotations agree.
//   The keys no statement adds are the ones the keyring started with.
// - Every deploy/releases/<version>/ has a manifest whose cosign bundle verifies against a key of
//   the keyring valid at its release date (offline), and carries its transparency log entry when
//   that key's signatures are logged; a valid manifest, an upgrade note, a changelog, SBOMs and
//   provenance with verifying bundles, and a dump that `odeon restore` accepts.
// - No release but a prerelease while the keyring holds a development key.
// - A release that is not a prerelease pins its server and site images by registry digest: an
//   image id names an image of the machine that built it, which no install can pull.
// - deploy/releases/index.json matches the manifests.
// - The product version in the root package.json is not behind the newest release.
//
//   node scripts/release/check.ts [--releases <dir>] [--root <dir>] [--tag v<version>]
//
// --tag (the release workflow on a tag push) also requires that release to exist and the product
// version to equal it.
//
// --root is where docs/upgrades/ lives (default the checkout; cut.sh --dry-run points it at its
// output directory). With no releases yet, cosign is not needed.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseBackupFile } from "../../deploy/cli/src/backup-format.ts";
import { findManifests, verifyManifest } from "../../deploy/cli/src/manifest.ts";
import {
  applyRotations,
  bundleOf,
  findRotations,
  KEYRING_FILE,
  loggedAt,
  readKeyring,
  verifyWithKeyring,
  type ReleaseKey,
  type ReleaseKeyring,
  type RotationStatement,
} from "../../deploy/cli/src/release-keys.ts";
import { compareVersions } from "../../deploy/cli/src/upgrade-path.ts";

const repo = join(import.meta.dirname, "..", "..");
const defaultReleases = join(repo, "deploy", "releases");
const { values: a } = parseArgs({
  options: {
    releases: { type: "string", default: defaultReleases },
    root: { type: "string", default: repo },
    tag: { type: "string" },
  },
});
const releases = resolve(a.releases);
const root = resolve(a.root);
const problems: string[] = [];
const ok = (s: string) => process.stdout.write(`ok   ${s}\n`);

// 1. Changesets versions the public (MIT) packages only.
{
  const listed = JSON.parse(
    execFileSync("pnpm", ["ls", "-r", "--depth", "-1", "--json"], { cwd: repo, encoding: "utf8" }),
  ) as { name?: string; path: string }[];
  const packages = listed
    .filter((p) => p.name && resolve(p.path) !== resolve(repo))
    .map((p) => JSON.parse(readFileSync(join(p.path, "package.json"), "utf8")))
    .map((p: { name: string; license?: string }) => ({ name: p.name, license: p.license }));
  const config = JSON.parse(readFileSync(join(repo, ".changeset", "config.json"), "utf8")) as {
    ignore: string[];
  };
  const want = packages
    .filter((p) => p.license !== "MIT")
    .map((p) => p.name)
    .sort();
  const have = [...config.ignore].sort();
  const missing = want.filter((n) => !have.includes(n));
  const extra = have.filter((n) => !want.includes(n));
  if (missing.length)
    problems.push(`.changeset/config.json: add to "ignore" (not MIT): ${missing.join(", ")}`);
  if (extra.length)
    problems.push(
      `.changeset/config.json: remove from "ignore" (MIT or gone): ${extra.join(", ")}`,
    );
  if (!missing.length && !extra.length)
    ok(
      `changesets versions ${packages
        .filter((p) => p.license === "MIT")
        .map((p) => p.name)
        .join(", ")}`,
    );
}

// 2. The release keyring and its rotation statements.
let keyring: ReleaseKeyring = { keyringVersion: 1, keys: [] };
try {
  keyring = readKeyring(join(releases, KEYRING_FILE));
  const rotations = findRotations(releases);
  // The keyring as it started: the keys no statement adds, before any statement retired them.
  const statements = rotations.map(
    (f) => JSON.parse(readFileSync(f, "utf8")) as Partial<RotationStatement>,
  );
  const retired = new Set(statements.map((s) => s.retire?.id));
  const first = {
    keyringVersion: 1 as const,
    keys: keyring.keys
      .filter((k) => !statements.some((s) => s.key?.id === k.id))
      .map((k) => (retired.has(k.id) ? { ...k, validUntil: null } : k)),
  };
  const reached = (await applyRotations(first, rotations, { offline: true })).keyring;
  for (const k of reached.keys) {
    const listed = keyring.keys.find((x) => x.id === k.id);
    if (!listed) problems.push(`${KEYRING_FILE}: rotation to ${k.id} is not in the keyring`);
    else if (JSON.stringify(listed) !== JSON.stringify(k))
      problems.push(`${KEYRING_FILE}: ${k.id} differs from what the rotations make of it`);
  }
  for (const k of keyring.keys)
    if (!reached.keys.some((x) => x.id === k.id))
      problems.push(`${KEYRING_FILE}: no rotation statement reaches ${k.id}`);
  ok(`release keys ${keyring.keys.map((k) => k.id).join(", ")}, ${rotations.length} rotations`);
} catch (err) {
  problems.push((err as Error).message);
}
// Offline: CI checks the signatures against the keys, and that a key that logs left its entries.
const verify = { keyring, offline: true };
const logged = (key: ReleaseKey, f: string, fail: (s: string) => void) => {
  if (key.transparencyLog && loggedAt(bundleOf(f)) === null)
    fail(`${f}: signed by ${key.id}, whose signatures are logged, but its bundle has no log entry`);
};
const developmentKeys = keyring.keys.filter((k) => k.development).map((k) => k.id);

// 3. Every release directory.
const manifests = findManifests(releases);
for (const file of manifests) {
  const dir = join(file, "..");
  const v = dir.split(/[/\\]/).at(-1)!;
  const fail = (s: string) => problems.push(`${v}: ${s}`);
  if (!v.includes("-") && developmentKeys.length)
    fail(
      `not a prerelease, while ${KEYRING_FILE} holds the development key ${developmentKeys.join(", ")}: cut it once the keyring holds the production key`,
    );
  try {
    const verified = await verifyManifest(file, verify);
    const m = verified.manifest;
    logged(
      keyring.keys.find((k) => k.id === verified.signedBy)!,
      file,
      fail,
    );
    if (!v.includes("-")) {
      for (const name of ["server", "site"] as const) {
        const ref = m.images[name];
        if (ref && !ref.includes("@"))
          fail(
            `the ${name} image is pinned by image id, which no install can pull: cut it with --push <registry>`,
          );
      }
    }
    if (!existsSync(join(root, m.upgradeNote))) fail(`upgrade note ${m.upgradeNote} is missing`);
    if (!existsSync(join(dir, "CHANGELOG.md"))) fail("CHANGELOG.md is missing");
    const signed = [
      "provenance.json",
      ...(existsSync(join(dir, "sbom"))
        ? readdirSync(join(dir, "sbom"))
            .filter((f) => f.endsWith(".spdx.json.gz"))
            .map((f) => `sbom/${f}`)
        : []),
    ];
    if (!signed.some((f) => f.startsWith("sbom/"))) fail("no SBOM in sbom/");
    for (const f of signed) {
      if (!existsSync(join(dir, f))) fail(`${f} is missing`);
      else logged((await verifyWithKeyring(join(dir, f), verify)).key, join(dir, f), fail);
    }
    const dump = join(dir, "dump");
    if (!existsSync(join(dump, "backup.json"))) fail("dump/backup.json is missing");
    else {
      const b = parseBackupFile(JSON.parse(readFileSync(join(dump, "backup.json"), "utf8")));
      if (b.release !== m.version) fail(`dump is of release ${b.release}, not ${m.version}`);
      if (b.migrationHead !== m.migrations.head)
        fail(`dump is at migration ${b.migrationHead}, the manifest says ${m.migrations.head}`);
      if (!existsSync(join(dump, "contents.json"))) fail("dump/contents.json is missing");
    }
    ok(`${v}: signatures verify, manifest, note, changelog, SBOMs, provenance and dump present`);
  } catch (err) {
    fail((err as Error).message);
  }
}
if (manifests.length === 0) ok(`no releases in ${releases} yet`);

// 4. The path graph.
try {
  execFileSync("node", [join(import.meta.dirname, "index.ts"), "--check", "--releases", releases], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  ok("index.json matches the manifests");
} catch (err) {
  problems.push(String((err as { stderr?: Buffer }).stderr ?? err).trim());
}

// 5. The product version.
if (releases === resolve(defaultReleases) && manifests.length > 0) {
  const product = (
    JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }
  ).version;
  const newest = manifests
    .map((f) => f.split(/[/\\]/).at(-2)!)
    .sort(compareVersions)
    .at(-1)!;
  if (compareVersions(product, newest) < 0)
    problems.push(`package.json version ${product} is behind the newest release ${newest}`);
  else ok(`product version ${product}`);
}

// 6. A release tag names a committed release.
if (a.tag) {
  const v = a.tag.replace(/^v/, "");
  const product = (
    JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }
  ).version;
  if (!existsSync(join(releases, v, "manifest.json")))
    problems.push(`tag ${a.tag}: no release ${v} in ${releases}`);
  else if (product !== v) problems.push(`tag ${a.tag}: package.json says ${product}`);
  else ok(`tag ${a.tag} matches release ${v}`);
}

if (problems.length) {
  for (const p of problems) process.stderr.write(`FAIL ${p}\n`);
  process.exit(1);
}
