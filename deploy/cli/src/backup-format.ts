import { z } from "zod";
import { CliError } from "./errors.ts";
import { SEMVER } from "./upgrade-path.ts";

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

/** One file in a backup directory, with its checksum. */
const part = z.object({ sha256, size: z.number().int().nonnegative() }).strict();

/**
 * `backup.json`, at the root of a backup directory written by `odeon backup`. The parts sit next to it:
 * - `database.dump`: `pg_dump -Fc` of the install's database, made by the Postgres container.
 * - `objects.json`: the objects of the file store a restore must find (key, size, sha256), which
 *   leaves out organization export archives. See `objectsFile`.
 * - `files.tar`: the files volume, for the local driver only. S3 objects stay in the bucket.
 */
export const backupFile = z
  .object({
    backupVersion: z.literal(1),
    createdAt: z.iso.datetime({ offset: true }),
    /** ODEON_RELEASE of the install. Null for a development build. */
    release: z.string().regex(SEMVER).nullable(),
    /** ODEON_IMAGE of the install (a pinned ref), or the dev tag Compose built. */
    image: z.string().min(1),
    /** Highest migration version applied to the database. */
    migrationHead: z.number().int().nonnegative(),
    database: z
      .object({
        name: z.string().min(1),
        /** Owner role the dump's objects and default privileges refer to. */
        owner: z.string().min(1),
        postgresMajor: z.number().int().positive(),
      })
      .strict(),
    files: z
      .object({
        driver: z.enum(["local", "s3"]),
        count: z.number().int().nonnegative(),
        bytes: z.number().int().nonnegative(),
      })
      .strict(),
    /**
     * Fingerprints of the secrets keys the install's server ran with, the current one first
     * (`secrets-key.ts`). What the database holds sealed or signed with them (push and store
     * credentials, OAuth client secrets, media URLs, domain verification tokens) only works in
     * an install that has those keys. Empty when no server ever ran on the database.
     */
    secretsKeyIds: z.array(z.string().min(1)),
    parts: z
      .object({ "database.dump": part, "objects.json": part, "files.tar": part.optional() })
      .strict(),
  })
  .strict()
  .refine((b) => (b.files.driver === "local") === (b.parts["files.tar"] !== undefined), {
    path: ["parts", "files.tar"],
    message: "present exactly when files.driver is local",
  });

export type BackupFile = z.infer<typeof backupFile>;

export const objectsFile = z
  .object({
    objectsVersion: z.literal(1),
    driver: z.enum(["local", "s3"]),
    objects: z.array(
      z.object({ key: z.string().min(1), size: z.number().int().nonnegative(), sha256 }).strict(),
    ),
  })
  .strict();

export type ObjectsFile = z.infer<typeof objectsFile>;

export function parseBackupFile(json: unknown, source = "backup.json"): BackupFile {
  const r = backupFile.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new CliError("bad_backup", `${source}: invalid\n  ${issues.join("\n  ")}`);
  }
  return r.data;
}
