/**
 * The release keyring: the public keys an install trusts to sign releases. `odeon init` pins it
 * into the install directory (`release-keys.json`, outside the release source), and
 * `odeon upgrade`, `odeon doctor` and `odeon release verify` verify manifests against that pinned
 * copy only, never against keys found next to the manifests.
 *
 * A key is trusted for what it signed while it was valid: for a key whose signatures are in the
 * Rekor transparency log (`transparencyLog`), at the integrated time of the signature's log entry;
 * otherwise, and under `--offline`, at the date the signed file states. A new key joins the pinned
 * keyring only through a rotation statement in the release source, `keys/<new key id>.json` with
 * its cosign bundle, signed by a key the install already trusts: the statements are applied
 * before any manifest is read.
 */
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { CliError } from "./errors.ts";
import { run } from "./exec.ts";

export interface VerifyOptions {
  /** cosign public key, a file. */
  key: string;
  /**
   * Also require the signature's entry in the Rekor transparency log. Without it the signature is
   * still checked against the key.
   */
  tlog: boolean;
}

/** The cosign bundle next to a signed file: `<file>.bundle` (cosign 3's default format). */
export const bundleOf = (file: string) => `${file}.bundle`;

/**
 * The integrated time of a bundle's Rekor entry, ISO 8601, or null when it has none. Trusted only
 * once cosign verified the bundle with its log entry: the log's signed entry timestamp covers it.
 */
export function loggedAt(bundle: string): string | null {
  let json: { verificationMaterial?: { tlogEntries?: { integratedTime?: string | number }[] } };
  try {
    json = JSON.parse(readFileSync(bundle, "utf8"));
  } catch {
    return null;
  }
  const t = Number(json.verificationMaterial?.tlogEntries?.[0]?.integratedTime ?? 0);
  return Number.isFinite(t) && t > 0 ? new Date(t * 1000).toISOString() : null;
}

/**
 * Checks `<file>.bundle`, a cosign bundle, against the key:
 * `cosign verify-blob --key <key> --bundle <file>.bundle <file>`, with
 * `--insecure-ignore-tlog=true` unless `tlog` is set. Throws when the bundle is missing or the
 * signature does not verify. With `tlog`, returns the integrated time of the Rekor entry.
 */
export async function verifySignature(
  file: string,
  o: VerifyOptions,
): Promise<{ loggedAt: string | null }> {
  const bundle = bundleOf(file);
  if (!existsSync(bundle))
    throw new CliError("unsigned_manifest", `${file}: no signature (${bundle})`);
  if (!existsSync(o.key)) throw new CliError("no_key", `cosign public key not found: ${o.key}`);
  const args = ["verify-blob", "--key", o.key, "--bundle", bundle];
  if (!o.tlog) args.push("--insecure-ignore-tlog=true");
  const r = await run("cosign", [...args, file]);
  if (r.code !== 0) {
    const reason = r.stderr.split("\n").find((l) => l.startsWith("Error:")) ?? r.stderr.trim();
    throw new CliError("bad_signature", `${file}: signature does not verify: ${reason}`);
  }
  if (!o.tlog) return { loggedAt: null };
  const at = loggedAt(bundle);
  if (!at)
    throw new CliError(
      "bad_signature",
      `${file}: its transparency log entry has no integrated time (sign.sh logs to Rekor v1)`,
    );
  return { loggedAt: at };
}

/** The pinned keyring's name, in the install directory and in a release source. */
export const KEYRING_FILE = "release-keys.json";

const keyId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]{0,62}$/, "must be lowercase letters, digits, dots and dashes");
const instant = z.iso.datetime({ offset: true });
const pem = z
  .string()
  .regex(
    /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/,
    "must be a PEM public key",
  );

export const releaseKey = z
  .object({
    id: keyId,
    publicKey: pem,
    /** The key may sign from this instant on. */
    validFrom: instant,
    /** And before this one; null while the key is current. */
    validUntil: instant.nullable(),
    /**
     * Its signatures are uploaded to the Rekor transparency log (`scripts/release/sign.sh` does
     * it), and an install requires each one's log entry unless `--offline`.
     */
    transparencyLog: z.boolean(),
    /**
     * A development key, whose private key sits on a maintainer's machine. It signs prereleases
     * only (`verifyManifest`), no rotation statement adds one, and `scripts/release/check.ts`
     * refuses a release other than a prerelease while the keyring holds one.
     */
    development: z.boolean(),
  })
  .strict()
  .refine((k) => !(k.development && k.transparencyLog), {
    path: ["transparencyLog"],
    message: "a development key never logs to Rekor",
  });

