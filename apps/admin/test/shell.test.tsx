/** The shell's navigation: the rail, the section's column, the drawer, the path and the tab title. */
import { Toaster, TooltipProvider } from "@openodeon/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Member } from "../src/api/auth.ts";
import { OrgProvider } from "../src/auth/session.tsx";
import { EventProvider } from "../src/content/context.tsx";
import { I18nProvider } from "../src/i18n/i18n.tsx";
import { TranslatedUiStrings } from "../src/i18n/ui-strings.tsx";
import "../src/shell/areas.ts";
import { Shell } from "../src/shell/layout.tsx";
import { PageHeader, useDocumentTitle } from "../src/shell/page.tsx";
import { setSidebarCollapsed } from "../src/shell/sidebar.ts";
import { edition, event, eventCtx, meFor, mockFetch, org } from "./render.tsx";

const member: Member = {
  id: "m1",
  organizationId: org.id,
  userId: "u1",
  role: "owner",
  createdAt: "2027-01-01T00:00:00Z",
  user: { id: "u1", email: "a@b.test", name: "a" },
};

/** The window's width, as the media queries the shell asks see it. */
function setWidth(width: number) {
  window.matchMedia = ((q: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(q)?.[1] ?? 0);
    return {
      matches: width >= min,
      media: q,
      addEventListener() {},
      removeEventListener() {},
    };
  }) as unknown as typeof window.matchMedia;
}

/**
 * The shell around a page, at an address, with or without an event in it. `products`: the event's,
 * when not both; `contactUrl`: the install's address for getting one; `role`: the caller's.
 */
