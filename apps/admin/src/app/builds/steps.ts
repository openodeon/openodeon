/**
 * The steps that take a platform's app from nothing to its store, and where an event stands on
 * each, computed from what the server already says: what a real build still lacks
 * (`identity.missing`), the event's builds, and whether push is set up. Each platform has its own
 * steps, so one can be finished while the other waits.
 *
 * A platform needs one build to reach its store: the one for TestFlight on iOS, the file a person
 * uploads by hand on Android. Review compiles nothing: it sends a build the store already has.
 * The builds after the first are started from the builds screen (`new-build.tsx`), and each is
 * sent for review from the review step.
 */
import type { AppIdentity, Build } from "@openodeon/sdk";
import type { Platform } from "./model.ts";

export type StepId = "basics" | "connect" | "first" | "push" | "testers" | "review" | "links";

/** `running` and `failed` are the latest build's of a step a build makes. */
type StepState = "todo" | "running" | "failed" | "done";

export interface Step {
  id: StepId;
  state: StepState;
  /** Never the next step, and not counted: the app reaches the store without it. */
  optional: boolean;
  /** What the step's own form still has to be given, as the server's requirement codes. */
  missing: string[];
  /** What other steps have to give first, before this step's build can start. */
  blocked: string[];
  /** Review only: the build it sends, the newest one the store already has. */
  source: Build | null;
  /** Review only: the step that makes the build to send, while there is none. */
  needs: StepId | null;
  /** The build that says where the step is: the one that finished it, else the latest. */
  build: Build | null;
}

export interface Lane {
  platform: Platform;
  steps: Step[];
  /** The first step that is not done, optional ones aside. Null once every step is done. */
  next: StepId | null;
  done: number;
  total: number;
  /** Something of this platform exists: its app id, or a build. */
  started: boolean;
  /** The newest build the store has that was not sent for review yet. */
  toSend: Build | null;
}

/** The requirements each step's form sets, by platform. */
export const STEP_REQUIREMENTS: Record<Platform, Partial<Record<StepId, string[]>>> = {
  ios: {
    basics: ["iosBundleId", "displayName", "icon"],
    connect: ["appleTeamId", "credentials.asc_api_key"],
  },
  android: {
    basics: ["androidApplicationId", "displayName", "icon"],
    connect: ["credentials.play_service_account"],
  },
};

const ORDER: Record<Platform, StepId[]> = {
  ios: ["basics", "connect", "push", "testers", "review"],
  // The first file needs no Play account, so it comes before connecting one. It is the build
  // that reaches the store, and an Android build carries its push settings: push comes before it.
  android: ["basics", "push", "first", "connect", "review", "links"],
};

/** The credential that sends a build the store has for review. */
const UPLOAD_CREDENTIAL: Record<Platform, string> = {
  ios: "credentials.asc_api_key",
  android: "credentials.play_service_account",
};

/**
 * A build that can be sent for review: one that compiled and that the store has, uploaded for
 * testers or, on Android, built as a file, which a person uploads to the testing track.
 */
const promotable = (b: Build) =>
  b.promotes === null &&
  ((b.state === "uploaded" && b.target === "internal") ||
    (b.platform === "android" && b.state === "built" && b.target === "file"));

const RUNNING: readonly Build["state"][] = ["requested", "claimed", "building"];

/** Where a step that a build makes stands: done by any build that succeeded, else the latest. */
function fromBuilds(
  builds: readonly Build[],
  succeeded: (b: Build) => boolean,
): Pick<Step, "state" | "build"> {
  const done = builds.find(succeeded);
  if (done) return { state: "done", build: done };
  // Newest first: a cancelled build says nothing, the one before it does.
  const latest = builds.find((b) => b.state !== "draft" && b.state !== "cancelled") ?? null;
  if (latest && RUNNING.includes(latest.state)) return { state: "running", build: latest };
  if (latest?.state === "failed") return { state: "failed", build: latest };
  return { state: "todo", build: null };
}

/**
 * A platform's steps. `builds` are the event's, newest first; `push` is whether the platform's
 * push credential is set up, null for a person who may not see credentials.
 */
export function lane(
  platform: Platform,
  identity: Pick<
    AppIdentity,
    "missing" | "iosBundleId" | "androidApplicationId" | "androidCertFingerprints"
  >,
  builds: readonly Build[],
  push: boolean | null,
): Lane {
  const mine = builds.filter((b) => b.platform === platform);
  // A dry run, which the API still makes, belongs to no step.
  const real = mine.filter((b) => !b.dryRun);
  const lacks = identity.missing[platform];
  const lacking = (id: StepId) =>
    (STEP_REQUIREMENTS[platform][id] ?? []).filter((code) => lacks.includes(code));
  const uploaded = (b: Build) => b.state === "uploaded";
  // A build for a store needs everything; the file of a first upload needs no Play account.
  const forFile = lacks.filter((code) => code !== "credentials.play_service_account");
  const promotions = real.filter((b) => b.target === "store");
  const source = real.find(promotable) ?? null;
  // Where the newest build the store has is on its way to review, if it was sent at all.
  const sending = source
    ? fromBuilds(
        promotions.filter((b) => b.promotes === source.id),
        uploaded,
      )
    : null;
  const steps = ORDER[platform].map((id): Step => {
    const base = {
      id,
      optional: false,
      missing: [],
      blocked: [],
      build: null,
      source: null,
      needs: null,
    };
    switch (id) {
      case "basics":
      case "connect": {
        const missing = lacking(id);
        return { ...base, missing, state: missing.length ? "todo" : "done" };
      }
      case "first": {
        const file = fromBuilds(
          real.filter((b) => b.target === "file"),
          (b) => b.state === "built",
        );
        const store = real.find(uploaded);
        return {
          ...base,
          ...(file.state !== "done" && store ? { state: "done", build: store } : file),
          blocked: forFile,
        };
      }
      case "push":
        return { ...base, optional: true, state: push ? "done" : "todo" };
      case "testers":
        return {
          ...base,
          ...fromBuilds(
            real.filter((b) => b.target !== "file"),
            uploaded,
          ),
          blocked: lacks,
        };
      case "links":
        return {
          ...base,
          optional: true,
          state: identity.androidCertFingerprints.length ? "done" : "todo",
        };
      case "review": {
        return {
          ...base,
          // The newest build's own promotion says where the step is; before it is sent, an
          // earlier build that was reviewed keeps the step done.
          ...(sending && sending.state !== "todo" ? sending : fromBuilds(promotions, uploaded)),
          // What the source build needed, it had: sending it takes the store's credential only.
          blocked: lacks.filter((code) => code === UPLOAD_CREDENTIAL[platform]),
          source,
          needs: source ? null : platform === "ios" ? "testers" : "first",
        };
      }
    }
  });
  const required = steps.filter((s) => !s.optional);
  return {
    platform,
    steps,
    next: required.find((s) => s.state !== "done")?.id ?? null,
    done: required.filter((s) => s.state === "done").length,
    total: required.length,
    started:
      mine.length > 0 ||
      !!(platform === "ios" ? identity.iosBundleId : identity.androidApplicationId),
    toSend: source && sending?.state === "todo" ? source : null,
  };
}
