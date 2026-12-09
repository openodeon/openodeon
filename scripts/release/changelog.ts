// Renders the release changelog from the pending changesets and templates/CHANGELOG.md, and the
// upgrade note from templates/upgrade-note.md when the release has none yet.
//
// Every user-facing change gets a changeset (`pnpm changeset`). One that names no package
// (`pnpm changeset --empty`) still lands in the product changelog; one that names a public package
// also bumps that package's version when `changeset version` runs.
//
//   node scripts/release/changelog.ts --version 0.1.0 --manifest <manifest.json>
//     --changelog <out CHANGELOG.md> --upgrade-note <out docs/upgrades/0.1.0.md>
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import type { ReleaseManifest } from "../../deploy/cli/src/manifest.ts";

const { values: a } = parseArgs({
  options: {
    version: { type: "string" },
    manifest: { type: "string" },
    changelog: { type: "string" },
    "upgrade-note": { type: "string" },
    "key-notice": { type: "string", default: "" },
  },
});
if (!a.version || !a.manifest || !a.changelog || !a["upgrade-note"]) {
  process.stderr.write(
    "changelog.ts: --version, --manifest, --changelog and --upgrade-note are required\n",
  );
  process.exit(2);
}

const repo = join(import.meta.dirname, "..", "..");
const changesetDir = join(repo, ".changeset");
const m = JSON.parse(readFileSync(a.manifest, "utf8")) as ReleaseManifest;

interface Changeset {
  id: string;
  releases: { name: string; type: string }[];
  summary: string;
}

/** A changeset file: YAML-ish front matter of `"package": bump` lines, then the summary. */
function parseChangeset(id: string, text: string): Changeset {
  const m = /^---\n([\s\S]*?)\n?---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new Error(`.changeset/${id}.md: no front matter`);
  const releases = m[1]!
    .split("\n")
    .map((l) => /^\s*["']?([^"':]+)["']?\s*:\s*(major|minor|patch)\s*$/.exec(l))
    .filter((r) => r !== null)
    .map((r) => ({ name: r[1]!, type: r[2]! }));
  return { id, releases, summary: m[2]!.trim() };
}

const changesets = readdirSync(changesetDir)
  .filter((f) => f.endsWith(".md") && f.toLowerCase() !== "readme.md")
  .sort()
  .map((f) => parseChangeset(f.slice(0, -3), readFileSync(join(changesetDir, f), "utf8")));

const indent = (s: string) => s.replace(/\n/g, "\n  ");
const changes = changesets.length
  ? changesets.map((c) => `- ${indent(c.summary)}`).join("\n")
  : "No changesets were recorded for this release.";

const rank = { patch: 0, minor: 1, major: 2 } as Record<string, number>;
const bumps = new Map<string, string>();
for (const c of changesets)
  for (const r of c.releases)
    if ((rank[r.type] ?? -1) > (rank[bumps.get(r.name) ?? ""] ?? -1)) bumps.set(r.name, r.type);
const packages = bumps.size
  ? [...bumps]
      .sort()
      .map(([n, t]) => `- \`${n}\`: ${t} (see its CHANGELOG.md)`)
      .join("\n")
  : "No public package changed.";

// Deliberate API breaks recorded for this release (docs/upgrades/api-breaks.json).
// `pnpm openapi:breaking` fails until the upgrade note lists each of them.
const breaksFile = join(repo, "docs", "upgrades", "api-breaks.json");
const breaks = existsSync(breaksFile)
  ? ((
      JSON.parse(readFileSync(breaksFile, "utf8")) as {
        breaks?: { release: string; method: string; path: string; text: string; reason: string }[];
      }
    ).breaks?.filter((b) => b.release === a.version) ?? [])
  : [];
const breakingChanges = breaks.length
  ? breaks
      .map((b) => `- \`${b.method.toUpperCase()} /v1${b.path}\`: ${b.text}. ${b.reason}`.trimEnd())
      .join("\n")
  : "None.";

const fill = (template: string, vars: Record<string, string>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    if (!(k in vars)) throw new Error(`template variable {{${k}}} has no value`);
    return vars[k]!;
  });
const tpl = (f: string) => readFileSync(join(import.meta.dirname, "templates", f), "utf8");

const vars = {
  version: a.version,
  date: m.releasedAt.slice(0, 10),
  channel: m.channel,
  changes,
  packages,
  keyNotice: a["key-notice"],
  migrationHead: String(m.migrations.head),
  protocols: m.protocols.served.join(", "),
  breakingChanges,
};

mkdirSync(dirname(a.changelog), { recursive: true });
writeFileSync(a.changelog, fill(tpl("CHANGELOG.md"), vars).trimEnd() + "\n");
process.stdout.write(`wrote ${a.changelog}\n`);

if (existsSync(a["upgrade-note"])) {
  process.stdout.write(`kept ${a["upgrade-note"]} (already written)\n`);
} else {
  mkdirSync(dirname(a["upgrade-note"]), { recursive: true });
  writeFileSync(a["upgrade-note"], fill(tpl("upgrade-note.md"), vars));
  process.stdout.write(`wrote ${a["upgrade-note"]} from the template: fill it in before release\n`);
}
