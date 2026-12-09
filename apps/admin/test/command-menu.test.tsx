/** The command menu: Mod+K, filtering, the keyboard, and going where the option leads. */
import { ConfirmDialog, Toaster, TooltipProvider } from "@openodeon/ui";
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
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { Member } from "../src/api/auth.ts";
import { OrgProvider } from "../src/auth/session.tsx";
import { EventProvider } from "../src/content/context.tsx";
import { I18nProvider } from "../src/i18n/i18n.tsx";
import { TranslatedUiStrings } from "../src/i18n/ui-strings.tsx";
import "../src/shell/areas.ts";
import { Shell } from "../src/shell/layout.tsx";
import { setSidebarCollapsed } from "../src/shell/sidebar.ts";
import { edition, event, eventCtx, meFor, mockFetch, org } from "./render.tsx";

const member: Member = {
  id: "m1",
  organizationId: org.id,
  userId: "u1",
  role: "owner",
  createdAt: "2027-01-01T00:00:00Z",
  user: { id: "u1", email: "a@b.test", name: "Ana" },
};

const ED = `/o/${org.slug}/e/${event.slug}/ed/${edition.id}`;
const other = { ...edition, id: "00000000-0000-4000-8000-000000000003", name: { en: "Été 2026" } };

function renderShell(path: string, page: ReactNode = <input aria-label="Notes" />) {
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
  render(
    <I18nProvider locale="en">
      <TranslatedUiStrings>
        <QueryClientProvider client={qc}>
          <Toaster>
            <TooltipProvider>
              <OrgProvider
                org={org}
                member={member}
                me={meFor("owner")}
                session={{
                  user: member.user,
                  session: { id: "s", activeOrganizationId: org.id, expiresAt: "" },
                }}
              >
                <EventProvider
                  value={{ ...eventCtx, editions: [edition as never, other as never] }}
                >
                  <RouterProvider router={router} />
                </EventProvider>
              </OrgProvider>
            </TooltipProvider>
          </Toaster>
        </QueryClientProvider>
      </TranslatedUiStrings>
    </I18nProvider>,
  );
  return router;
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = ((q: string) => ({
    matches: 1440 >= Number(/min-width:\s*(\d+)px/.exec(q)?.[1] ?? 0),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  setSidebarCollapsed(false, { remember: false });
  mockFetch({
    "/api/auth/organization/list-user-invitations": [],
    "/api/auth/organization/list": [org],
    "/v1/events": { items: [event], nextCursor: null },
  });
});

const options = () => within(screen.getByRole("listbox")).getAllByRole("option");
const active = () => {
  const box = screen.getByRole("combobox");
  return document.getElementById(box.getAttribute("aria-activedescendant")!);
};

describe("the command menu", () => {
  it("opens with Mod+K, lists the screens of every section and the editions", async () => {
    renderShell(ED);
    await screen.findByRole("navigation", { name: "Sections" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.keyboard("{Control>}k{/Control}");
    const dialog = await screen.findByRole("dialog", { name: "Go to" });
    const box = within(dialog).getByRole("combobox");
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
    const groups = within(dialog)
      .getAllByRole("group")
      .map((g) => document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent);
    expect(groups).toEqual([
      "Organization",
      "Event",
      "Content",
      "Tickets",
      "Site",
      "App",
      "Forms",
      "Editions",
      "Events",
    ]);
    const names = options().map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining([expect.stringContaining("Members")]));
    // The first option is active.
    expect(active()).toBe(options()[0]);
    expect(options()[0]!.getAttribute("aria-selected")).toBe("true");
    // Mod+K again closes it.
    await userEvent.keyboard("{Meta>}k{/Meta}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens from the search button and gives focus back to it on Escape", async () => {
    renderShell(ED);
    const trigger = await screen.findByRole("button", { name: "Go to…" });
    await userEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Go to" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("filters on the label and the section, ignoring case and accents", async () => {
    renderShell(ED);
    await screen.findByRole("navigation", { name: "Sections" });
    await userEvent.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox");
    await userEvent.type(box, "MEMB");
    expect(options().map((o) => o.textContent)).toEqual(["Members"]);
    await userEvent.clear(box);
    // An edition named "Été 2026", typed without its accent.
    await userEvent.type(box, "ete");
    expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining("Été 2026")]);
    await userEvent.clear(box);
    // The section's name: every screen of the site.
    await userEvent.type(box, "site pages");
    expect(options().map((o) => o.textContent)).toEqual(["Pages"]);
    await userEvent.clear(box);
    await userEvent.type(box, "zzz");
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByText("Nothing matches “zzz”.")).toBeTruthy();
    expect(box.getAttribute("aria-activedescendant")).toBeNull();
  });

  it("moves with the arrows, wraps, and opens the active option on Enter", async () => {
    const router = renderShell(ED);
    await screen.findByRole("navigation", { name: "Sections" });
    await userEvent.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox");
    await userEvent.type(box, "event settings");
    const shown = options().map((o) => o.textContent);
    expect(shown).toEqual(["Edition settings", "Event settings"]);
    await userEvent.keyboard("{ArrowDown}");
    expect(active()?.textContent).toBe("Event settings");
    await userEvent.keyboard("{ArrowDown}");
    expect(active()?.textContent).toBe("Edition settings");
    await userEvent.keyboard("{ArrowUp}");
    expect(active()?.textContent).toBe("Event settings");
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/o/${org.slug}/e/${event.slug}/settings`),
    );
  });

  it("opens the same screen of another edition", async () => {
    const router = renderShell(`${ED}/settings`);
    await screen.findByRole("navigation", { name: "Sections" });
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(await screen.findByRole("combobox"), "2026");
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/o/${org.slug}/e/${event.slug}/ed/${other.id}/settings`,
      ),
    );
  });

  it("leaves k alone in a text field, and does nothing while another dialog is open", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <input aria-label="Notes" />
          <button type="button" onClick={() => setOpen(true)}>
            Ask
          </button>
          <ConfirmDialog
            open={open}
            onOpenChange={setOpen}
            title="Sure?"
            confirmLabel="Yes"
            cancelLabel="No"
            onConfirm={() => {}}
          />
        </>
      );
    }
    renderShell(ED, <Page />);
    const notes = await screen.findByRole("textbox", { name: "Notes" });
    await userEvent.type(notes, "kayak");
    expect((notes as HTMLInputElement).value).toBe("kayak");
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("alertdialog");
    await act(async () => {
      await userEvent.keyboard("{Control>}k{/Control}");
    });
    expect(screen.queryByRole("dialog", { name: "Go to" })).toBeNull();
  });
});
