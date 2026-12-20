/**
 * The steps of a platform's lane on the builds screen: where an event stands on each, from what
 * a real build still lacks and the builds made so far, and which step is next.
 */
import type { Build } from "@openodeon/sdk";
import { describe, expect, it } from "vitest";
import { nextBuildNumber, nextTarget } from "../../src/app/builds/model.ts";
import { lane } from "../../src/app/builds/steps.ts";

const build = (over: Partial<Build>): Build => ({
  id: "b",
  eventId: "e",
  platform: "ios",
  state: "draft",
  shellVersion: "0.4.0",
  version: null,
  buildNumber: null,
  releaseNotes: {},
  target: "internal",
  dryRun: false,
  promotes: null,
  caps: null,
  rolloutId: null,
  manifestSha256: null,
  agent: null,
  attempts: 0,
  error: null,
  reviewStatus: null,
  reviewUpdatedAt: null,
  artifacts: [],
  createdBy: null,
  requestedBy: null,
  createdAt: "2027-07-01T10:00:00Z",
  updatedAt: "2027-07-01T10:00:00Z",
  requestedAt: null,
  claimedAt: null,
  finishedAt: null,
  ...over,
});

const nothing = {
  iosBundleId: null,
  androidApplicationId: null,
  androidCertFingerprints: [],
  missing: {
    ios: ["iosBundleId", "displayName", "icon", "appleTeamId", "credentials.asc_api_key"],
    android: ["androidApplicationId", "displayName", "icon", "credentials.play_service_account"],
  },
};
const states = (l: ReturnType<typeof lane>) =>
  Object.fromEntries(l.steps.map((s) => [s.id, s.state]));

