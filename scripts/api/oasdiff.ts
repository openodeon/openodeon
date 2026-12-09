// The pinned oasdiff binary: downloaded once from its GitHub release into node_modules/.cache, and
// used only when the archive's sha256 matches the one pinned here. No installer script runs.
//
// To upgrade: pick a release at least two weeks old, set VERSION, and copy the three sums from that
// release's checksums.txt after checking them against the archives you download.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const VERSION = "1.34.1";
const SHA256: Record<string, string> = {
  darwin_all: "64948ba30c5555d3d15b95a7f3eda22fa83c15cf37fd4dad1720c0deb0a07cb5",
  linux_amd64: "75775f65b0adebd26a8e013af51a799342dfdc6262d89efa9e3b7bdf89657d90",
  linux_arm64: "e8f99bbf102a4b7f235104da72d0b9d67702e78622d1d4d37169e698ee90a249",
};

const repo = join(import.meta.dirname, "..", "..");

function platform(): string {
  if (process.platform === "darwin") return "darwin_all";
  if (process.platform === "linux" && process.arch === "x64") return "linux_amd64";
  if (process.platform === "linux" && process.arch === "arm64") return "linux_arm64";
  throw new Error(`oasdiff: no pinned build for ${process.platform}/${process.arch}`);
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function versionOf(bin: string): string {
  const out = execFileSync(bin, ["--version"], { encoding: "utf8" });
  return /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? out.trim();
}

/**
 * The path of the pinned oasdiff. `$OASDIFF` may name an installed binary instead (offline
 * machines); it must report the pinned version.
 */
export async function oasdiff(log: (s: string) => void = () => {}): Promise<string> {
  const given = process.env.OASDIFF;
  if (given) {
    const v = versionOf(given);
    if (v !== VERSION) throw new Error(`oasdiff: $OASDIFF is version ${v}, the pin is ${VERSION}`);
    return given;
  }
  const p = platform();
  const dir = join(repo, "node_modules", ".cache", "oasdiff", `${VERSION}-${p}`);
  const archive = join(dir, `oasdiff_${VERSION}_${p}.tar.gz`);
  const bin = join(dir, "oasdiff");
  if (existsSync(bin) && existsSync(archive) && sha256(readFileSync(archive)) === SHA256[p])
    return bin;

  mkdirSync(dir, { recursive: true });
  const url = `https://github.com/oasdiff/oasdiff/releases/download/v${VERSION}/oasdiff_${VERSION}_${p}.tar.gz`;
  log(`oasdiff: downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`oasdiff: ${url}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const got = sha256(bytes);
  if (got !== SHA256[p])
    throw new Error(`oasdiff: ${url} has sha256 ${got}, the pin is ${SHA256[p]}; not used`);
  writeFileSync(`${archive}.part`, bytes);
  renameSync(`${archive}.part`, archive);
  execFileSync("tar", ["-xzf", archive, "-C", dir, "oasdiff"]);
  const v = versionOf(bin);
  if (v !== VERSION) throw new Error(`oasdiff: the archive holds version ${v}, not ${VERSION}`);
  return bin;
}
