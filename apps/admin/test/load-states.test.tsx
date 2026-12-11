/** Loading and error states: the shaped skeletons and the route error's three cases. */
import { OdeonApiError } from "@openodeon/sdk";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../src/i18n/i18n.tsx";
import { TranslatedUiStrings } from "../src/i18n/ui-strings.tsx";
import { loadingShapeOf } from "../src/routes/router.tsx";
import "../src/shell/areas.ts";
import { ErrorState, errorKind, LoadError, Loading } from "../src/shell/page.tsx";
import { renderInApp } from "./render.tsx";

const apiError = (status: number, code: string) =>
  new OdeonApiError({
    status,
    body: { error: { code, message: code } } as never,
    method: "GET",
    url: "/v1/x",
  });

/** Renders `ui` as the page at `at`, under a route with the admin's parameters. */
function renderAt(at: string, path: string, ui: React.ReactNode) {
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path, component: () => <>{ui}</> });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  return render(
    <I18nProvider locale="en">
      <TranslatedUiStrings>
        <RouterProvider router={router} />
      </TranslatedUiStrings>
    </I18nProvider>,
  );
}

describe("Loading", () => {
  it.each(["list", "table", "rows", "form", "cards", "tiles", "text", "spinner"] as const)(
    "announces itself once as a busy status (%s)",
    (shape) => {
      renderInApp(<Loading shape={shape} />);
      const status = screen.getByRole("status");
      expect(status.getAttribute("aria-busy")).toBe("true");
      expect(status.textContent).toMatch(/^Loading/);
      // The skeleton is hidden from screen readers.
      expect(status.querySelector('[aria-hidden="true"]')).not.toBeNull();
    },
  );

  it("holds its place invisibly before it shows", () => {
    vi.useFakeTimers();
    try {
      const { container } = renderInApp(<Loading shape="list" />);
      expect(container.querySelector(".invisible")).not.toBeNull();
      act(() => vi.advanceTimersByTime(250));
      expect(container.querySelector(".invisible")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws a skeleton of the screen's own in place of a shape", () => {
    renderInApp(
      <Loading>
        <div data-testid="own" />
      </Loading>,
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(/^Loading/);
    expect(screen.getByTestId("own").closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("draws as many rows as it is told", () => {
    const { container } = renderInApp(<Loading shape="rows" count={2} />);
    expect(container.querySelectorAll(".rounded-lg.border")).toHaveLength(2);
  });

  it("shows at once when it continues a load whose placeholder was showing", () => {
    vi.useFakeTimers();
    try {
      const first = renderInApp(<Loading />);
      act(() => vi.advanceTimersByTime(250));
      expect(first.container.querySelector(".invisible")).toBeNull();
      // The next step of the load replaces it: no blank moment in between.
      first.unmount();
      const next = renderInApp(<Loading />);
      expect(next.container.querySelector(".invisible")).toBeNull();
      next.unmount();
      // A load long after starts invisible again.
      act(() => vi.advanceTimersByTime(1000));
      const later = renderInApp(<Loading />);
      expect(later.container.querySelector(".invisible")).not.toBeNull();
      later.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("picks the shape from the route", () => {
    expect(loadingShapeOf("/o/$org/")).toBe("cards");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/")).toBe("cards");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/c/$resource")).toBe("list");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/c/$resource/$id")).toBe("form");
    expect(loadingShapeOf("/o/$org/members")).toBe("table");
    expect(loadingShapeOf("/o/$org/audit")).toBe("list");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/lineup")).toBe("rows");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/site/versions")).toBe("rows");
    expect(loadingShapeOf("/o/$org/e/$event/settings")).toBe("form");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/app/settings/push")).toBe("cards");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/tickets/settings")).toBe("form");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/site/pages/$page")).toBe("spinner");
    expect(loadingShapeOf("/o/$org/e/$event/ed/$edition/maps/$map")).toBe("spinner");
    expect(loadingShapeOf("/sign-in")).toBe("spinner");
  });
});

describe("errorKind", () => {
  it("sorts by the API's code", () => {
    expect(errorKind(apiError(404, "not_found"))).toBe("not_found");
    expect(errorKind(apiError(404, "edition_not_found"))).toBe("not_found");
    expect(errorKind(notFound())).toBe("not_found");
    expect(errorKind(apiError(403, "forbidden"))).toBe("forbidden");
    expect(errorKind(apiError(403, "not_a_member"))).toBe("forbidden");
    expect(errorKind(apiError(500, "internal"))).toBe("other");
    expect(errorKind(new TypeError("Failed to fetch"))).toBe("other");
  });
});

describe("ErrorState", () => {
  const item = "/o/test/e/fest/ed/ed1/c/sessions/s1";
  const itemRoute = "/o/$org/e/$event/ed/$edition/c/$resource/$id";

  it("sends a missing item back to its list", async () => {
    renderAt(item, itemRoute, <ErrorState error={apiError(404, "not_found")} />);
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeTruthy();
    expect(screen.getByText("The address is wrong, or the item was deleted.")).toBeTruthy();
    const back = screen.getByRole("link", { name: /^Back to / });
    expect(back.getAttribute("href")).toMatch(/\/o\/test\/e\/fest\/ed\/ed1\/c\/sessions$/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("tells someone without the right to ask an owner or admin", async () => {
    renderAt(item, itemRoute, <ErrorState error={apiError(403, "forbidden")} retry={() => {}} />);
    expect(await screen.findByRole("heading", { name: "No access" })).toBeTruthy();
    expect(screen.getByText(/Ask an owner or admin of the organization/)).toBeTruthy();
    expect(screen.getByRole("link")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows the message, the code and Try again for anything else", async () => {
    const retry = vi.fn();
    renderAt(item, itemRoute, <ErrorState error={apiError(500, "internal")} retry={retry} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This page could not be loaded.");
    expect(alert.textContent).toContain("Something went wrong on the server.");
    expect(screen.getByText("internal").tagName).toBe("CODE");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("tells the members of a suspended organization, with the way to their organizations", async () => {
    renderAt(
      item,
      itemRoute,
      <ErrorState error={apiError(503, "organization_suspended")} retry={() => {}} />,
    );
    expect(
      await screen.findByRole("heading", { name: "This organization is suspended" }),
    ).toBeTruthy();
    expect(screen.getByText(/Contact the people who run this service/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Your organizations" }).getAttribute("href")).toBe(
      "/orgs",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("has the start page as the way out when no list is known", async () => {
    renderAt("/", "/", <ErrorState error={apiError(404, "not_found")} />);
    const home = await screen.findByRole("link", { name: "Go to the start page" });
    expect(home.getAttribute("href")).toBe("/");
  });
});

describe("LoadError", () => {
  it("uses the error state's titles in place", () => {
    renderInApp(<LoadError error={apiError(403, "forbidden")} />);
    expect(screen.getByRole("alert").textContent).toContain("No access");
    expect(screen.getByRole("alert").textContent).toContain("Your role does not allow this.");
  });
});