function renderShell(
  path: string,
  page: ReactNode = null,
  {
    inEvent = false,
    products,
    contactUrl = null,
    role = "owner",
  }: {
    inEvent?: boolean;
    products?: { site: boolean; app: boolean; tickets?: boolean };
    contactUrl?: string | null;
    role?: string;
  } = {},
) {
  const ctx = products
    ? { ...eventCtx, event: { ...eventCtx.event, products: { tickets: true, ...products } } }
    : eventCtx;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute();
  const any = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: () => <Shell>{page}</Shell>,
  });
  const router = createRouter({
    routeTree: root.addChildren([any]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const app = <RouterProvider router={router} />;
  render(
    <I18nProvider locale="en">
      <TranslatedUiStrings>
        <QueryClientProvider client={qc}>
          <Toaster>
            <TooltipProvider>
              <OrgProvider
                org={org}
                member={{ ...member, role }}
                me={meFor(role, { contactUrl })}
                session={{
                  user: member.user,
                  session: { id: "s", activeOrganizationId: org.id, expiresAt: "" },
                }}
              >
                {inEvent ? <EventProvider value={ctx}>{app}</EventProvider> : app}
              </OrgProvider>
            </TooltipProvider>
          </Toaster>
        </QueryClientProvider>
      </TranslatedUiStrings>
    </I18nProvider>,
  );
  return router;
}

const ED = `/o/${org.slug}/e/${event.slug}/ed/${edition.id}`;
/** The API as the shell asks it: one organization, no invitation, and the events of a test. */
const serve = (events: unknown[] = []) =>
  mockFetch({
    "/api/auth/organization/list-user-invitations": [],
    "/api/auth/organization/list": [org],
    "/v1/events": { items: events, nextCursor: null },
  });
const realMatchMedia = window.matchMedia;

beforeEach(() => {
  localStorage.clear();
  setWidth(1440);
  setSidebarCollapsed(false, { remember: false });
  serve();
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
});

describe("the sidebar's entries", () => {
  it("marks the screen opened by its address, and not the list its address starts with", async () => {
    renderShell(`/o/${org.slug}/build-agents`);
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Build machines" })).toHaveProperty(
      "ariaCurrent",
      "page",
    );
    expect(
      within(nav).getByRole("link", { name: "Events" }).getAttribute("aria-current"),
    ).toBeNull();
    expect(document.title).toBe("Build machines · openodeon");
  });
});

describe("a section that cannot be opened yet", () => {
  it("is a button that says what is missing and opens the list of events", async () => {
    serve([event, { ...event, id: "e2", slug: "other" }]);
    const router = renderShell(`/o/${org.slug}/members`);
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    const content = await within(rail).findByRole("button", { name: "Content" });
    expect(within(rail).queryByRole("link", { name: "Content" })).toBeNull();
    const hint = document.getElementById(content.getAttribute("aria-describedby")!);
    expect(hint?.textContent).toBe("Choose an event first");
    await userEvent.click(content);
    // The toast, not the shell's offline notice (an empty live region while online).
    await waitFor(() =>
      expect(
        screen.getAllByRole("status").some((s) => s.textContent?.includes("Choose an event first")),
      ).toBe(true),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe(`/o/${org.slug}`));
  });

  it("asks for an edition when the event has none", async () => {
    serve([event]);
    renderShell(`/o/${org.slug}`);
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    const site = await within(rail).findByRole("button", { name: "Site" });
    await waitFor(() =>
      expect(document.getElementById(site.getAttribute("aria-describedby")!)?.textContent).toBe(
        "Create an edition first",
      ),
    );
    // The event itself can be opened: its page is where the edition is made.
    expect(within(rail).getByRole("link", { name: "Event" })).toBeTruthy();
  });
});

describe("the section's column", () => {
  it("collapses and expands from a named button, and the choice is kept", async () => {
    renderShell(ED, null, { inEvent: true });
    const hide = await screen.findByRole("button", { name: "Hide the navigation" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(hide);
    const show = screen.getByRole("button", { name: "Show the navigation" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    expect(localStorage.getItem("odeon.admin.sidebar")).toBe("collapsed");
    // The event and edition stay within reach, in the rail.
    const rail = screen.getByRole("navigation", { name: "Sections" });
    expect(
      within(rail).getByRole("button", { name: "Switch event or edition, 2027, fest" }),
    ).toBeTruthy();
    await userEvent.click(show);
    expect(localStorage.getItem("odeon.admin.sidebar")).toBe("expanded");
  });

  it("starts collapsed under 1280px and expanded from it, until a choice is made", async () => {
    // A module of its own is a new visit: what is kept is read when the admin loads.
    const visit = async () => {
      vi.resetModules();
      return import("../src/shell/sidebar.ts");
    };
    setWidth(1100);
    const first = await visit();
    expect(first.isSidebarCollapsed()).toBe(true);
    setWidth(1440);
    expect(first.isSidebarCollapsed()).toBe(false);
    // A screen that makes room for itself does not replace the person's choice.
    first.setSidebarCollapsed(true, { remember: false });
    expect(first.isSidebarCollapsed()).toBe(true);
    expect(localStorage.getItem("odeon.admin.sidebar")).toBeNull();
    first.setSidebarCollapsed(false);
    setWidth(1100);
    expect((await visit()).isSidebarCollapsed()).toBe(false);
  });
});

describe("the drawer below desktop width", () => {
  it("is a modal dialog: focus moves in, the page is inert, Escape gives focus back", async () => {
    setWidth(800);
    renderShell(`/o/${org.slug}/members`);
    const toggle = await screen.findByRole("button", { name: "Open the menu" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(toggle);
    const drawer = screen.getByRole("dialog", { name: "Menu" });
    expect(drawer.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(drawer);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("Close the menu");
    expect(document.getElementById("main")!.closest("[inert]")).not.toBeNull();
    expect(drawer.closest("[inert]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.getElementById("main")!.closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("closes when a destination is chosen, the current page included", async () => {
    setWidth(800);
    renderShell(`/o/${org.slug}/members`);
    await userEvent.click(await screen.findByRole("button", { name: "Open the menu" }));
    const drawer = screen.getByRole("dialog", { name: "Menu" });
    await userEvent.click(within(drawer).getByRole("link", { name: "Members" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the path in the top bar", () => {
  function Page() {
    useDocumentTitle("");
    return (
      <PageHeader
        back={[
          { to: `${ED}/collections`, label: "Custom collections" },
          { to: `${ED}/collections/c1/items`, label: "Exhibitors" },
        ]}
        title="New item"
      />
    );
  }

  it("is a named landmark whose steps are links and whose end is the current page", async () => {
    renderShell(`${ED}/collections/c1/items/new`, <Page />, { inEvent: true });
    const path = await screen.findByRole("navigation", { name: "Breadcrumb" });
    await within(path).findByRole("heading", { level: 1, name: "New item" });
    // Without the entry's name, which the bar shows (by its style sheet) only for a screen that
    // puts no title there.
    const steps = within(path).getAllByRole("listitem").slice(0, 4);
    expect(steps.map((s) => s.textContent)).toEqual([
      "Content",
      "Custom collections",
      "Exhibitors",
      "New item",
    ]);
    // The section leads to its first screen; no step before the last is the current page.
    expect(within(path).getByRole("link", { name: "Content" }).getAttribute("href")).toBe(
      `${ED}/c/sessions`,
    );
    for (const link of within(path).getAllByRole("link")) {
      expect(link.getAttribute("aria-current")).toBeNull();
    }
    expect(
      within(path).getByRole("heading", { name: "New item" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("gives the tab the entry's name while the screen has none of its own", async () => {
    renderShell(`${ED}/collections/c1/items/new`, <Page />, { inEvent: true });
    await screen.findByRole("navigation", { name: "Breadcrumb" });
    await act(async () => {});
    expect(document.title).toBe("Custom collections · openodeon");
  });
});

describe("the screen's actions in the top bar", () => {
  function Page() {
    useDocumentTitle("");
    return (
      <PageHeader
        title="Maps"
        description="Drawn over the venue."
        actions={
          <>
            <button type="button">Copy from another edition</button>
            <button type="button">Import</button>
          </>
        }
        primaryAction={<button type="button">New map</button>}
      />
    );
  }

  it("puts them at the end of the top bar, the primary last, and the description in the page", async () => {
    renderShell(`${ED}/maps`, <Page />, { inEvent: true });
    const bar = await screen.findByRole("banner");
    const names = within(bar)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names.slice(-3)).toEqual(["Copy from another edition", "Import", "New map"]);
    const main = screen.getByRole("main");
    expect(within(main).queryByRole("button")).toBeNull();
    expect(within(main).getByText("Drawn over the venue.")).toBeTruthy();
  });

  it("folds two or more of the others behind More actions, which Escape closes", async () => {
    const user = userEvent.setup();
    renderShell(`${ED}/maps`, <Page />, { inEvent: true });
    const more = await screen.findByRole("button", { name: "More actions" });
    const end = more.closest("[data-top-bar-end]")!;
    // The list is the element the button controls; the style sheet shows it while it is open.
    const list = document.getElementById(more.getAttribute("aria-controls")!)!;
    expect(list.contains(screen.getByRole("button", { name: "Import" }))).toBe(true);
    expect(list.contains(screen.getByRole("button", { name: "New map" }))).toBe(false);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await user.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(end.hasAttribute("data-open")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Import" }));
    // Still open: an action may open a dialog of its own.
    expect(end.hasAttribute("data-open")).toBe(true);
    await user.keyboard("{Escape}");
    expect(end.hasAttribute("data-open")).toBe(false);
    expect(document.activeElement).toBe(more);
    await user.click(more);
    await user.click(screen.getByRole("main"));
    expect(end.hasAttribute("data-open")).toBe(false);
  });
});

describe("the published state on the rail", () => {
  it("describes the site and the app links, which keep their names", async () => {
    mockFetch({
      "/api/auth/organization/list-user-invitations": [],
      "/api/auth/organization/list": [org],
      "/v1/events": { items: [event], nextCursor: null },
      "/v1/site/diff": { from: 3, to: null, unchanged: true },
      "/v1/app/diff": { from: null, to: null, unchanged: false },
    });
    renderShell(ED, null, { inEvent: true });
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    const site = within(rail).getByRole("link", { name: "Site" });
    const app = within(rail).getByRole("link", { name: "App" });
    await waitFor(() => expect(site.getAttribute("aria-describedby")).toBeTruthy());
    await waitFor(() => expect(app.getAttribute("aria-describedby")).toBeTruthy());
    const described = (el: HTMLElement) =>
      document.getElementById(el.getAttribute("aria-describedby")!)?.textContent;
    expect(described(site)).toBe("Published");
    expect(described(app)).toBe("Not published yet");
    expect(site.querySelector("[data-published]")?.getAttribute("data-published")).toBe("live");
    // The other sections say nothing of it.
    expect(
      within(rail).getByRole("link", { name: "Content" }).getAttribute("aria-describedby"),
    ).toBeNull();
  });
});

describe("a product the event does not have", () => {
  const siteOff = { site: false, app: true };
  /** The API with the event as the rail reads it, and every call it made. */
  const serveOff = (products: { site: boolean; app: boolean }) =>
    mockFetch({
      "/api/auth/organization/list-user-invitations": [],
      "/api/auth/organization/list": [org],
      "/v1/events": { items: [{ ...event, products }], nextCursor: null },
      "/v1/site/diff": { from: 3, to: null, unchanged: true },
      "/v1/app/diff": { from: 3, to: null, unchanged: true },
    });

  it("keeps its section, locked, and shows the plan's page on every screen of it", async () => {
    serveOff(siteOff);
    renderShell(`${ED}/site/theme`, <p>The theme screen</p>, {
      inEvent: true,
      products: siteOff,
      contactUrl: "https://example.test/plans?ref=admin",
    });
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "This event does not include the website",
    });
    expect(heading).toBeTruthy();
    expect(screen.queryByText("The theme screen")).toBeNull();
    const get = screen.getByRole("link", { name: "Add the website" });
    const href = new URL(get.getAttribute("href")!);
    expect(href.origin + href.pathname).toBe("https://example.test/plans");
    expect(Object.fromEntries(href.searchParams)).toEqual({
      ref: "admin",
      org: org.slug,
      event: event.id,
      product: "site",
    });
    // The section stays in the rail, a link marked as locked; its entries stay in its column.
    const rail = screen.getByRole("navigation", { name: "Sections" });
    const site = within(rail).getByRole("link", { name: "Site" });
    expect(document.getElementById(site.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Not included in this event's plan",
    );
    expect(site.querySelector("[data-published]")).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Theme" })).toHaveProperty("ariaCurrent", "page");
    // The app, which the event has, keeps its published state.
    const app = within(rail).getByRole("link", { name: "App" });
    await waitFor(() => expect(app.getAttribute("aria-describedby")).toBeTruthy());
  });

  it("covers the section's screens outside its own address, the site's texts", async () => {
    serveOff(siteOff);
    renderShell(`${ED}/strings/site`, <p>The strings screen</p>, {
      inEvent: true,
      products: siteOff,
    });
    await screen.findByRole("heading", { name: "This event does not include the website" });
    expect(screen.queryByText("The strings screen")).toBeNull();
    // No contact address on the install: the words alone.
    expect(screen.queryByTestId("product-contact")).toBeNull();
  });

  it("locks the app's screens for an event without the app, and nothing else", async () => {
    const appOff = { site: true, app: false };
    serveOff(appOff);
    renderShell(`${ED}/app/builds`, <p>The builds screen</p>, {
      inEvent: true,
      products: appOff,
      contactUrl: "https://example.test/plans",
    });
    await screen.findByRole("heading", { name: "This event does not include the app" });
    expect(screen.queryByText("The builds screen")).toBeNull();
    const get = screen.getByRole("link", { name: "Add the app" });
    expect(new URL(get.getAttribute("href")!).searchParams.get("product")).toBe("app");
    // The operations stay within reach, for a caller who can publish the app.
    expect(
      screen.getByText(
        "The emergency controls of an app already published are still available in Operations.",
      ),
    ).toBeTruthy();
    const lever = screen.getByRole("link", { name: "Open Operations" });
    expect(lever.getAttribute("href")).toMatch(new RegExp(`${ED}/app/operations$`));
  });

  it("opens the app's operations for an event without the app", async () => {
    const appOff = { site: true, app: false };
    serveOff(appOff);
    renderShell(`${ED}/app/operations`, <p>The operations screen</p>, {
      inEvent: true,
      products: appOff,
    });
    expect(await screen.findByText("The operations screen")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /does not include/ })).toBeNull();
    // The section is still marked as locked.
    const rail = screen.getByRole("navigation", { name: "Sections" });
    expect(within(rail).getByRole("link", { name: "App" }).dataset.locked).toBe("true");
  });

  it("keeps the app's operations locked, without the link, for a caller who cannot publish the app", async () => {
    const appOff = { site: true, app: false };
    serveOff(appOff);
    // An editor writes the site and the content, and may not publish the app.
    renderShell(`${ED}/app/operations`, <p>The operations screen</p>, {
      inEvent: true,
      products: appOff,
      role: "editor",
    });
    await screen.findByRole("heading", { name: "This event does not include the app" });
    expect(screen.queryByText("The operations screen")).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Operations" })).toBeNull();
    expect(screen.queryByText(/emergency controls/)).toBeNull();
  });

  it("takes a live website offline from the website's page, after the confirmation", async () => {
    // The site is live until the unpublish call.
    const unpublished = () => calls.some((c) => c.url.includes("/v1/site/unpublish"));
    const calls = mockFetch({
      "/api/auth/organization/list-user-invitations": [],
      "/api/auth/organization/list": [org],
      "/v1/events": { items: [{ ...event, products: siteOff }], nextCursor: null },
      get "/v1/site/diff"() {
        return { from: unpublished() ? null : 3, to: null, unchanged: !unpublished() };
      },
      "/v1/site/unpublish": { status: "unpublished", liveVersion: null },
    });
    renderShell(`${ED}/site/versions`, <p>The versions screen</p>, {
      inEvent: true,
      products: siteOff,
    });
    await screen.findByRole("heading", { name: "This event does not include the website" });
    expect(screen.queryByText("The versions screen")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Take the website offline" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Take the website offline?")).toBeTruthy();
    expect(calls.some((c) => c.url.includes("/v1/site/unpublish"))).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Take offline" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.includes("/v1/site/unpublish") && c.init?.method === "POST"),
      ).toBe(true),
    );
    expect(await screen.findByText("The website is offline.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Take the website offline" })).toBeNull(),
    );
  });

  it("offers no way offline while nothing is live", async () => {
    const calls = mockFetch({
      "/api/auth/organization/list-user-invitations": [],
      "/api/auth/organization/list": [org],
      "/v1/events": { items: [{ ...event, products: siteOff }], nextCursor: null },
      "/v1/site/diff": { from: null, to: null, unchanged: false },
    });
    renderShell(`${ED}/site/theme`, null, { inEvent: true, products: siteOff });
    await screen.findByRole("heading", { name: "This event does not include the website" });
    await waitFor(() => expect(calls.some((c) => c.url.includes("/v1/site/diff"))).toBe(true));
    expect(screen.queryByRole("button", { name: "Take the website offline" })).toBeNull();
  });

  it("offers no way offline to a caller who cannot publish the site, and asks nothing", async () => {
    const calls = serveOff(siteOff);
    renderShell(`${ED}/site/theme`, null, { inEvent: true, products: siteOff, role: "viewer" });
    await screen.findByRole("heading", { name: "This event does not include the website" });
    expect(screen.queryByRole("button", { name: "Take the website offline" })).toBeNull();
    expect(calls.some((c) => c.url.includes("/v1/site/diff"))).toBe(false);
  });

  it("says nothing of an event without a site document, which answers 404", async () => {
    const calls = serveOff(siteOff);
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname === "/v1/site/diff") {
        calls.push({ url: String(input), init });
        return new Response(JSON.stringify({ code: "not_found", message: "Not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      return inner(input, init);
    }) as typeof fetch;
    renderShell(`${ED}/site/theme`, null, { inEvent: true, products: siteOff });
    await screen.findByRole("heading", { name: "This event does not include the website" });
    await waitFor(() => expect(calls.some((c) => c.url.includes("/v1/site/diff"))).toBe(true));
    expect(screen.queryByRole("button", { name: "Take the website offline" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the screen of a product the event has", async () => {
    serveOff({ site: true, app: true });
    renderShell(`${ED}/site/theme`, <p>The theme screen</p>, { inEvent: true });
    expect(await screen.findByText("The theme screen")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /does not include/ })).toBeNull();
    const rail = screen.getByRole("navigation", { name: "Sections" });
    expect(within(rail).getByRole("link", { name: "Site" }).dataset.locked).toBeUndefined();
  });
});

describe("the tickets section", () => {
  const sells = { site: true, app: true, tickets: true };
  const sellsNot = { site: true, app: true, tickets: false };
  const serveTickets = (products: typeof sells) =>
    mockFetch({
      "/api/auth/organization/list-user-invitations": [],
      "/api/auth/organization/list": [org],
      "/v1/events": { items: [{ ...event, products }], nextCursor: null },
      "/v1/site/diff": { from: 3, to: null, unchanged: true },
      "/v1/app/diff": { from: 3, to: null, unchanged: true },
    });

  it("is in the rail for the sales role while the event sells tickets", async () => {
    serveTickets(sells);
    renderShell(`${ED}/tickets/types`, <p>The types</p>, {
      inEvent: true,
      products: sells,
      role: "sales",
    });
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    expect(within(rail).getByRole("link", { name: "Tickets" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Ticket types" })).toHaveProperty(
      "ariaCurrent",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Price lists" })).toBeTruthy();
    expect(screen.getByText("The types")).toBeTruthy();
  });

  it("is not in the rail for an editor, who writes no tickets", async () => {
    serveTickets(sells);
    renderShell(`${ED}/c/sessions`, null, { inEvent: true, products: sells, role: "editor" });
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    expect(within(rail).queryByRole("link", { name: "Tickets" })).toBeNull();
  });

  it("leaves the rail of an event without tickets, whose addresses say why", async () => {
    serveTickets(sellsNot);
    renderShell(`${ED}/tickets/types`, <p>The types</p>, {
      inEvent: true,
      products: sellsNot,
      role: "sales",
    });
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "This event does not sell tickets here",
      }),
    ).toBeTruthy();
    expect(screen.queryByText("The types")).toBeNull();
    const rail = screen.getByRole("navigation", { name: "Sections" });
    expect(within(rail).queryByRole("link", { name: "Tickets" })).toBeNull();
  });
});

describe("a product that is off", () => {
  beforeEach(() => setWidth(1440));
  afterEach(() => setSidebarCollapsed(false, { remember: false }));

  /** The API of an event whose app was never turned on, until a write of its document. */
  const serveAppOff = () => {
    const turnedOn = () => calls.some((c) => c.init?.method === "PATCH");
    const calls = mockFetch({
      "/api/auth/organization/list-user-invitations": [],
      "/api/auth/organization/list": [org],
      "/v1/events": { items: [event], nextCursor: null },
      "/v1/app/diff": { from: null, to: null, unchanged: false },
      get "/v1/app"() {
        return { id: turnedOn() ? "app1" : null, screens: [], tabs: [], more: [] };
      },
    });
    return calls;
  };

  it("shows the screen that turns the app on in place of its screens, and marks the section", async () => {
    serveAppOff();
    renderShell(`${ED}/app/screens`, <p>The screens</p>, { inEvent: true });
    expect(await screen.findByRole("heading", { name: "The app is off" })).toBeTruthy();
    expect(screen.queryByText("The screens")).toBeNull();
    expect(screen.getByRole("radio", { name: /Full app/ })).toHaveProperty("checked", true);
    const rail = screen.getByRole("navigation", { name: "Sections" });
    expect(within(rail).getByRole("link", { name: "App" }).dataset.off).toBe("true");
    // Its entries come with it: the section's column says how to get them.
    const column = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(column).queryByRole("link", { name: "Screens" })).toBeNull();
    expect(within(column).getByText(/The app is off/)).toBeTruthy();
  });

  it("turns the app on with the starting point chosen, then shows its screens", async () => {
    const calls = serveAppOff();
    renderShell(`${ED}/app/screens`, <p>The screens</p>, { inEvent: true });
    await userEvent.click(await screen.findByRole("button", { name: "Turn on the app" }));
    expect(await screen.findByText("The screens")).toBeTruthy();
    const write = calls.find((c) => c.init?.method === "PATCH");
    expect(new URL(write!.url).pathname).toBe("/v1/app");
    const rail = screen.getByRole("navigation", { name: "Sections" });
    expect(within(rail).getByRole("link", { name: "App" }).dataset.off).toBeUndefined();
    const column = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(column).getByRole("link", { name: "Screens" })).toBeTruthy();
  });

  it("tells someone who cannot edit the app that an editor can turn it on", async () => {
    serveAppOff();
    renderShell(`${ED}/app/screens`, <p>The screens</p>, { inEvent: true, role: "viewer" });
    expect(await screen.findByRole("heading", { name: "The app is off" })).toBeTruthy();
    expect(screen.getByText("An editor of the event can turn it on.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn on the app" })).toBeNull();
  });
});

describe("the offline notice", () => {
  afterEach(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  });

  it("shows while the browser is offline and goes when it is back", async () => {
    renderShell(`/o/${org.slug}/members`);
    await screen.findByRole("navigation", { name: "Main navigation" });
    const notice = () =>
      screen.getAllByRole("status").find((s) => s.textContent?.includes("Changes cannot be saved"));
    expect(notice()).toBeUndefined();
    await act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
      window.dispatchEvent(new Event("offline"));
    });
    expect(notice()?.textContent).toBe(
      "You are offline. Changes cannot be saved until the connection is back.",
    );
    await act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
      window.dispatchEvent(new Event("online"));
    });
    expect(notice()).toBeUndefined();
  });
});

describe("the account menu", () => {
  it("links to the source code of the release the install runs", async () => {
    renderShell(`/o/${org.slug}/members`);
    await userEvent.click(await screen.findByRole("button", { name: "Account" }));
    const link = await screen.findByRole("menuitem", { name: /Source code/ });
    expect(link.getAttribute("href")).toBe("https://github.com/openodeon/openodeon/tree/v0.1.0");
    expect(link.textContent).toContain("openodeon 0.1.0, free software under the GNU AGPL");
  });
});
