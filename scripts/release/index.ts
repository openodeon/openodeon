// Writes deploy/releases/index.json: every release with its channel and LTS flag, and the upgrade
// path graph. `odeon upgrade` does not read this file: it derives the path from the signed manifests
// with the same function (deploy/cli/src/upgrade-path.ts), and this index is generated from it, so
// the two cannot disagree. It is for people and tools that want the graph without running odeon.
//
//   node scripts/release/index.ts [--releases <dir>]           write
//   node scripts/release/index.ts [--releases <dir>] --check   fail when out of date
//
// An edge `from -> to` means `odeon upgrade --to <to>` goes there in one step from `from`, on the
// most permissive channel the two allow. `path` is the full path `odeon upgrade` takes from each
// release to the newest one on its channel.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  findManifests,
  parseManifest,
  type ReleaseManifest,
} from "../../deploy/cli/src/manifest.ts";
import {
  CHANNELS,
  compareVersions,
  upgradePath,
  type Channel,
} from "../../deploy/cli/src/upgrade-path.ts";

const { values: a } = parseArgs({
  options: {
    releases: {
      type: "string",
      default: join(import.meta.dirname, "..", "..", "deploy", "releases"),
    },
    check: { type: "boolean", default: false },
  },
});
const dir = resolve(a.releases);

function buildIndex(manifests: ReleaseManifest[]) {
  const ms = [...manifests].sort((x, y) => compareVersions(x.version, y.version));
  const nodes = ms.map((m) => ({
    version: m.version,
    channel: m.channel,
    minPreviousVersion: m.minPreviousVersion,
  }));
  const loosest = (x: Channel, y: Channel): Channel =>
    CHANNELS[Math.max(CHANNELS.indexOf(x), CHANNELS.indexOf(y))]!;
  const pathOr = (from: string, o: { to?: string; channel: Channel }) => {
    try {
      return upgradePath(from, nodes, o);
    } catch {
      return null;
    }
  };

  const edges: { from: string; to: string }[] = [];
  for (const from of ms)
    for (const to of ms) {
      if (compareVersions(to.version, from.version) <= 0) continue;
      const p = pathOr(from.version, {
        to: to.version,
        channel: loosest(from.channel, to.channel),
      });
      if (p?.length === 1) edges.push({ from: from.version, to: to.version });
    }

  return {
    indexVersion: 1,
    generatedBy: "scripts/release/index.ts",
    // A channel includes the more stable ones, as in upgradePath.
    latest: Object.fromEntries(
      CHANNELS.map((c, i) => [
        c,
        ms.findLast((m) => CHANNELS.indexOf(m.channel) <= i)?.version ?? null,
      ]),
    ),
    releases: ms.map((m) => ({
      version: m.version,
      channel: m.channel,
      lts: m.lts,
      releasedAt: m.releasedAt,
      minPreviousVersion: m.minPreviousVersion,
      upgradeNote: m.upgradeNote,
      path: pathOr(m.version, { channel: m.channel }) ?? [],
    })),
    edges,
  };
}

const manifests = findManifests(dir).map((f) =>
  parseManifest(JSON.parse(readFileSync(f, "utf8")), f),
);
const index = buildIndex(manifests);
const file = join(dir, "index.json");

if (a.check) {
  let current: unknown = null;
  try {
    current = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // missing or unreadable: out of date
  }
  if (!isDeepStrictEqual(current, index)) {
    process.stderr.write(`${file} is out of date: run pnpm release:index\n`);
    process.exit(1);
  }
  process.stdout.write(`${file} is up to date (${manifests.length} releases)\n`);
} else {
  writeFileSync(file, JSON.stringify(index, null, 2) + "\n");
  // Laid out as `pnpm format` would, so format:check stays green.
  execFileSync(join(import.meta.dirname, "..", "..", "node_modules", ".bin", "oxfmt"), [file], {
    stdio: "ignore",
  });
  process.stdout.write(`wrote ${file} (${manifests.length} releases)\n`);
}
