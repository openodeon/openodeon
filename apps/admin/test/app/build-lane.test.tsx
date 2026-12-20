/**
 * A platform's steps against a fake API: a build has no page, so its step says that it is in
 * progress and cancels it, and says of a failed one that it is not the organizer's to fix.
 */
import type { Build } from "@openodeon/sdk";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BuildLaneScreen } from "../../src/app/builds/lanes.tsx";
import { event, mockFetch, renderInApp } from "../render.tsx";

const identity = {
  eventId: event.id,
  iosBundleId: "org.lake.app",
  androidApplicationId: "org.lake.app",
  displayName: { en: "Lake" },
  version: "1.0.0",
  androidCertFingerprints: [],
  missing: { ios: [], android: [] },
};

const build = (over: Partial<Build>): Build =>
  ({
    id: "b",
    eventId: event.id,
    platform: "ios",
    state: "requested",
    shellVersion: "0.4.0",
    version: "1.0.0",
    buildNumber: 3,
    releaseNotes: {},
    target: "internal",
    dryRun: false,
    promotes: null,
    rolloutId: null,
    error: null,
    reviewStatus: null,
    artifacts: [],
    requestedAt: "2027-07-01T10:00:00Z",
    ...over,
  }) as Build;

const lane = (b: Build) =>
  mockFetch({
    "/v1/app-identity": identity,
    "/v1/builds": { items: [b], nextCursor: null },
  });

describe("a step's build", () => {
  it("says it is in progress, offers no second start, and is cancelled from the step", async () => {
    const calls = lane(build({}));
    renderInApp(<BuildLaneScreen platform="ios" />, { router: true });
    const step = within(await screen.findByTestId("step-testers"));
    const running = step.getByTestId("step-build");
    expect(running.getAttribute("data-state")).toBe("running");
    expect(running.textContent).toContain("Waiting to start");
    expect(running.textContent).toContain("You can leave this page");
    expect(step.queryByTestId("step-run-testers")).toBeNull();
    expect(step.queryByRole("link")).toBeNull();
    fireEvent.click(step.getByTestId("step-cancel"));
    const confirm = within(await screen.findByRole("alertdialog", { name: "Cancel this build?" }));
    fireEvent.click(confirm.getByRole("button", { name: "Cancel it" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.init?.method === "POST" && c.url.endsWith("/v1/builds/b/cancel")),
      ).toBe(true),
    );
  });

  it("says a failed build is not the organizer's to fix, and offers to start again", async () => {
    lane(build({ state: "failed", error: "lane_build_failed" }));
    renderInApp(<BuildLaneScreen platform="ios" />, { router: true });
    const step = within(await screen.findByTestId("step-testers"));
    expect(step.getByTestId("step-build").textContent).toBe(
      "The build failed. Nothing you set up here caused it. Start it again; if it fails again, tell the operator.",
    );
    expect(step.queryByText(/log/)).toBeNull();
    expect(step.getByTestId("step-run-testers").textContent).toBe("Build for TestFlight");
  });

  it("offers no second build once the first is uploaded: the next ones start from Builds", async () => {
    lane(build({ state: "uploaded" }));
    renderInApp(<BuildLaneScreen platform="ios" />, { router: true });
    const review = await screen.findByTestId("step-review");
    expect(review.getAttribute("data-next")).toBe("true");
    fireEvent.click(within(screen.getByTestId("step-testers")).getByRole("button"));
    const step = within(screen.getByTestId("step-testers"));
    expect(step.getByTestId("step-build").textContent).toBe("Uploaded");
    expect(step.queryByTestId("step-run-testers")).toBeNull();
  });
});
