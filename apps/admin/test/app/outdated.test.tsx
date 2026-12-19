/**
 * "Outdated" marks on the app screens: a text of the app document or the maintenance
 * message whose source changed since it was translated, as the translation view's units say, in
 * the screens editor's inspector, on the navigation and the look, and on the operations; one
 * request per document and locale, none for the default app or in the source language.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AppNavigationScreen } from "../../src/app/navigation/navigation.tsx";
import { AppOperationsScreen } from "../../src/app/operations/operations.tsx";
import { ScreensScreen } from "../../src/app/screens/screens.tsx";
import { AppThemeScreen } from "../../src/app/theme/theme.tsx";
import { appDoc, fakeApp, FakeAppSource, renderAppScreen } from "./fakes.tsx";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const CONTROLS = {
  minSupportedBuild: {},
  recommendedBuild: {},
  maintenance: { enabled: true, message: { en: "Back at noon.", fr: "Bientôt." } },
  killSwitches: [],
  notificationsAtLaunch: "off",
  eventId: "e1",
  updatedAt: "2027-02-01T00:00:00.000Z",
};

/** Answers the translation view's units with `outdated` paths by entity type, and the controls. */
function serve(outdated: Record<string, string[]>) {
  const calls: URL[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname.endsWith("/app-controls")) return json(CONTROLS);
    if (!url.pathname.endsWith("/translations/units")) return json({});
    calls.push(url);
    const type = url.searchParams.get("entityType") ?? "";
    const items = (outdated[type] ?? []).map((field, i) => ({
      id: `u${i}`,
      entityType: type,
      entityId: type === "app_controls" ? "app1" : url.searchParams.get("entity"),
      field,
      locale: url.searchParams.get("locale"),
      state: "outdated",
    }));
    return json({ items, nextCursor: null });
  }) as typeof fetch;
  return calls;
}

const translated = () =>
  appDoc({
    name: { en: "Fest", fr: "Fête" },
    screens: [
      {
        id: "home",
        title: { en: "Home", fr: "Accueil" },
        blocks: [{ id: "h1", type: "hero@1", props: { heading: { en: "Hi", fr: "Salut" } } }],
      },
      { id: "schedule", title: { en: "Schedule", fr: "Programme" }, blocks: [] },
      { id: "news", title: { en: "News" }, blocks: [] },
      { id: "info", title: { en: "Info" }, blocks: [] },
    ],
    tabs: [
      { id: "t1", screenId: "home", icon: "home", label: { en: "Start", fr: "Début" } },
      { id: "t2", screenId: "schedule", icon: "calendar" },
    ],
  });

const french = async () => userEvent.click(await screen.findByRole("radio", { name: /^French/ }));

describe("outdated app texts", () => {
  it("marks a block's text and a screen's title in the screens editor", async () => {
    const calls = serve({ app: ["screens:home:blocks:h1:heading", "screens:home:title"] });
    const { store } = await fakeApp(new FakeAppSource(translated()));
    renderAppScreen(<ScreensScreen />, { store });
    await userEvent.click(await screen.findByRole("treeitem", { name: /Hero/ }));
    expect(document.querySelector("[data-outdated]")).toBeNull();
    expect(calls).toHaveLength(0);
    await french();
    const mark = await screen.findByRole("link", { name: /^Outdated\./ });
    expect(mark.getAttribute("data-outdated")).toBe("heading");
    expect(mark.getAttribute("href")).toMatch(/\/translations\?entity=app1&locale=fr$/);
    expect(calls[0]!.searchParams.get("entityType")).toBe("app");
    expect(calls[0]!.searchParams.get("entity")).toBe("app1");

    // The screen's settings: its title, from the same request.
    await userEvent.click(screen.getByRole("button", { name: /Screen settings/ }));
    const title = await waitFor(() => {
      const row = document.querySelector('[data-field="title"]') as HTMLElement | null;
      expect(row).not.toBeNull();
      return row!;
    });
    expect(within(title).getByRole("link", { name: /^Outdated\./ })).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it("marks a tab's label on the navigation, and the app's name on the look", async () => {
    serve({ app: ["tabs:t1:label", "name"] });
    const { store } = await fakeApp(new FakeAppSource(translated()));
    const { unmount } = renderAppScreen(<AppNavigationScreen />, { store });
    await userEvent.click(await screen.findByRole("radio", { name: /French/ }));
    await userEvent.click(
      within(await screen.findByTestId("app-entry-t1")).getByRole("button", { name: /^Edit / }),
    );
    const mark = await screen.findByRole("link", { name: /^Outdated\./ });
    expect(mark.getAttribute("data-outdated")).toBe("label");
    unmount();
    renderAppScreen(<AppThemeScreen />, { store });
    await userEvent.click(await screen.findByRole("radio", { name: /French/ }));
    const name = await screen.findByRole("link", { name: /^Outdated\./ });
    expect(name.getAttribute("data-outdated")).toBe("name");
  });

  it("marks the maintenance message on the operations", async () => {
    const calls = serve({ app_controls: ["maintenance:message"] });
    const { store } = await fakeApp(new FakeAppSource(translated()));
    renderAppScreen(<AppOperationsScreen />, { store });
    const card = await screen.findByTestId("app-maintenance");
    await userEvent.click(await within(card).findByRole("radio", { name: /French/ }));
    const mark = await within(card).findByRole("link", { name: /^Outdated\./ });
    expect(mark.getAttribute("data-outdated")).toBe("message");
    expect(mark.getAttribute("href")).toMatch(/\/translations\?entity=app1&locale=fr$/);
    const asked = calls.at(-1)!;
    expect(asked.searchParams.get("entityType")).toBe("app_controls");
    expect(asked.searchParams.get("entity")).toBeNull();
  });

  it("asks nothing for the default app, which has no translation units", async () => {
    const calls = serve({ app: ["screens:home:title"] });
    const { store } = await fakeApp(new FakeAppSource({ ...translated(), id: null }));
    renderAppScreen(<ScreensScreen />, { store });
    await french();
    await screen.findByRole("treeitem", { name: /Hero/ });
    expect(calls).toHaveLength(0);
    expect(document.querySelector("[data-outdated]")).toBeNull();
  });
});
