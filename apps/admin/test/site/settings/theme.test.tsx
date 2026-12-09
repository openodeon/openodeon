/**
 * The theme screen: colours to the draft and the preview on each valid change, contrast warnings
 * as text beside the pair (never a block), the reset to the design's colour, fonts, and a viewer's
 * read-only form.
 */
import { defaultTheme, type ThemeContrastIssue } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { contrastWarnings, ratioValue } from "../../../src/site/settings/contrast.ts";
import { ThemeScreen } from "../../../src/site/settings/theme.tsx";
import { frameReady } from "./helpers.tsx";
import { act, FakeDraftApi, fakeDraft, fakeEngine, renderSiteScreen } from "../fakes.tsx";

const siteWith = (theme = defaultTheme()) =>
  new FakeDraftApi({
    site: {
      homePageId: "home",
      theme,
      design: { id: "default", settings: {} },
      navigation: [],
      footer: { links: [] },
      redirects: [],
      detailPages: {},
    },
    pages: [{ id: "home" }, { id: "about", title: { en: "About" } }],
  });

describe("the theme screen", () => {
  it("puts a colour in the draft and the preview, and warns about its contrast", async () => {
    const { api, store } = await fakeDraft(siteWith());
    const engine = fakeEngine();
    renderSiteScreen(<ThemeScreen />, { store, engine });
    await frameReady();
    expect((await screen.findByTestId("contrast-summary")).textContent).toMatch(
      "Every text color reaches 4.5:1",
    );

    const text = screen.getByRole("textbox", { name: "Text, hex value" });
    await userEvent.type(text, "#2a2a2a");
    expect((store.site()!.theme as { colors: object }).colors).toEqual({ text: "#2a2a2a" });
    await waitFor(() =>
      expect(
        (engine.renders.at(-1)!.docs.site.theme as { colors: object } | undefined)?.colors,
      ).toEqual({ text: "#2a2a2a" }),
    );

    // Three pairs fail: text on the three backgrounds. Each is text beside the colour, with its ratio.
    const summary = screen.getByTestId("contrast-summary");
    expect(summary.textContent).toMatch("3 text colors are hard to read");
    expect(screen.getByTestId("contrast-text-background").textContent).toMatch(
      /Text on Background: 1[.,]\d:1, below 4[.,]5:1/,
    );

    // A warning never blocks the save.
    await act(() => store.flush());
    await waitFor(() =>
      expect((api.site!.theme as { colors: object }).colors).toEqual({ text: "#2a2a2a" }),
    );

    // Back to the design's own colour.
    await userEvent.click(screen.getByRole("button", { name: "Use the design's Text" }));
    expect((store.site()!.theme as { colors: object }).colors).toEqual({});
    expect(summary.textContent).toMatch("Every text color reaches 4.5:1");
  });

  it("keeps a half-typed hex value out of the draft", async () => {
    const { store } = await fakeDraft(siteWith());
    renderSiteScreen(<ThemeScreen />, { store });
    const primary = await screen.findByRole("textbox", { name: "Primary, hex value" });
    await userEvent.type(primary, "#12");
    await userEvent.tab();
    expect((store.site()!.theme as { colors: object }).colors).toEqual({});
    expect(screen.getByText("Enter a color like #1A2B3C.")).toBeTruthy();
    await userEvent.type(primary, "3456");
    expect((store.site()!.theme as { colors: object }).colors).toEqual({ primary: "#123456" });
  });

  it("chooses fonts, corners and motion, and a design setting", async () => {
    const { store } = await fakeDraft(siteWith());
    renderSiteScreen(<ThemeScreen />, { store });
    const headings = await screen.findByRole("group", { name: "Headings" });
    await userEvent.click(within(headings).getByRole("radio", { name: /Fraunces/ }));
    const theme = () => store.site()!.theme as ReturnType<typeof defaultTheme>;
    expect(theme().fonts).toEqual({ display: "fraunces" });
    await userEvent.click(
      within(screen.getByRole("group", { name: "Text" })).getByRole("radio", {
        name: /The design's/,
      }),
    );
    expect(theme().fonts).toEqual({ display: "fraunces" });
    await userEvent.click(screen.getByRole("radio", { name: /Very rounded/ }));
    expect(theme().radius).toBe("large");
    await userEvent.click(screen.getByRole("radio", { name: "Off" }));
    expect(theme().motion).toBe("off");
    await userEvent.click(screen.getByRole("switch", { name: "Header across the full width" }));
    expect(store.site()!.design).toEqual({ id: "default", settings: { wideHeader: true } });
  });

  it("is read-only for a viewer", async () => {
    const { store } = await fakeDraft(siteWith());
    renderSiteScreen(<ThemeScreen />, { store, role: "viewer" });
    expect(await screen.findByRole("textbox", { name: "Text, hex value" })).toHaveProperty(
      "disabled",
      true,
    );
    for (const r of screen.getAllByRole("radio", { name: /Fraunces/ }))
      expect(r).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("contrast warnings", () => {
  const issue: ThemeContrastIssue = { text: "muted", on: "surface", ratio: 4.2 };

  it("follow the server's answer while the draft holds the saved colours", () => {
    expect(
      contrastWarnings({ text: "#222222" }, { colors: { text: "#222222" }, contrast: [issue] }),
    ).toEqual([issue]);
  });

  it("follow the browser's check once a colour changed", () => {
    const local = contrastWarnings({ text: "#222222" }, { colors: {}, contrast: [issue] });
    expect(local.map((i) => `${i.text}/${i.on}`)).toEqual([
      "text/background",
      "text/surface",
      "text/surfaceRaised",
    ]);
    expect(contrastWarnings({}, null)).toEqual([]);
  });

  it("round a ratio down, so a failing pair never reads as 4.5", () => {
    expect(ratioValue(4.49)).toBe(4.4);
  });
});
