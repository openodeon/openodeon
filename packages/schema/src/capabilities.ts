/**
 * Capability sets. An app binary reports the block types it can render; the server compiles the
 * layout for that set, falling back for the rest.
 *
 * - Capability set: block types (`name@major`), deduplicated and sorted by code unit.
 * - `capsHash`: lowercase hex sha256 of the UTF-8 bytes of the sorted types joined by `\n`
 *   (no trailing newline). The empty set hashes the empty string.
 */
import { BLOCK_TYPE } from "./blocks/define.ts";
import { blockRegistry } from "./blocks/index.ts";
import { sha256Hex } from "./sha256.ts";

export function capabilitySet(types: Iterable<string>): string[] {
  const out = [...new Set(types)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const t of out) if (!BLOCK_TYPE.test(t)) throw new Error(`invalid block type "${t}"`);
  return out;
}

export function capsHash(types: Iterable<string>): string {
  return sha256Hex(capabilitySet(types).join("\n"));
}

/** Every block type this schema defines. */
export function currentCapabilities(): string[] {
  return capabilitySet(blockRegistry.types());
}

/**
 * The block types an app can be asked to render: those defined for the `app` surface. Generated
 * `Capabilities` for Swift and Kotlin list these.
 */
export function appCapabilities(): string[] {
  return capabilitySet(
    blockRegistry
      .all()
      .filter((d) => d.surfaces.includes("app"))
      .map((d) => d.type),
  );
}
