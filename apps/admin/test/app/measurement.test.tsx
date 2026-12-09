/**
 * The app's usage statistics tab: the four values of the app
 * document's `measurement` in a table with what the app does and for whom, the default when the
 * document has none, the organizer's own call for `always`, and read-only for a role without
 * `app:write`.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppMeasurementScreen } from "../../src/app/settings/measurement.tsx";
import { appDoc, FakeAppSource, fakeApp, renderAppScreen } from "./fakes.tsx";

describe("the app's usage statistics", () => {
  it("shows the four values with what the app does and for whom, the default chosen", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppMeasurementScreen />, { store });
    const panel = await screen.findByTestId("app-measurement");
    const rows = within(panel).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[0]!.textContent).toContain("Counted, people can opt out");
    expect(rows[0]!.textContent).toContain("France and the United Kingdom");
    expect(rows[2]!.textContent).toContain("Germany");
    const choice = screen.getByRole("radio", {
      name: "Counted, people can opt out",
    });
    expect((choice as HTMLInputElement).checked).toBe(true);
    expect(panel.textContent).toContain("is your call, to make with your own legal counsel");
    expect(
      screen.getByRole("link", { name: "Usage statistics" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("writes the choice to the app document's draft", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppMeasurementScreen />, { store });
    await userEvent.click(await screen.findByRole("radio", { name: "Always counted" }));
    await waitFor(() => expect(store.app()!.measurement).toBe("always"));
    expect(screen.getByText(/Make sure your counsel has confirmed/)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Counted after people agree" }));
    await waitFor(() => expect(store.app()!.measurement).toBe("ask"));
    expect(screen.queryByText(/Make sure your counsel has confirmed/)).toBeNull();
  });

  it("is read-only for a role that cannot edit the app", async () => {
    const { store } = await fakeApp(new FakeAppSource(appDoc({ measurement: "off" })));
    renderAppScreen(<AppMeasurementScreen />, { store, role: "viewer" });
    const off = await screen.findByRole("radio", { name: "Not counted" });
    expect((off as HTMLInputElement).checked).toBe(true);
    expect((off as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Your role can read this setting but not change it.")).toBeTruthy();
  });

  it("says beside the field that Publish sends the change, with the published state and Publish", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppMeasurementScreen />, { store });
    const row = await screen.findByTestId("app-publish-row");
    expect(row.textContent).toContain("Phones get the change with the next publish of the app.");
    expect(within(row).getByTestId("publish-status")).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Publish" })).toBeTruthy();
  });
});
