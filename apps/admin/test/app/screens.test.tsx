/**
 * The app screens: the screens editor adds a screen and, from its settings, deletes one or refuses
 * while it is still in use, with a way to the navigation; the navigation screen puts a screen in
 * the tab bar; the operations ask before applying and say it reaches phones without a publish; a
 * role without `app:write` reads, one without `app:publish` gets no operations.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppNavigationScreen } from "../../src/app/navigation/navigation.tsx";
import { AppOperationsScreen } from "../../src/app/operations/operations.tsx";
import { ScreensScreen } from "../../src/app/screens/screens.tsx";
import { mockFetch, venueCtx } from "../render.tsx";
import { appDoc, FakeAppSource, fakeApp, renderAppScreen } from "./fakes.tsx";

/** The button of the screen picker. */
const picker = async () =>
  within(await screen.findByRole("region", { name: "Screens of the app" })).getAllByRole(
    "button",
  )[0]!;

describe("the screens editor", () => {
  it("adds a screen after the current one and opens it", async () => {
    const { source, store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store });
    await userEvent.click(await screen.findByRole("button", { name: "Add a screen" }));
    const dialog = await screen.findByRole("dialog", { name: "New screen" });
    await userEvent.type(within(dialog).getByRole("textbox"), "Tickets");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add the screen" }));
    await waitFor(() => expect(source.doc.screens.map((s) => s.title.en)).toContain("Tickets"));
    expect(source.doc.screens.map((s) => s.title.en)).toEqual([
      "Home",
      "Tickets",
      "Schedule",
      "News",
      "Info",
    ]);
  });

  it("says where a screen in the tab bar is used instead of deleting it", async () => {
    const { source, store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store });
    await userEvent.click(await picker());
    await userEvent.click(await screen.findByRole("option", { name: /Schedule/ }));
    const inspector = screen.getByRole("region", { name: "Selected block or screen" });
    await userEvent.click(within(inspector).getByRole("button", { name: "Delete this screen" }));
    const dialog = await screen.findByRole("dialog", { name: "Schedule is still in use" });
    expect(dialog.textContent).toContain("a tab");
    expect(within(dialog).getByRole("link", { name: "Open the navigation" })).toBeTruthy();
    expect(source.sent).toHaveLength(0);
  });

  it("lays out the structure, the inspector and the phone, each side pane folding", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store });
    const list = await screen.findByRole("region", { name: "Screens of the app" });
    const phone = screen.getByRole("region", { name: "Phone preview" });
    const inspector = screen.getByRole("region", { name: "Selected block or screen" });
    const follows = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(list, inspector)).toBe(true);
    expect(follows(inspector, phone)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Hide the screens and blocks" }));
    expect(screen.queryByRole("region", { name: "Screens of the app" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show the screens and blocks" }));
    expect(screen.getByRole("region", { name: "Screens of the app" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide the inspector" })).toBeTruthy();
    localStorage.clear();
  });

  it("lists the screens as the app orders them and picks one by its name", async () => {
    const doc = appDoc();
    // Stored in another order than the tab bar (Home, Schedule), More (News) and the rest (Info).
    doc.screens.reverse();
    const { store } = await fakeApp(new FakeAppSource(doc));
    renderAppScreen(<ScreensScreen />, { store });
    await userEvent.click(await picker());
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^Home/),
      expect.stringMatching(/^Schedule/),
      expect.stringMatching(/^News/),
      expect.stringMatching(/^Info/),
    ]);
    await userEvent.type(
      await screen.findByRole("combobox", { name: "Search the screens" }),
      "new",
    );
    await userEvent.click(screen.getByRole("option", { name: /News/ }));
    const inspector = screen.getByRole("region", { name: "Selected block or screen" });
    expect(within(inspector).getByRole("heading", { name: "News" })).toBeTruthy();
  });

  it("deletes a screen no tab opens from its settings and goes back to the home screen", async () => {
    const { source, store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store });
    await userEvent.click(await picker());
    await userEvent.click(await screen.findByRole("option", { name: /Info/ }));
    const inspector = screen.getByRole("region", { name: "Selected block or screen" });
    await userEvent.click(within(inspector).getByRole("button", { name: "Delete this screen" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Info?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(source.doc.screens.map((s) => s.id)).not.toContain("info"));
    expect(await within(inspector).findByRole("heading", { name: "Home" })).toBeTruthy();
  });

  it("puts the screen under More and makes it the home screen from its settings", async () => {
    const { source, store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store });
    await userEvent.click(await picker());
    await userEvent.click(await screen.findByRole("option", { name: /Info/ }));
    const inspector = screen.getByRole("region", { name: "Selected block or screen" });
    await userEvent.click(within(inspector).getByRole("radio", { name: "The More tab" }));
    await userEvent.click(
      within(inspector).getByRole("button", { name: "Open the app on this screen" }),
    );
    await waitFor(() => expect(source.doc.homeScreenId).toBe("info"));
    expect(source.doc.more.map((m) => m.screenId)).toContain("info");
  });

  it("offers a block's moments on the home screen only", async () => {
    const doc = appDoc();
    doc.screens[1]!.blocks = [{ id: "s1", type: "hero@1", props: { heading: { en: "Days" } } }];
    const { store } = await fakeApp(new FakeAppSource(doc));
    renderAppScreen(<ScreensScreen />, { store });
    const inspector = await screen.findByRole("region", { name: "Selected block or screen" });
    await userEvent.click(document.querySelector<HTMLElement>('[data-block-row="h1"]')!);
    expect(await within(inspector).findByRole("group", { name: "Where and when it shows" }));
    await userEvent.click(await picker());
    await userEvent.click(await screen.findByRole("option", { name: /Schedule/ }));
    await userEvent.click(document.querySelector<HTMLElement>('[data-block-row="s1"]')!);
    expect(await within(inspector).findByRole("heading", { name: "Hero" })).toBeTruthy();
    expect(within(inspector).queryByRole("group", { name: "Where and when it shows" })).toBeNull();
  });

  it("offers no moments for a venue, whose moment never changes", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store, ctx: venueCtx });
    const inspector = await screen.findByRole("region", { name: "Selected block or screen" });
    await userEvent.click(document.querySelector<HTMLElement>('[data-block-row="h1"]')!);
    expect(await within(inspector).findByRole("heading", { name: "Hero" })).toBeTruthy();
    expect(within(inspector).queryByRole("group", { name: "Where and when it shows" })).toBeNull();
  });

  it("has a toolbar with the add button alone; a row's menu moves and deletes", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store });
    const bar = await screen.findByRole("toolbar", { name: "Block commands" });
    expect(within(bar).getAllByRole("button")).toHaveLength(1);
    await userEvent.click(screen.getAllByRole("button", { name: /^Actions for / })[0]!);
    const menu = await screen.findByRole("menu");
    for (const name of ["Move up", "Move down", "Delete"])
      expect(within(menu).getByRole("menuitem", { name })).toBeTruthy();
    for (const name of ["Move into section", "Move out of the section", "Duplicate"])
      expect(within(menu).queryByRole("menuitem", { name })).toBeNull();
  });

  it("is read-only without app:write", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<ScreensScreen />, { store, role: "viewer" });
    expect(await screen.findByText("Your role can read the app but not change it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a screen" })).toBeNull();
  });
});

