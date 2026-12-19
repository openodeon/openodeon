/**
 * What the build screens compute without the network: the build number a start would
 * take, a build's timeline of states, which states are over, and the draft form's values.
 */
import { appVersion } from "@openodeon/schema";
import type { Build, BuildDraftInput } from "@openodeon/sdk";

export type BuildState = Build["state"];
export type Platform = Build["platform"];

/** States after which nothing changes but the store's review status. */
export const FINAL: readonly BuildState[] = ["built", "uploaded", "failed", "cancelled"];
export const isFinal = (s: BuildState) => FINAL.includes(s);
/** States a person can still cancel. */
export const isCancellable = (s: BuildState) =>
  s === "requested" || s === "claimed" || s === "building";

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

export type Step = "draft" | "requested" | "claimed" | "building" | "end";

/** A build's steps in order, each reached or not, with its time when the build records one. */
export function timeline(b: Build): { step: Step; reached: boolean; at: string | null }[] {
  const order: BuildState[] = ["draft", "requested", "claimed", "building"];
  const reachedIndex = isFinal(b.state) ? order.length : order.indexOf(b.state);
  // A build cancelled before an agent took it never reached claimed or building.
  const claimed = b.claimedAt !== null;
  return [
    { step: "draft", reached: true, at: b.createdAt },
    { step: "requested", reached: reachedIndex >= 1 && b.requestedAt !== null, at: b.requestedAt },
    { step: "claimed", reached: reachedIndex >= 2 && claimed, at: b.claimedAt },
    {
      step: "building",
      reached:
        b.state === "building" ||
        b.state === "built" ||
        b.state === "uploaded" ||
        (b.state === "failed" && claimed),
      at: null,
    },
    { step: "end", reached: isFinal(b.state), at: b.finishedAt },
  ];
}

/** The draft form: every field present, numbers and the version as typed. */
export interface DraftValues {
  platform: Platform;
  shellVersion: string;
  version: string;
  buildNumber: string;
  releaseNotes: Record<string, string>;
  target: Build["target"];
  dryRun: boolean;
}

export const emptyDraft = (): DraftValues => ({
  platform: "ios",
  shellVersion: "",
  version: "",
  buildNumber: "",
  releaseNotes: {},
  target: "internal",
  dryRun: false,
});

export const draftValues = (b: Build): DraftValues => ({
  platform: b.platform,
  shellVersion: b.shellVersion,
  version: b.version ?? "",
  buildNumber: b.buildNumber === null ? "" : String(b.buildNumber),
  releaseNotes: { ...b.releaseNotes },
  target: b.target,
  dryRun: b.dryRun,
});

/** The body of a new draft from the form. */
export function draftInput(v: DraftValues): BuildDraftInput {
  const notes = Object.fromEntries(
    Object.entries(v.releaseNotes)
      .map(([l, s]) => [l, s.trim()] as const)
      .filter(([, s]) => s),
  );
  return {
    platform: v.platform,
    ...(v.shellVersion.trim() ? { shellVersion: v.shellVersion.trim() } : {}),
    ...(v.version.trim() ? { version: v.version.trim() } : {}),
    ...(v.buildNumber.trim() ? { buildNumber: Number(v.buildNumber) } : {}),
    releaseNotes: notes,
    target: v.target,
    dryRun: v.dryRun,
  };
}

/** The update from a stored draft to the form: only what changed, `null` clears. */
export function draftUpdate(stored: DraftValues, v: DraftValues): Record<string, unknown> {
  const a = draftInput(stored);
  const b = draftInput(v);
  const out: Record<string, unknown> = {};
  for (const k of ["platform", "target", "dryRun"] as const) if (a[k] !== b[k]) out[k] = b[k];
  // A stored draft always names a shell: an emptied field keeps it.
  if (b.shellVersion && a.shellVersion !== b.shellVersion) out.shellVersion = b.shellVersion;
  if (a.version !== b.version) out.version = b.version ?? null;
  if (a.buildNumber !== b.buildNumber) out.buildNumber = b.buildNumber ?? null;
  if (JSON.stringify(a.releaseNotes) !== JSON.stringify(b.releaseNotes))
    out.releaseNotes = b.releaseNotes;
  return out;
}

/** The form's checks, by field. */
export function draftErrors(
  v: DraftValues,
): Partial<Record<keyof DraftValues, "shell" | "version" | "number">> {
  const e: Partial<Record<keyof DraftValues, "shell" | "version" | "number">> = {};
  if (v.shellVersion.trim() && !appVersion.safeParse(v.shellVersion.trim()).success)
    e.shellVersion = "shell";
  if (v.version.trim() && !appVersion.safeParse(v.version.trim()).success) e.version = "version";
  if (v.buildNumber.trim() && !/^[1-9][0-9]{0,8}$/.test(v.buildNumber.trim()))
    e.buildNumber = "number";
  return e;
}

/** How often a running build's log and state are read again. */
export const LOG_POLL_MS = 2000;
