/**
 * The operations' cards: the minimum and recommended builds are picked among the event's uploaded
 * builds, and the block types a kill switch turns off show only while one is on.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppOperationsScreen } from "../../src/app/operations/operations.tsx";
import { AppLayout } from "../../src/app/shell/layout.tsx";
import { EventProvider } from "../../src/content/context.tsx";
import { eventCtx, mockFetch, renderInApp } from "../render.tsx";

const controls = {
  minSupportedBuild: {},
  recommendedBuild: {},
  maintenance: { enabled: false },
  killSwitches: [] as string[],
  notificationsAtLaunch: "off",
  updatedAt: "2027-06-01T10:00:00Z",
};

const build = (platform: "ios" | "android", buildNumber: number, version: string) => ({
  id: `${platform}-${buildNumber}`,
  platform,
  state: "uploaded",
  shellVersion: "0.4.0",
  version,
  buildNumber,
  target: "store",
  dryRun: false,
});

function renderOperations(routes: Record<string, unknown>) {
  const calls = mockFetch(routes);
  const ctx = {
    ...eventCtx,
    event: { ...eventCtx.event, products: { site: true, app: false, tickets: true } },
  };
  const root = createRootRoute({
    component: () => (
      <EventProvider value={ctx}>
        <Outlet />
      </EventProvider>
    ),
  });
  const app = createRoute({ getParentRoute: () => root, path: "/app", component: AppLayout });
  const operations = createRoute({
    getParentRoute: () => app,
    path: "/operations",
    component: AppOperationsScreen,
  });
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([operations])]),
    history: createMemoryHistory({ initialEntries: ["/app/operations"] }),
  });
  renderInApp(<RouterProvider router={router} />);
  return calls;
}

const patches = (calls: { url: string; init?: RequestInit }[]) =>
  calls
    .filter((c) => c.init?.method === "PATCH" && new URL(c.url).pathname === "/v1/app-controls")
    .map((c) => JSON.parse(String(c.init!.body)));

async function applyCard(testId: string) {
  await userEvent.click(screen.getByTestId(`${testId}-apply`));
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "Apply now" }));
}

describe("asking for notifications", () => {
  it("at launch is chosen among three, and says what the app then does", async () => {
    const calls = renderOperations({ "/v1/app-controls": controls });
    const select = (await screen.findByTestId("app-notifications-at-launch")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["off", "first", "every"]);
    const card = screen.getByTestId("app-notifications");
    expect(card.textContent).toContain("only at the first favorite and the first ticket");
    await userEvent.selectOptions(select, "every");
    expect(card.textContent).toContain('People can always answer "Not now"');
    await applyCard("app-notifications");
    await waitFor(() => expect(patches(calls)).toEqual([{ notificationsAtLaunch: "every" }]));
  });

  it("shows the installs with notifications on and what people answered", async () => {
    renderOperations({
      "/v1/app-controls": controls,
      "/v1/insights": {
        overview: {
          installs: { total: 400, notificationsEnabled: 180 },
          notificationAsks: { shown: 200, allowed: 120, later: 80, allowedShare: 0.6 },
        },
      },
    });
    const numbers = await screen.findByTestId("app-notifications-numbers");
    expect(numbers.textContent).toContain("Notifications are on for 180 of 400 installs (45%).");
    expect(numbers.textContent).toContain("asked 200 times: allowed 120 (60%), put off 80.");
  });
});

describe("the minimum and recommended builds", () => {
  it("are picked among the platform's uploaded builds, highest first", async () => {
    const calls = renderOperations({
      "/v1/app-controls": controls,
      "/v1/builds": {
        items: [build("ios", 11, "1.1.0"), build("android", 7, "1.2.0"), build("ios", 12, "1.2.0")],
        nextCursor: null,
      },
    });
    const ios = (await screen.findByTestId("app-build-min-ios")) as HTMLSelectElement;
    await within(ios).findByRole("option", { name: "1.2.0 (12), Store review" });
    expect([...ios.options].map((o) => o.text)).toEqual([
      "No limit",
      "1.2.0 (12), Store review",
      "1.1.0 (11), Store review",
    ]);
    const android = screen.getByTestId("app-build-min-android") as HTMLSelectElement;
    expect([...android.options].map((o) => o.value)).toEqual(["", "7"]);
    // Only uploaded builds are asked for.
    const list = calls.find((c) => new URL(c.url).pathname === "/v1/builds")!;
    expect(new URL(list.url).searchParams.get("state")).toBe("uploaded");

    await userEvent.selectOptions(ios, "12");
    await applyCard("app-builds");
    expect(patches(calls)).toEqual([{ minSupportedBuild: { ios: 12 }, recommendedBuild: {} }]);
  });

  it("keep a number no uploaded build has, and clear with no limit", async () => {
    const calls = renderOperations({
      "/v1/app-controls": { ...controls, minSupportedBuild: { ios: 5 } },
      "/v1/builds": { items: [build("ios", 12, "1.2.0")], nextCursor: null },
    });
    const ios = (await screen.findByTestId("app-build-min-ios")) as HTMLSelectElement;
    await within(ios).findByRole("option", { name: "Build 5" });
    expect(ios.value).toBe("5");
    expect(screen.getAllByText("No build uploaded yet.").length).toBe(2);

    await userEvent.selectOptions(ios, "");
    await applyCard("app-builds");
    expect(patches(calls)).toEqual([{ minSupportedBuild: {}, recommendedBuild: {} }]);
  });

  it("say when the recommended build is older than the minimum", async () => {
    renderOperations({
      "/v1/app-controls": {
        ...controls,
        minSupportedBuild: { ios: 12 },
        recommendedBuild: { ios: 11 },
      },
      "/v1/builds": {
        items: [build("ios", 12, "1.2.0"), build("ios", 11, "1.1.0")],
        nextCursor: null,
      },
    });
    expect(
      await screen.findByText("Older than the minimum: no build would get the suggestion."),
    ).toBeTruthy();
  });
});

describe("the block types switched off", () => {
  it("have no card while no kill switch is on", async () => {
    renderOperations({ "/v1/app-controls": controls });
    expect(await screen.findByTestId("app-builds")).toBeTruthy();
    expect(screen.queryByTestId("app-switches")).toBeNull();
  });

  it("are listed while one is on, and turned back on", async () => {
    const calls = renderOperations({
      "/v1/app-controls": { ...controls, killSwitches: ["block:schedule@1", "block:video@1"] },
    });
    const card = await screen.findByTestId("app-switches");
    expect(within(card).getAllByRole("checkbox").length).toBe(2);
    await userEvent.click(screen.getByTestId("app-switch-block:video@1"));
    await applyCard("app-switches");
    expect(patches(calls)).toEqual([{ killSwitches: ["block:schedule@1"] }]);
  });
});