describe("the navigation", () => {
  it("puts a screen in the tab bar", async () => {
    const { source, store } = await fakeApp();
    renderAppScreen(<AppNavigationScreen />, { store });
    await userEvent.selectOptions(await screen.findByTestId("app-add-tabs-screen"), "info");
    await userEvent.click(screen.getByTestId("app-add-tabs"));
    await waitFor(() =>
      expect(source.doc.tabs.map((t) => t.screenId)).toEqual(["home", "schedule", "info"]),
    );
    expect(source.sent[0]!.edit.kind).toBe("app.update");
  });

  it("is titled as every app screen, a second-level heading that names its section", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppNavigationScreen />, { store });
    const title = await screen.findByRole("heading", { name: "Navigation", level: 2 });
    expect(title.className).toContain("font-semibold");
    expect(screen.getByRole("region", { name: "Navigation" })).toBeTruthy();
  });
});

describe("the operations", () => {
  const controls = {
    minSupportedBuild: {},
    recommendedBuild: {},
    maintenance: { enabled: false },
    killSwitches: [],
    notificationsAtLaunch: "off",
    eventId: "e1",
    updatedAt: "2027-02-01T00:00:00.000Z",
  };

  it("asks before turning maintenance on, and sends it with If-Match", async () => {
    const calls = mockFetch({ "/v1/app-controls": controls });
    const { store } = await fakeApp();
    renderAppScreen(<AppOperationsScreen />, { store });
    const card = await screen.findByTestId("app-maintenance");
    await userEvent.click(within(card).getByRole("switch"));
    await userEvent.click(within(card).getByRole("button", { name: "Apply now" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("without a publish");
    await userEvent.click(within(dialog).getByRole("button", { name: "Apply now" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.init?.method === "PATCH")!;
    expect(JSON.parse(String(patch.init!.body))).toEqual({ maintenance: { enabled: true } });
    expect(new Headers(patch.init!.headers).get("if-match")).toBe(controls.updatedAt);
  });

  it("is not offered without app:publish", async () => {
    mockFetch({ "/v1/app-controls": controls });
    const { store } = await fakeApp();
    renderAppScreen(<AppOperationsScreen />, { store, role: "viewer" });
    expect(
      await screen.findByText("Only people who can publish the app can use the operations."),
    ).toBeTruthy();
    expect(screen.queryByTestId("app-maintenance")).toBeNull();
  });
});
