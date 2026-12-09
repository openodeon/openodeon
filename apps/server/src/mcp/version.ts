import { readFileSync } from "node:fs";

/**
 * The product version the MCP server reports: `ODEON_RELEASE` when the install sets it (Compose
 * passes it), else the repository's root package.json, which the release process versions.
 */
export function productVersion(): string {
  if (process.env.ODEON_RELEASE) return process.env.ODEON_RELEASE;
  try {
    const root = new URL("../../../../package.json", import.meta.url);
    const v = (JSON.parse(readFileSync(root, "utf8")) as { version?: string }).version;
    return v ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}
