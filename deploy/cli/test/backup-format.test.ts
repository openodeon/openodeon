import { describe, expect, it } from "vitest";
import { parseBackupFile } from "../src/backup-format.ts";

const part = { sha256: "c".repeat(64), size: 10 };
const valid = {
  backupVersion: 1,
  createdAt: "2026-11-09T20:00:00.000Z",
  release: "0.1.0",
  image: "openodeon/server:dev",
  migrationHead: 6,
  database: { name: "openodeon", owner: "odeon_owner", postgresMajor: 17 },
  secretsKeyIds: ["q3k9Zb1xTt0aVw2L"],
  files: { driver: "local", count: 1, bytes: 10 },
  parts: { "database.dump": part, "objects.json": part, "files.tar": part },
};

describe("backup.json", () => {
  it("accepts a local-driver backup", () => {
    expect(parseBackupFile(valid).migrationHead).toBe(6);
  });

  it("accepts an S3 backup without files.tar and a dev build without a release", () => {
    const { "files.tar": _, ...parts } = valid.parts;
    expect(
      parseBackupFile({ ...valid, release: null, files: { ...valid.files, driver: "s3" }, parts })
        .files.driver,
    ).toBe("s3");
  });

  it.each([
    ["an unknown backupVersion", { backupVersion: 2 }],
    [
      "a local backup without files.tar",
      { parts: { "database.dump": part, "objects.json": part } },
    ],
    ["an S3 backup with files.tar", { files: { driver: "s3", count: 0, bytes: 0 } }],
    ["a bad checksum", { parts: { ...valid.parts, "database.dump": { sha256: "xyz", size: 1 } } }],
    ["a missing migration head", { migrationHead: undefined }],
    ["no secrets key ids", { secretsKeyIds: undefined }],
    ["an unknown part", { parts: { ...valid.parts, "other.bin": part } }],
  ])("rejects %s", (_, patch) => {
    expect(() => parseBackupFile({ ...valid, ...patch })).toThrow(/invalid/);
  });
});
