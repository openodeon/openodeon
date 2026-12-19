/**
 * The app's layout for an event without the app: it opens the operations, the one app screen the
 * shell leaves open then, without the app draft, its header or the preview. With the app, the
 * layout loads the draft and its top bar holds Publish only on the screens whose changes go out
 * with it: undo and redo too where the draft is edited, neither on the operations.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppOperationsScreen } from "../../src/app/operations/operations.tsx";
import { AppLayout } from "../../src/app/shell/layout.tsx";
import { EventProvider } from "../../src/content/context.tsx";
import { eventCtx, mockFetch, renderInApp } from "../render.tsx";
import { appDoc } from "./fakes.tsx";

const controls = {
  minSupportedBuild: {},
  recommendedBuild: {},
  maintenance: { enabled: false },
  killSwitches: [],
  notificationsAtLaunch: "off",
  updatedAt: null,
};

function renderOperations(products: { site: boolean; app: boolean }, path = "/app/operations") {
  const ctx = {
    ...eventCtx,
    event: { ...eventCtx.event, products: { tickets: true, ...products } },
  };
  const root = createRootRoute({
    component: () => (
      <EventProvider value={ctx}>
        <Outlet />
      </EventProvider>
    ),
  });
  const app = createRoute({
    getParentRoute: () => root,
    path: "/app",
    component: AppLayout,
  });
  const operations = createRoute({
    getParentRoute: () => app,
    path: "/operations",
    component: AppOperationsScreen,
  });
  // Stand-ins for the screens whose bar holds Publish.
  const others = ["/screens", "/versions"].map((p) =>
    createRoute({
      getParentRoute: () => app,
      path: p,
      component: () => <p>{p}</p>,
    }),
  );
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([operations, ...others])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  renderInApp(<RouterProvider router={router} />);
}

describe("the app's operations for an event without the app", () => {
  it("shows the controls without the draft or the header that publishes", async () => {
    const calls = mockFetch({ "/v1/app-controls": controls });
    renderOperations({ site: true, app: false });
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeTruthy();
    expect(await screen.findByTestId("app-maintenance")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /versions/i })).toBeNull();
    // Neither the app document nor its published state is asked.
    const paths = calls.map((c) => new URL(c.url).pathname);
    expect(paths).toContain("/v1/app-controls");
    expect(paths.filter((p) => p === "/v1/app" || p.startsWith("/v1/app/"))).toEqual([]);
  });

  it("keeps the draft for an event with the app, with no Publish or undo on the operations", async () => {
    const calls = mockFetch({
      "/v1/app-controls": controls,
      "/v1/app/diff": { from: null, to: null, unchanged: false },
      "/v1/app": appDoc(),
    });
    renderOperations({ site: true, app: true });
    expect(await screen.findByTestId("app-maintenance")).toBeTruthy();
    expect(calls.map((c) => new URL(c.url).pathname)).toContain("/v1/app");
    expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Published versions" })).toBeNull();
  });

  const withApp = {
    "/v1/app-controls": controls,
    "/v1/app/diff": { from: null, to: null, unchanged: false },
    "/v1/app": appDoc(),
  };

  it("holds the versions, the published state, Publish, undo and redo on an editing screen", async () => {
    mockFetch(withApp);
    renderOperations({ site: true, app: true }, "/app/screens");
    expect(await screen.findByRole("button", { name: /^Publish/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Published versions" })).toBeTruthy();
    expect(screen.getByTestId("publish-status")).toBeTruthy();
  });

  it("holds the same cluster without undo and redo on the published versions", async () => {
    mockFetch(withApp);
    renderOperations({ site: true, app: true }, "/app/versions");
    expect(await screen.findByRole("button", { name: /^Publish/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Published versions" })).toBeTruthy();
    expect(screen.getByTestId("publish-status")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Redo" })).toBeNull();
  });
});
