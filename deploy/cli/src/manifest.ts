import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { CliError } from "./errors.ts";
import { validAt, verifyWithKeyring, type KeyringVerifyOptions } from "./release-keys.ts";
import { CHANNELS, isSemVer, parseSemVer, SEMVER } from "./upgrade-path.ts";

const version = z.string().regex(SEMVER, "must be a semver version like 1.4.2");

/**
 * An image the release runs, pinned by content:
 * - `registry/name@sha256:<manifest digest>`: pulled by digest. The normal form for releases.
 * - `sha256:<image id>`: an image already loaded on this Docker host (`docker load`, or a local
 *   build in tests). The id is the digest of the image config, which pins every layer, so it is
 *   just as content-addressed; it is never pulled.
 */
export const imageRef = z
  .string()
  .regex(
    /^(?:[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*@)?sha256:[a-f0-9]{64}$/,
    "must be name@sha256:<digest> or sha256:<image id>",
  );

export const releaseManifest = z
  .object({
    manifestVersion: z.literal(1),
    version,
    channel: z.enum(CHANNELS),
    releasedAt: z.iso.datetime({ offset: true }),
    /**
     * Image name to pinned reference. `server` runs both the server and the migrate step, `site`
     * the website, `caddy` the proxy of the `caddy` profile (stock Caddy, by registry digest).
     * `odeon upgrade` swaps them in that order.
     */
    images: z
      .object({ server: imageRef, site: imageRef.optional(), caddy: imageRef.optional() })
      .catchall(imageRef),
    migrations: z
      .object({
        /** Highest migration version the release ships. */
        head: z.number().int().nonnegative(),
        /** Optional: sha256 of each migration file, keyed by version ("6": "ab12…"). */
        checksums: z
          .record(z.string().regex(/^\d+$/), z.string().regex(/^[a-f0-9]{64}$/))
          .optional(),
      })
      .strict(),
    /** Oldest version that may upgrade straight to this one. Null: any. */
    minPreviousVersion: version.nullable(),
    protocols: z.object({ served: z.array(z.number().int().positive()).min(1) }).strict(),
    lts: z.boolean(),
    upgradeNote: z.string().regex(/^docs\/upgrades\/[^/]+\.md$/),
  })
  .strict()
  .refine((m) => m.upgradeNote === `docs/upgrades/${m.version}.md`, {
    path: ["upgradeNote"],
    message: "must be docs/upgrades/<version>.md",
  });

export type ReleaseManifest = z.infer<typeof releaseManifest>;

export function parseManifest(json: unknown, source = "manifest"): ReleaseManifest {
  const r = releaseManifest.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new CliError(
      "bad_manifest",
      `${source}: invalid release manifest\n  ${issues.join("\n  ")}`,
    );
  }
  return r.data;
}

export interface VerifiedManifest {
  file: string;
  manifest: ReleaseManifest;
  /** The id of the key whose signature verified. */
  signedBy: string;
  /**
   * When the key signed it: the integrated time of the signature's Rekor entry when that was
   * checked (`logged`), else the manifest's own `releasedAt`.
   */
  signedAt: string;
  logged: boolean;
}

/**
 * Reads and verifies one manifest file against the pinned keyring. The signature is checked before
 * the content is parsed, then that a development key signed nothing but a prerelease, then the
 * signing key's validity at the time of signing: the Rekor entry's
 * integrated time when the key's signatures are in the transparency log and it was checked, else
 * the `releasedAt` the manifest states (which its signer chose).
 */
export async function verifyManifest(
  file: string,
  o: KeyringVerifyOptions,
): Promise<VerifiedManifest> {
  const { key, loggedAt } = await verifyWithKeyring(file, o);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new CliError("bad_manifest", `${file}: ${(err as Error).message}`);
  }
  const m = parseManifest(json, file);
  // A development key's private half sits on a maintainer's machine and logs nowhere: it signs
  // prereleases, and never a release an install would run for real.
  if (key.development && parseSemVer(m.version).pre.length === 0) {
    throw new CliError(
      "bad_signature",
      `${file}: release ${m.version} is signed with the development key ${key.id}, which signs prereleases only`,
    );
  }
  const signedAt = loggedAt ?? m.releasedAt;
  if (!validAt(key, signedAt)) {
    throw new CliError(
      "bad_signature",
      `${file}: signed with release key ${key.id}, which was not valid at ${signedAt}${
        loggedAt ? " (its transparency log entry)" : " (its releasedAt)"
      }`,
    );
  }
  const dirVersion = dirname(resolve(file)).split(/[/\\]/).at(-1);
  if (isSemVer(dirVersion ?? "") && dirVersion !== m.version) {
    throw new CliError(
      "bad_manifest",
      `${file}: says version ${m.version} but sits in ${dirVersion}/`,
    );
  }
  return { file, manifest: m, signedBy: key.id, signedAt, logged: loggedAt !== null };
}

/** `verifyManifest`, for the manifest alone. */
export async function loadManifest(
  file: string,
  o: KeyringVerifyOptions,
): Promise<ReleaseManifest> {
  return (await verifyManifest(file, o)).manifest;
}

/** Manifest files in a release source: `<dir>/<version>/manifest.json`. */
export function findManifests(releasesDir: string): string[] {
  if (!existsSync(releasesDir)) return [];
  return readdirSync(releasesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isSemVer(e.name))
    .map((e) => join(releasesDir, e.name, "manifest.json"))
    .filter((f) => existsSync(f));
}

/** JSON Schema of the manifest, for deploy/releases/manifest.schema.json and other tools. */
export function manifestJsonSchema(): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(releaseManifest, {
    target: "draft-2020-12",
    io: "input",
  });
  return {
    $schema,
    title: "openodeon release manifest",
    description:
      "Generated from deploy/cli/src/manifest.ts. Each deploy/releases/<version>/manifest.json is signed by the cosign bundle manifest.json.bundle next to it.",
    ...rest,
  };
}
