/**
 * Query keys are written in the areas' `queries.ts` only: a key typed again in a screen is how a
 * list comes to be cached under one key and invalidated under another. This reads the sources and
 * names every literal key outside those files.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");

/** A key written where it is used: `queryKey: [`, `queryKey={[`, `setQueryData([` and the like. */
const LITERAL_KEYS = [
  /\bqueryKey\s*[:=]\s*\{?\s*\[/g,
  /\b(?:set|get)Quer(?:y|ies)Data\s*(?:<[^()]*>)?\(\s*\[/g,
  /\b(?:getQueryState|ensureQueryData)\s*(?:<[^()]*>)?\(\s*\[/g,
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && entry.name !== "queries.ts" ? [path] : [];
  });
}

describe("query keys", () => {
  it("are literal only in queries.ts files", () => {
    const found: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, "utf8");
      for (const pattern of LITERAL_KEYS) {
        for (const match of text.matchAll(pattern)) {
          const line = text.slice(0, match.index).split("\n").length;
          found.push(`${relative(SRC, file)}:${line}`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});