export type ReleaseKey = z.infer<typeof releaseKey>;

export const releaseKeyring = z
  .object({
    keyringVersion: z.literal(1),
    keys: z.array(releaseKey).min(1),
  })
  .strict()
  .refine((k) => new Set(k.keys.map((x) => x.id)).size === k.keys.length, {
    path: ["keys"],
    message: "key ids must be unique",
  });

export type ReleaseKeyring = z.infer<typeof releaseKeyring>;

/**
 * `keys/<id>.json` of a release source: adds `key`, signed by `signedBy`, and may retire the
 * signer itself.
 */
export const rotationStatement = z
  .object({
    statementVersion: z.literal(1),
    /** The trusted key whose signature is in the bundle. */
    signedBy: keyId,
    key: releaseKey.refine((k) => k.validUntil === null, {
      path: ["validUntil"],
      message: "a new key has no end",
    }),
    /** The signer stops signing: its `validUntil` is set to this instant. Names the signer. */
    retire: z.object({ id: keyId, validUntil: instant }).strict().nullable(),
  })
  .strict();

export type RotationStatement = z.infer<typeof rotationStatement>;

function parse<T>(schema: z.ZodType<T>, file: string, code: string): T {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new CliError(code, `${file}: ${(err as Error).message}`);
  }
  const r = schema.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new CliError(code, `${file}: ${issues.join("; ")}`);
  }
  return r.data;
}

/** Reads a keyring file. Throws `no_keyring` when it is missing. */
export function readKeyring(file: string): ReleaseKeyring {
  if (!existsSync(file))
    throw new CliError(
      "no_keyring",
      `no pinned release keyring at ${file}: \`odeon init\` writes it; copy deploy/releases/${KEYRING_FILE} of a release you trust there`,
    );
  return parse(releaseKeyring, file, "bad_keyring");
}

/** Writes a keyring file whole: a reader never sees half of it. */
export function writeKeyring(file: string, ring: ReleaseKeyring): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(ring, null, 2) + "\n", { mode: 0o644 });
  renameSync(tmp, file);
}

/** Copies a release source's keyring into the install directory. Never over an existing one. */
export function pinKeyring(source: string, dest: string): ReleaseKeyring {
  const ring = readKeyring(source);
  writeFileSync(dest, JSON.stringify(ring, null, 2) + "\n", { mode: 0o644, flag: "wx" });
  return ring;
}

/** Whether `key` may sign something at the instant `at`. */
export function validAt(key: ReleaseKey, at: string): boolean {
  const t = Date.parse(at);
  return (
    Date.parse(key.validFrom) <= t && (key.validUntil === null || t < Date.parse(key.validUntil))
  );
}

let keyDir: string | undefined;

/** A key's PEM as a file, for cosign's `--key`. */
export function keyFile(key: ReleaseKey): string {
  if (!keyDir) {
    const dir = mkdtempSync(join(tmpdir(), "odeon-release-keys-"));
    keyDir = dir;
    process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  }
  const file = join(keyDir, `${key.id}.pub`);
  if (!existsSync(file))
    writeFileSync(file, key.publicKey.endsWith("\n") ? key.publicKey : `${key.publicKey}\n`);
  return file;
}

export interface KeyringVerifyOptions {
  keyring: ReleaseKeyring;
  /**
   * `--offline`: no transparency log entry is required, for any key (air-gapped installs).
   * Otherwise each signature of a key with `transparencyLog` needs its Rekor entry.
   */
  offline: boolean;
}

/** Whether a signature of `key` must have its Rekor entry checked. */
export const needsLog = (key: ReleaseKey, offline: boolean) => key.transparencyLog && !offline;

export interface KeyringSignature {
  key: ReleaseKey;
  /** The integrated time of the signature's Rekor entry, when it was checked. */
  loggedAt: string | null;
}

/**
 * Checks `<file>.bundle` against the keyring's keys, and returns the key whose signature it is.
 * Throws `bad_signature` when none verifies it.
 */
export async function verifyWithKeyring(
  file: string,
  o: KeyringVerifyOptions,
  keys: readonly ReleaseKey[] = o.keyring.keys,
): Promise<KeyringSignature> {
  let last: unknown;
  for (const key of keys) {
    try {
      const { loggedAt } = await verifySignature(file, {
        key: keyFile(key),
        tlog: needsLog(key, o.offline),
      });
      return { key, loggedAt };
    } catch (err) {
      if ((err as CliError).code !== "bad_signature") throw err;
      last = err;
    }
  }
  if (last) throw last;
  throw new CliError("bad_signature", `${file}: no key of the keyring may verify it`);
}

