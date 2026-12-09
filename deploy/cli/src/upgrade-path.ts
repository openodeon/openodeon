import { CliError } from "./errors.ts";

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

export const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function isSemVer(v: string): boolean {
  return SEMVER.test(v);
}

export function parseSemVer(v: string): SemVer {
  const m = SEMVER.exec(v);
  if (!m) throw new CliError("bad_version", `not a version: ${v}`);
  return { major: +m[1]!, minor: +m[2]!, patch: +m[3]!, pre: m[4] ? m[4].split(".") : [] };
}

/** Semver precedence: negative when a < b. Build metadata is not supported. */
export function compareVersions(a: string, b: string): number {
  const x = parseSemVer(a);
  const y = parseSemVer(b);
  for (const k of ["major", "minor", "patch"] as const) if (x[k] !== y[k]) return x[k] - y[k];
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return +p - +q;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export const CHANNELS = ["stable", "beta", "edge"] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ReleaseNode {
  version: string;
  channel: Channel;
  /** Oldest version that may upgrade straight to this one. Null: any older version. */
  minPreviousVersion: string | null;
}

/**
 * The versions `odeon upgrade` installs, in order, to go from `current` to `to` (default: the newest
 * release the channel allows). Empty when already there.
 *
 * Rules (VERSIONING.md, "Upgrading an install"):
 * - Inside a major, jump straight to the target.
 * - Across majors, step through the last release of each major on the way.
 * - Never install a release whose `minPreviousVersion` is newer than the running version. When a
 *   direct jump is not allowed, the path stops at the newest release in between that allows it.
 *
 * A channel includes the more stable ones: `beta` also sees `stable`, `edge` sees all three.
 */
export function upgradePath(
  current: string,
  releases: ReleaseNode[],
  opts: { to?: string; channel?: Channel } = {},
): string[] {
  const channel = opts.channel ?? "stable";
  const allowed = CHANNELS.slice(0, CHANNELS.indexOf(channel) + 1) as readonly Channel[];
  const pool = releases
    .filter((r) => allowed.includes(r.channel))
    .sort((a, b) => compareVersions(a.version, b.version));
  const major = (v: string) => parseSemVer(v).major;

  let target: string;
  if (opts.to) {
    if (!pool.some((r) => r.version === opts.to)) {
      throw new CliError(
        "unknown_release",
        `no ${channel} release manifest for ${opts.to} (have: ${pool.map((r) => r.version).join(", ") || "none"})`,
      );
    }
    target = opts.to;
  } else {
    if (pool.length === 0) throw new CliError("no_releases", `no ${channel} release manifests`);
    target = pool.at(-1)!.version;
  }
  const cmp = compareVersions(target, current);
  if (cmp === 0) return [];
  if (cmp < 0) {
    throw new CliError(
      "downgrade",
      `${target} is older than the running ${current}; downgrades are not supported`,
    );
  }

  const path: string[] = [];
  let cur = current;
  while (cur !== target) {
    const m = major(cur);
    let candidates: ReleaseNode[];
    if (m < major(target)) {
      const inMajor = pool.filter(
        (r) => major(r.version) === m && compareVersions(r.version, cur) > 0,
      );
      candidates =
        inMajor.length > 0
          ? inMajor
          : pool.filter(
              (r) => major(r.version) === m + 1 && compareVersions(r.version, target) <= 0,
            );
    } else {
      candidates = pool.filter(
        (r) => compareVersions(r.version, cur) > 0 && compareVersions(r.version, target) <= 0,
      );
    }
    const next = candidates
      .filter(
        (r) => r.minPreviousVersion === null || compareVersions(cur, r.minPreviousVersion) >= 0,
      )
      .at(-1);
    if (!next) {
      const why = candidates.length
        ? `each candidate (${candidates.map((r) => `${r.version} needs >= ${r.minPreviousVersion}`).join(", ")}) requires a newer starting version`
        : `there is no release for major ${m + 1}`;
      throw new CliError(
        "no_upgrade_path",
        `no supported upgrade path from ${cur} to ${target}: ${why}`,
      );
    }
    path.push(next.version);
    cur = next.version;
  }
  return path;
}
