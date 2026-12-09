import { describe, expect, it } from "vitest";
import { migrateFailure, migrationFailed } from "../src/commands/upgrade.ts";
import type { Install, MigrationState } from "../src/install.ts";
import type { ReleaseManifest } from "../src/manifest.ts";

const manifest = { version: "0.3.0" } as ReleaseManifest;

function install(status: () => Promise<Partial<MigrationState>>, dir = "/srv/odeon"): Install {
  return { dir, migrationStatus: status } as unknown as Install;
}

const failedLine = (file: string | null, message: string) =>
  JSON.stringify({ event: "db.migrate_failed", code: "migration_failed", file, message });

describe("the migrate step's own report", () => {
  it("names the file the runner rolled back", () => {
    const f = migrateFailure(
      `${failedLine("9003_fail.sql", "9003_fail.sql: division by zero")}\n`,
      "MigrationError: 9003_fail.sql: division by zero\n    at migrate\n",
    );
    expect(f).toEqual({ file: "9003_fail", reason: "9003_fail.sql: division by zero" });
  });

  it("names no file when the step failed before the runner ran one", () => {
    const f = migrateFailure(
      "",
      "node:internal/process\n\nError: connect ECONNREFUSED 10.0.0.2:5432\n    at x\n",
    );
    expect(f).toEqual({ file: null, reason: "Error: connect ECONNREFUSED 10.0.0.2:5432" });
    expect(migrateFailure(`${failedLine(null, "checksum_mismatch")}\n`, "").file).toBeNull();
  });
});

describe("a failed migrate step", () => {
  it("names the failed file, the files that stay applied and the restore command", async () => {
    const inst = install(async () => ({ pending: ["9003_fail"] }));
    const err = await migrationFailed(
      inst,
      manifest,
      "img",
      ["9002_half_applied", "9003_fail"],
      "0.2.0",
      "/srv/backups/2026-11-18",
      { file: "9003_fail", reason: "9003_fail.sql: boom" },
    );
    expect(err.code).toBe("migration_failed");
    expect(err.message).toContain("migration 9003_fail of 0.3.0 failed and was rolled back");
    expect(err.message).toContain("9002_half_applied of 0.3.0 stay applied");
    expect(err.message).not.toContain("first still pending");
    expect(err.message).toContain("0.2.0 keeps running");
    expect(err.message).toContain("9003_fail.sql: boom");
    expect(err.message).toContain("odeon restore /srv/backups/2026-11-18 --force --dir /srv/odeon");
    expect(err.details).toEqual({
      failed: "9003_fail",
      applied: ["9002_half_applied"],
      firstPending: "9003_fail",
      backup: "/srv/backups/2026-11-18",
      restore: "odeon restore /srv/backups/2026-11-18 --force --dir /srv/odeon",
    });
  });

  it("calls no file failed when the step failed before running one", async () => {
    const inst = install(async () => ({ pending: ["9002_a", "9003_b"] }));
    const err = await migrationFailed(inst, manifest, "img", ["9002_a", "9003_b"], "0.2.0", "/b", {
      file: null,
      reason: "Error: connect ECONNREFUSED 10.0.0.2:5432",
    });
    expect(err.message).toContain("migrating to 0.3.0 failed");
    expect(err.message).not.toMatch(/failed and was rolled back|9002_a of/);
    expect(err.message).toContain("no migration of 0.3.0 was applied");
    expect(err.message).toContain("9002_a is the first still pending");
    expect(err.message).toContain("Error: connect ECONNREFUSED 10.0.0.2:5432");
    expect(err.details).toMatchObject({ failed: null, applied: [], firstPending: "9002_a" });
  });

  it("still gives the restore command when the status cannot be read", async () => {
    const inst = install(async () => {
      throw new Error("no database");
    }, "/my installs/odeon");
    const err = await migrationFailed(inst, manifest, "img", ["9002_a"], "0.2.0", "/b's", {
      file: null,
      reason: "x",
    });
    expect(err.message).toContain("migrating to 0.3.0 failed");
    expect(err.details).toMatchObject({
      failed: null,
      applied: null,
      firstPending: null,
      restore: `odeon restore '/b'\\''s' --force --dir '/my installs/odeon'`,
    });
  });
});
