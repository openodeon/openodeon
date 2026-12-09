/**
 * Refreshes `test/filter-lists/extract.txt`: the rules of the filter lists ad blockers load by
 * default that could hide a promo on a page or block what it loads, so
 * `test/filter-lists.test.ts` checks the rendered page against them without the network.
 *
 *   node scripts/filter-lists.ts
 *
 * The lists are EasyList and EasyPrivacy (what Adblock Plus, AdGuard and uBlock Origin load
 * first) and uBlock Origin's own filters and privacy lists. Kept from them:
 *
 * - generic element hiding rules (`##selector`, for every site) whose selector names a word a
 *   promo's markup holds or might (`promo`, `sponsor`, `figure`, `note`, `band`, `slot`, a
 *   `rel`, `target`, `alt`, size or `src` attribute, `data-odeon`). Rules on a link's target
 *   (`[href…]`) are left out: they hide links to given sites, which is the organizer's choice of
 *   address, not the renderer's.
 * - network rules for any site (no `||host` anchor, no `domain=`) whose pattern names what a
 *   page with promos requests: `hit`, `/_/`, `/media/`, `/assets/`, `promo`, `sponsor`,
 *   `insights`, `beacon`.
 *
 * Exceptions (`@@`, `#@#`) are left out, so the check is stricter than a blocker.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const LISTS = [
  "https://easylist.to/easylist/easylist.txt",
  "https://easylist.to/easylist/easyprivacy.txt",
  "https://ublockorigin.github.io/uAssets/filters/filters.txt",
  "https://ublockorigin.github.io/uAssets/filters/privacy.txt",
];

const COSMETIC =
  /promo|sponsor|figure|figcaption|\[rel|\[target|\[alt|\[width|\[height|\[src|data-odeon|note|band|slot/i;
const NETWORK = /hit|\/_\/|\/media\/|\/assets\/|promo|sponsor|insights|beacon/i;

const out = new Set<string>();
const sources: string[] = [];
for (const url of LISTS) {
  const text = await (await fetch(url)).text();
  const version = /^! (?:Version|Last modified): (.+)$/m.exec(text)?.[1] ?? "unknown";
  sources.push(`! ${url} version ${version}`);
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("!") || line.startsWith("[") || line.startsWith("@@")) continue;
    if (line.startsWith("##")) {
      if (COSMETIC.test(line) && !/href/i.test(line)) out.add(line);
      continue;
    }
    // Hiding rules of given sites, scriptlets, exceptions and procedural rules.
    if (/#[@?$%]?#/.test(line)) continue;
    if (line.startsWith("||") || line.startsWith("|http") || /domain=/.test(line)) continue;
    if (NETWORK.test(line.split("$")[0]!)) out.add(line);
  }
}

const file = join(dirname(fileURLToPath(import.meta.url)), "../test/filter-lists/extract.txt");
writeFileSync(
  file,
  [
    "! The rules of the default filter lists that could hide a promo or block what it loads,",
    "! written by `node scripts/filter-lists.ts`, which says what is kept and why.",
    `! Fetched ${new Date().toISOString().slice(0, 10)} from:`,
    ...sources,
    "! EasyList and EasyPrivacy are dual licensed GPL 3.0 or later and CC BY-SA 3.0; uBlock Origin's",
    "! lists are GPL 3.0. This extract is test data, under those licences.",
    ...[...out].sort(),
    "",
  ].join("\n"),
);
process.stdout.write(`filter-lists: ${out.size} rules written to ${file}\n`);
