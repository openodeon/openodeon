/**
 * The "New build" dialog against a fake API: it asks for the platforms and nothing else, says
 * what each will make, starts one build a platform with no target of its own, and leaves out a
 * platform that is not set up.
 */
import type { Build } from "@openodeon/sdk";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { NewBuild } from "../../src/app/builds/new-build.tsx";
import { event, renderInApp } from "../render.tsx";
import { serve, type Served } from "../site/publish/serve.ts";

const identity = (over: Record<string, unknown> = {}) => ({
  eventId: event.id,
  iosBundleId: "org.lake.app",
  androidApplicationId: "org.lake.app",
  displayName: { en: "Lake" },
  version: "1.0.1",
  androidCertFingerprints: [],
  missing: { ios: [], android: [] },
  ...over,
});

const build = (over: Partial<Build>): Build =>
  ({
    id: "b",
    eventId: event.id,
    platform: "ios",
    state: "uploaded",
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

let api: Served;
beforeEach(() => {
  api = serve();
});

async function open(i: Record<string, unknown>, builds: Build[]) {
  api.on("GET", "/v1/app-identity", i);
  api.on("GET", "/v1/builds", { items: builds, nextCursor: null });
  renderInApp(<NewBuild />, { router: true });
  fireEvent.click(await screen.findByTestId("build-new"));
  return within(await screen.findByRole("dialog", { name: "New build" }));
}

describe("the New build dialog", () => {
  it("chooses every platform that is ready, says what each makes, and starts them", async () => {
    const drafts: unknown[] = [];
    api.handle("POST", "/v1/builds", ({ body }) => {
      drafts.push(body);
      return build({ id: `d${drafts.length}`, state: "draft" });
    });
    api.on("POST", "/v1/builds/d1/start", build({ id: "d1", state: "requested" }));
    api.on("POST", "/v1/builds/d2/start", build({ id: "d2", state: "requested" }));
    const d = await open(identity(), [build({})]);
    const ios = await d.findByTestId("new-build-ios");
    expect(ios.textContent).toContain("Version 1.0.1 (4) · TestFlight");
    // Android has no build yet: its first is the file a person uploads.
    const android = d.getByTestId("new-build-android");
    expect(android.textContent).toContain(
      "Version 1.0.1 (1) · A file you upload to Google Play by hand",
    );
    expect(within(ios).getByRole("checkbox")).toHaveProperty("checked", true);
    expect(within(android).getByRole("checkbox")).toHaveProperty("checked", true);
    const start = d.getByTestId("new-build-start");
    expect(start.textContent).toBe("Start 2 builds");
    fireEvent.click(start);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Only the platform is sent: where a build goes is the server's to choose.
    expect(drafts).toEqual([{ platform: "ios" }, { platform: "android" }]);
  });

  it("leaves out a platform that is not set up or is building, and says why", async () => {
    const d = await open(
      identity({ missing: { ios: [], android: ["androidApplicationId", "icon"] } }),
      [build({ state: "building" })],
    );
    const ios = await d.findByTestId("new-build-ios");
    expect(ios.getAttribute("data-state")).toBe("busy");
    expect(ios.textContent).toContain("A build is in progress.");
    const android = d.getByTestId("new-build-android");
    expect(android.getAttribute("data-state")).toBe("setup");
    expect(within(android).getByRole("checkbox")).toHaveProperty("disabled", true);
    expect(within(android).getByRole("link", { name: "Set up Android" })).toBeTruthy();
    expect(d.getByTestId("new-build-start")).toHaveProperty("disabled", true);
  });

  it("keeps a refused platform open with what to fix, and starts the other", async () => {
    api.handle("POST", "/v1/builds", ({ body }) =>
      build({ id: (body as { platform: string }).platform, state: "draft" }),
    );
    api.on("POST", "/v1/builds/ios/start", {
      status: 409,
      code: "store_refused",
      details: { store: "apple", reason: "app" },
    });
    api.on("POST", "/v1/builds/android/start", build({ id: "android", state: "requested" }));
    api.on("DELETE", "/v1/builds/ios", {});
    const d = await open(identity(), []);
    fireEvent.click(await d.findByTestId("new-build-start"));
    expect((await d.findByTestId("build-store-refused")).textContent).toMatch(
      /^App Store Connect has no app with the bundle id org\.lake\.app/,
    );
    expect(d.getByTestId("new-build-android").getAttribute("data-state")).toBe("started");
    expect(api.calls.some((c) => c.method === "DELETE" && c.path === "/v1/builds/ios")).toBe(true);
  });
});
