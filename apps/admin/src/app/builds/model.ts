/**
 * What the build screens compute without the network: the build number a start would take, and
 * which states are over.
 */
import type { Build } from "@openodeon/sdk";

export type BuildState = Build["state"];
export type Platform = Build["platform"];

/** States after which nothing changes but the store's review status. */
export const FINAL: readonly BuildState[] = ["built", "uploaded", "failed", "cancelled"];
export const isFinal = (s: BuildState) => FINAL.includes(s);

/**
 * The build number a start gives a draft that names none: one more than the event's highest for
 * the platform among real builds that were or may be uploaded, by a build machine or, for the
 * file a build kept for download, by a person (the server's rule).
 */
export function nextBuildNumber(builds: readonly Build[], platform: Platform): number {
  let highest = 0;
  for (const b of builds) {
    if (b.platform !== platform || b.dryRun || b.buildNumber === null) continue;
    const taken =
      ["requested", "claimed", "building", "uploaded"].includes(b.state) ||
      (b.state === "built" && b.target === "file");
    if (!taken) continue;
    highest = Math.max(highest, b.buildNumber);
  }
  return highest + 1;
}
