import { CliError } from "../errors.ts";
import { findManifests, verifyManifest, type VerifiedManifest } from "../manifest.ts";
import {
  applyRotations,
  findRotations,
  readKeyring,
  type ReleaseKeyring,
} from "../release-keys.ts";

export interface ReleaseSourceOptions {
  /** The pinned release keyring. */
  keyringFile: string;
  /** Release source: `<version>/manifest.json` and `keys/<id>.json`. */
  releasesDir: string;
  /** These manifests instead of the release source's. */
  manifests: string[];
  /** `--offline`: no transparency log entry is required. */
  offline: boolean;
}

export interface VerifiedReleaseSource {
  /** The pinned keyring with the release source's rotation statements applied. */
  keyring: ReleaseKeyring;
  /** Keys the rotation statements added. */
  added: string[];
  releases: VerifiedManifest[];
}

/**
 * The verification `odeon upgrade` runs before it acts, and all that `odeon release verify` does:
 * reads the pinned keyring, applies the release source's rotation statements to it, and verifies
 * every manifest against the result (signature, transparency log entry for the keys that log,
 * validity of the key at the time of signing, content). Writes nothing. Throws on the first
 * failure; a release source without manifests is one (`no_releases`).
 */
export async function verifyReleaseSource(o: ReleaseSourceOptions): Promise<VerifiedReleaseSource> {
  const pinned = readKeyring(o.keyringFile);
  const { keyring, added } = await applyRotations(pinned, findRotations(o.releasesDir), {
    offline: o.offline,
  });
  const files = o.manifests.length > 0 ? o.manifests : findManifests(o.releasesDir);
  if (files.length === 0)
    throw new CliError("no_releases", `no release manifests in ${o.releasesDir}`);
  const releases: VerifiedManifest[] = [];
  for (const f of files) releases.push(await verifyManifest(f, { keyring, offline: o.offline }));
  return { keyring, added, releases };
}
