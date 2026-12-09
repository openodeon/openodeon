/**
 * The app's design screen: one palette, a light and a dark preset to start it from, a
 * colour typed into the draft, and the contrast warning beside it.
 */
import { APP_COLOR_PRESETS } from "@openodeon/schema";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppThemeScreen } from "../../src/app/theme/theme.tsx";
import { fakeApp, renderAppScreen } from "./fakes.tsx";

describe("the app design screen", () => {
  it("has one palette, with no light or dark choice", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppThemeScreen />, { store });
    const background = await screen.findByRole("textbox", { name: "Background, hex value" });
    expect((background as HTMLInputElement).value).toBe("#ffffff");
    // The palette's ten and the launch background.
    expect(screen.getAllByRole("textbox", { name: /, hex value$/ })).toHaveLength(11);
    expect(screen.queryByText("Follow the device")).toBeNull();
    expect(screen.queryByRole("group", { name: "Light or dark" })).toBeNull();
  });

  it("the launch screen's background goes to the draft and shows in its picture", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppThemeScreen />, { store });
    const preview = await screen.findByTestId("launch-preview");
    // Without one: the theme's background.
    expect(preview.style.background).toBe("rgb(255, 255, 255)");
    const field = screen.getByRole("textbox", { name: "Launch background, hex value" });
    await userEvent.type(field, "#102030");
    await waitFor(() => expect(store.app()!.splashColor).toBe("#102030"));
    expect(preview.style.background).toBe("rgb(16, 32, 48)");
    await userEvent.click(screen.getByRole("button", { name: "Use the theme's background" }));
    await waitFor(() => expect(store.app()!.splashColor).toBeUndefined());
  });

  it("the launch screen is turned off and on again, its settings kept", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppThemeScreen />, { store });
    const toggle = await screen.findByRole("switch", { name: "Show a launch screen" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    const field = screen.getByRole("textbox", { name: "Launch background, hex value" });
    await userEvent.type(field, "#102030");
    await waitFor(() => expect(store.app()!.splashColor).toBe("#102030"));
    await userEvent.click(toggle);
    await waitFor(() => expect(store.app()!.splashEnabled).toBe(false));
    expect(store.app()!.splashColor).toBe("#102030");
    expect((field as HTMLInputElement).disabled).toBe(true);
    // Its picture is the plain start: the theme's background.
    expect(screen.getByTestId("launch-preview").style.background).toBe("rgb(255, 255, 255)");
    await userEvent.click(toggle);
    await waitFor(() => expect(store.app()!.splashEnabled).toBeUndefined());
  });

  it("a preset fills all ten colours, and a colour typed after it changes only that one", async () => {
    const { store } = await fakeApp();
    renderAppScreen(<AppThemeScreen />, { store });
    const dark = await screen.findByRole("button", { name: /Dark/ });
    expect(dark.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(dark);
    await waitFor(() => expect(store.app()!.theme.colors).toEqual(APP_COLOR_PRESETS.dark));
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("contrast-summary").textContent).toMatch(
      "Every text color reaches 4.5:1",
    );

    const text = screen.getByRole("textbox", { name: "Text, hex value" });
    await userEvent.clear(text);
    await userEvent.type(text, "#222222");
    await waitFor(() =>
      expect(store.app()!.theme.colors).toEqual({ ...APP_COLOR_PRESETS.dark, text: "#222222" }),
    );
    expect(dark.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("contrast-text-background").textContent).toMatch(
      /Text on Background: 1[.,]\d:1, below 4[.,]5:1/,
    );

    await userEvent.click(screen.getByRole("button", { name: /Light/ }));
    await waitFor(() => expect(store.app()!.theme.colors).toEqual(APP_COLOR_PRESETS.light));
  });
});