describe("a platform's lane", () => {
  it("starts at the basics, with every build waiting for what it needs", () => {
    const l = lane("ios", nothing, [], null);
    expect(l).toMatchObject({ started: false, next: "basics", done: 0, total: 4 });
    expect(l.steps.map((s) => s.id)).toEqual(["basics", "connect", "push", "testers", "review"]);
    const step = (id: string) => l.steps.find((s) => s.id === id)!;
    expect(step("basics").missing).toEqual(["iosBundleId", "displayName", "icon"]);
    expect(step("testers").blocked).toEqual(nothing.missing.ios);
    expect(step("push")).toMatchObject({ optional: true, state: "todo" });
    // Nothing the store has yet: review names the step that makes it.
    expect(step("review")).toMatchObject({
      source: null,
      needs: "testers",
      blocked: ["credentials.asc_api_key"],
    });
  });

  it("moves on platform by platform, and counts no dry run", () => {
    const identity = {
      iosBundleId: "org.example.fest",
      androidApplicationId: null,
      androidCertFingerprints: [],
      missing: { ios: [], android: nothing.missing.android },
    };
    const dry = build({ id: "1", dryRun: true, state: "built" });
    expect(lane("ios", identity, [dry], true)).toMatchObject({ next: "testers", done: 2 });
    expect(lane("android", identity, [dry], null)).toMatchObject({ started: false, done: 0 });
    const running = build({ id: "2", state: "building" });
    expect(states(lane("ios", identity, [running], false))).toMatchObject({
      testers: "running",
      review: "todo",
    });
    const uploaded = build({ id: "3", state: "uploaded" });
    const l = lane("ios", identity, [uploaded], false);
    expect(states(l)).toMatchObject({ testers: "done", review: "todo" });
    expect(l.next).toBe("review");
    expect(l.steps.find((s) => s.id === "review")).toMatchObject({
      source: uploaded,
      needs: null,
      blocked: [],
    });
    // The latest build of a step says where it is, unless an earlier one finished it.
    const failed = build({
      id: "4",
      state: "failed",
      target: "store",
      error: "lane_upload_failed",
    });
    expect(states(lane("ios", identity, [failed, uploaded], false))).toMatchObject({
      testers: "done",
      review: "failed",
    });
    const store = build({ id: "5", state: "uploaded", target: "store" });
    expect(lane("ios", identity, [store], false)).toMatchObject({ next: null, done: 4, total: 4 });
    // A promotion compiles nothing and finishes review; it is not itself a build to send.
    const promotion = build({ id: "6", state: "uploaded", target: "store", promotes: "3" });
    const sent = lane("ios", identity, [promotion, uploaded], false);
    expect(sent).toMatchObject({ next: null, done: 4 });
    expect(sent.steps.find((s) => s.id === "review")).toMatchObject({
      state: "done",
      build: promotion,
      source: uploaded,
    });
  });

  it("has Android make its first file without the Play account", () => {
    const identity = {
      iosBundleId: null,
      androidApplicationId: "org.example.fest",
      androidCertFingerprints: [],
      missing: { ios: nothing.missing.ios, android: ["credentials.play_service_account"] },
    };
    const l = lane("android", identity, [], null);
    const step = (id: string) => l.steps.find((s) => s.id === id)!;
    expect(l).toMatchObject({ next: "first", total: 4 });
    expect(l.steps.map((s) => s.id)).toEqual([
      "basics",
      "push",
      "first",
      "connect",
      "review",
      "links",
    ]);
    // The signing certificates are an extra: never the next step, and not counted.
    expect(step("links")).toMatchObject({ optional: true, state: "todo" });
    expect(step("connect")).toMatchObject({
      state: "todo",
      missing: ["credentials.play_service_account"],
    });
    expect(step("first").blocked).toEqual([]);
    expect(step("review")).toMatchObject({ source: null, needs: "first" });
    const file = build({
      id: "1",
      platform: "android",
      target: "file",
      state: "built",
      buildNumber: 4,
    });
    const built = lane("android", identity, [file], null);
    expect(states(built)).toMatchObject({ first: "done", review: "todo" });
    // The file a person uploaded is what review sends, once the Play account is there.
    expect(built.steps.find((s) => s.id === "review")).toMatchObject({
      source: file,
      needs: null,
      blocked: ["credentials.play_service_account"],
    });
    // A person uploads that file: its number is taken.
    expect(nextBuildNumber([file], "android")).toBe(5);
  });

  it("sends each new build for review, the newest the store has", () => {
    const identity = {
      iosBundleId: "org.example.fest",
      androidApplicationId: null,
      androidCertFingerprints: [],
      missing: { ios: [], android: nothing.missing.android },
    };
    const first = build({ id: "1", state: "uploaded", version: "1.0.0", buildNumber: 1 });
    const reviewed = build({ id: "2", state: "uploaded", target: "store", promotes: "1" });
    expect(lane("ios", identity, [reviewed, first], false).toSend).toBeNull();
    // A build made after it waits to be sent: every step stays done, and the lane names it.
    const second = build({ id: "3", state: "uploaded", version: "1.0.1", buildNumber: 2 });
    const waiting = lane("ios", identity, [second, reviewed, first], false);
    expect(waiting).toMatchObject({ next: null, toSend: second });
    expect(waiting.steps.find((s) => s.id === "review")).toMatchObject({
      state: "done",
      source: second,
    });
    // Its own promotion says where the step is from then on.
    const sending = build({ id: "4", state: "building", target: "store", promotes: "3" });
    const sent = lane("ios", identity, [sending, second, reviewed, first], false);
    expect(sent.toSend).toBeNull();
    expect(sent.steps.find((s) => s.id === "review")).toMatchObject({
      state: "running",
      build: sending,
    });
  });
});

describe("where a build goes", () => {
  it("is TestFlight on iOS, and on Android a file until Play takes the app's builds", () => {
    const account = ["credentials.play_service_account"];
    const file = build({ platform: "android", target: "file", state: "built" });
    expect(nextTarget([], "ios", account)).toBe("internal");
    expect(nextTarget([], "android", [])).toBe("file");
    expect(nextTarget([file], "android", account)).toBe("file");
    expect(nextTarget([file], "android", [])).toBe("internal");
    // A file that failed, a dry run and an iOS build are no first upload.
    expect(nextTarget([{ ...file, state: "failed" }], "android", [])).toBe("file");
    expect(nextTarget([{ ...file, dryRun: true }], "android", [])).toBe("file");
    expect(nextTarget([build({ state: "uploaded" })], "android", [])).toBe("file");
  });
});