/** Rotation statements of a release source: `<releases>/keys/*.json`. */
export function findRotations(releasesDir: string): string[] {
  const dir = join(releasesDir, "keys");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => join(dir, f));
}

/**
 * Applies the rotation statements of a release source to a keyring, and returns the new keyring
 * and the ids of the keys it added. A statement is applied when:
 *
 * - its file is `keys/<key.id>.json`, and its `retire`, if any, names its signer;
 * - its signer (`signedBy`) is in the keyring and has not expired at `now`, and, when the signer's
 *   signatures are in the transparency log (and not `offline`), was valid at the integrated time of
 *   the statement's Rekor entry: a retired key cannot sign a statement later, whatever date the
 *   statement claims;
 * - the new key starts no earlier than its signer, and no earlier than the end of any key the
 *   keyring already retired: nobody backdates a key into a window that has closed;
 * - neither the new key nor its signer is a development key: a development key's private half is
 *   on a maintainer's machine, so it brings no key into a keyring;
 * - its bundle verifies against the signer.
 *
 * Statements are tried again after each one applied, so a chain of rotations lands in one call; a
 * statement that retires its signer is tried after the statements that do not. A statement whose
 * signer is not in the keyring is left out. One that breaks a rule above stops everything
 * (`bad_rotation`), as does one whose signature does not verify (`bad_signature`).
 */
export async function applyRotations(
  ring: ReleaseKeyring,
  statements: readonly string[],
  o: { offline: boolean; now?: Date },
): Promise<{ keyring: ReleaseKeyring; added: string[] }> {
  const now = (o.now ?? new Date()).getTime();
  const refuse = (file: string, why: string) => new CliError("bad_rotation", `${file}: ${why}`);
  let keys = [...ring.keys];
  const added: string[] = [];
  const pending = statements
    .map((file) => {
      const s = parse(rotationStatement, file, "bad_rotation");
      if (basename(file, ".json") !== s.key.id)
        throw refuse(file, `adds key ${s.key.id}, so its name must be ${s.key.id}.json`);
      if (s.key.development) throw refuse(file, `adds ${s.key.id}, a development key`);
      if (s.retire && s.retire.id !== s.signedBy)
        throw refuse(file, `retires ${s.retire.id}; a statement may only retire its signer`);
      return { file, s };
    })
    .sort(
      (a, b) =>
        Number(a.s.retire !== null) - Number(b.s.retire !== null) ||
        Date.parse(a.s.key.validFrom) - Date.parse(b.s.key.validFrom) ||
        a.file.localeCompare(b.file),
    );
  for (let progress = true; progress;) {
    progress = false;
    for (const { file, s } of pending) {
      if (keys.some((k) => k.id === s.key.id)) continue;
      const signer = keys.find((k) => k.id === s.signedBy);
      if (!signer) continue;
      if (signer.development) throw refuse(file, `signed by ${signer.id}, a development key`);
      if (signer.validUntil !== null && Date.parse(signer.validUntil) <= now)
        throw refuse(file, `signed by ${signer.id}, which expired at ${signer.validUntil}`);
      const from = Date.parse(s.key.validFrom);
      if (from < Date.parse(signer.validFrom))
        throw refuse(file, `${s.key.id} starts before its signer ${signer.id}`);
      const closed = keys.find((k) => k.validUntil !== null && from < Date.parse(k.validUntil));
      if (closed)
        throw refuse(
          file,
          `${s.key.id} starts at ${s.key.validFrom}, before the end of ${closed.id} (${closed.validUntil})`,
        );
      const { loggedAt } = await verifyWithKeyring(
        file,
        { keyring: { keyringVersion: 1, keys }, offline: o.offline },
        [signer],
      );
      if (loggedAt !== null && !validAt(signer, loggedAt))
        throw refuse(file, `logged at ${loggedAt}, when ${signer.id} was not valid`);
      const retire = s.retire;
      keys = keys.map((k) =>
        retire &&
        k.id === retire.id &&
        (k.validUntil === null || Date.parse(retire.validUntil) < Date.parse(k.validUntil))
          ? { ...k, validUntil: retire.validUntil }
          : k,
      );
      keys.push(s.key);
      added.push(s.key.id);
      progress = true;
    }
  }
  return { keyring: { keyringVersion: 1, keys }, added };
}
