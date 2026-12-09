// Writes a release manifest (deploy/releases/<version>/manifest.json) and validates it with the
// CLI's schema (deploy/cli/src/manifest.ts). The migration head, the migration checksums and the
// protocol versions are read from inside the server image, so the manifest describes what the
// image ships, not the checkout around it.
//
//   node scripts/release/manifest.ts --version 0.1.0 --server sha256:… [--site sha256:…]
//     [--caddy caddy@sha256:…] [--channel stable] [--min-previous 0.0.9] [--lts] --out <file>
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { parseManifest, type ReleaseManifest } from "../../deploy/cli/src/manifest.ts";

const { values: a } = parseArgs({
  options: {
    version: { type: "string" },
    server: { type: "string" },
    site: { type: "string" },
    caddy: { type: "string" },
    channel: { type: "string", default: "stable" },
    "min-previous": { type: "string" },
    lts: { type: "boolean", default: false },
    out: { type: "string" },
  },
});
if (!a.version || !a.server || !a.out) {
  process.stderr.write("manifest.ts: --version, --server and --out are required\n");
  process.exit(2);
}

// Runs in the server image, as the CLI's own in-container programs do.
const INSPECT_JS = `
const { readMigrations } = await import("/app/packages/db/src/runner.ts");
const { PROTOCOL } = await import("/app/packages/schema/src/protocol.ts");
const files = readMigrations();
process.stdout.write(JSON.stringify({
  head: Math.max(0, ...files.map((f) => f.version)),
  checksums: Object.fromEntries(files.map((f) => [String(f.version), f.sha256])),
  served: [PROTOCOL.current],
}) + "\\n");
`;
const out = execFileSync(
  "docker",
  ["run", "--rm", "-i", "--network", "none", a.server, "node", "--input-type=module", "-"],
  { input: INSPECT_JS, encoding: "utf8" },
);
const image = JSON.parse(out.trim().split("\n").at(-1)!) as {
  head: number;
  checksums: Record<string, string>;
  served: number[];
};

const manifest: ReleaseManifest = parseManifest(
  {
    manifestVersion: 1,
    version: a.version,
    channel: a.channel,
    releasedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    images: {
      server: a.server,
      ...(a.site ? { site: a.site } : {}),
      ...(a.caddy ? { caddy: a.caddy } : {}),
    },
    migrations: { head: image.head, checksums: image.checksums },
    minPreviousVersion: a["min-previous"] ?? null,
    protocols: { served: image.served },
    lts: a.lts,
    upgradeNote: `docs/upgrades/${a.version}.md`,
  },
  "new manifest",
);
mkdirSync(dirname(a.out), { recursive: true });
writeFileSync(a.out, JSON.stringify(manifest, null, 2) + "\n");
process.stdout.write(`wrote ${a.out}\n`);
