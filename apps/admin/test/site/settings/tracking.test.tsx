/**
 * The tracking tab: tools added by kind and identifier, a value of the wrong shape kept out of the
 * draft, the host of a tool the organizer runs, the consent banner's text and privacy link.
 */
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { trackerProblems, TrackingScreen } from "../../../src/site/settings/tracking.tsx";
import { mockFetch } from "../../render.tsx";
import { FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

const HOME = "20000000-0000-4000-8000-000000000001";
const LEGAL = "20000000-0000-4000-8000-000000000002";

const api = (site: Record<string, unknown> = {}) =>
  new FakeDraftApi({
    site: {
      title: { en: "Lake Fest" },
      homePageId: HOME,
      theme: { colors: {}, fonts: {}, motion: "full" },
      design: { id: "default", settings: {} },
      navigation: [],
      footer: { links: [] },
      redirects: [],
      detailPages: {},
      ...site,
    },
    pages: [
      { id: HOME, title: { en: "Home" }, slug: { en: "home" } },
      { id: LEGAL, title: { en: "Privacy" }, slug: { en: "privacy" } },
    ],
  });

const add = async (tool: string, id: string, host?: string) => {
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Add a tool" }), tool);
  const form = screen.getByRole("combobox", { name: "Add a tool" }).closest("form")!;
  await userEvent.type(within(form).getByRole("textbox", { name: /Identifier/ }), id);
  if (host) await userEvent.type(within(form).getByRole("textbox", { name: /Host/ }), host);
  return form;
};

describe("trackerProblems", () => {
  it("checks the identifier's shape and the host a tool needs", () => {
    expect(trackerProblems("ga4", "G-ABCD1234", "")).toEqual({});
    expect(trackerProblems("ga4", "UA-1", "")).toEqual({ value: "invalid" });
    expect(trackerProblems("matomo", "1", "")).toEqual({ host: "required" });
    expect(trackerProblems("matomo", "1", "stats.example.org")).toEqual({});
    expect(trackerProblems("plausible", "festival.example", "not a host")).toEqual({
      host: "invalid",
    });
    expect(trackerProblems("plausible", "festival.example", "")).toEqual({});
  });
});

describe("the tracking tab", () => {
  it("adds a tool by its identifier, in the tool's case, and says what it asks of visitors", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<TrackingScreen />, { store });
    expect(await screen.findByText("No tool yet. The site sets no cookie.")).toBeTruthy();
    expect(
      screen.getByText("No tool of this site needs consent, so no banner shows."),
    ).toBeTruthy();

    const form = await add("ga4", "g-abcd1234");
    expect(within(form).getByText("Asks: audience measurement")).toBeTruthy();
    await userEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(store.site()!.trackers).toEqual([
      { id: expect.any(String), kind: "ga4", value: "G-ABCD1234" },
    ]);
    const row = screen.getByRole("heading", { name: "Google Analytics 4" }).closest("li")!;
    expect(within(row).getByText("Asks: audience measurement")).toBeTruthy();
    // The banner now has something to ask, and nothing to link.
    expect(
      screen.getByText(
        "The banner asks visitors to agree: link the page that says what they agree to.",
      ),
    ).toBeTruthy();
  });

  it("keeps an identifier of the wrong shape out of the draft", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<TrackingScreen />, { store });
    await screen.findByRole("combobox", { name: "Add a tool" });
    const form = await add("metaPixel", "not-a-pixel");
    expect(within(form).getByText(/This is not an identifier of Meta Pixel/)).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);
    expect(store.site()!.trackers).toBeUndefined();
  });

  it("takes the host of a tool the organizer runs, and removes a tool", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<TrackingScreen />, { store });
    await screen.findByRole("combobox", { name: "Add a tool" });
    const form = await add("matomo", "3");
    expect(within(form).getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);
    await userEvent.type(
      within(form).getByRole("textbox", { name: /Host/ }),
      "https://Stats.Example.org/",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(store.site()!.trackers).toEqual([
      { id: expect.any(String), kind: "matomo", value: "3", host: "stats.example.org" },
    ]);

    await userEvent.click(screen.getByRole("button", { name: "Remove Matomo" }));
    expect(store.site()!.trackers ?? []).toEqual([]);
  });

  it("edits a stored tool in place, keeping a refused value in its field", async () => {
    mockFetch({});
    const { store } = await fakeDraft(
      api({ trackers: [{ id: "t1", kind: "plausible", value: "festival.example" }] }),
    );
    renderSiteScreen(<TrackingScreen />, { store });
    const row = (await screen.findByRole("heading", { name: "Plausible" })).closest("li")!;
    expect(within(row).getByText("No consent needed")).toBeTruthy();
    const id = within(row).getByRole("textbox", { name: /Identifier/ });
    await userEvent.clear(id);
    expect(within(row).getByText(/This is not an identifier of Plausible/)).toBeTruthy();
    expect(store.site()!.trackers).toEqual([
      { id: "t1", kind: "plausible", value: "festival.example" },
    ]);
    await userEvent.type(id, "lakefest.example");
    expect(store.site()!.trackers).toEqual([
      { id: "t1", kind: "plausible", value: "lakefest.example" },
    ]);
  });

  it("warns about a tag manager, and edits the banner's own text", async () => {
    mockFetch({});
    const { store } = await fakeDraft(
      api({ trackers: [{ id: "t1", kind: "gtm", value: "GTM-ABCD123" }] }),
    );
    renderSiteScreen(<TrackingScreen />, { store });
    expect(await screen.findByText(/A tag manager runs tags this site cannot check/)).toBeTruthy();
    expect(screen.getByText("Asks: both")).toBeTruthy();
    await userEvent.type(
      screen.getByRole("textbox", { name: /Consent banner text/ }),
      "We count visits.",
    );
    expect(store.site()!.consentText).toEqual({ en: "We count visits." });
  });
});

describe("the site's usage statistics", () => {
  it("are on by default, and the switch writes the site document's measurement", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<TrackingScreen />, { store });
    const on = await screen.findByRole("switch", { name: "Count visits to the website" });
    expect(on.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/sets no cookie and stores nothing in the browser/)).toBeTruthy();
    await userEvent.click(on);
    expect(store.site()!.measurement).toBe(false);
    expect(on.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(on);
    expect(store.site()!.measurement).toBe(true);
  });

  it("show off when the document says so", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api({ measurement: false }));
    renderSiteScreen(<TrackingScreen />, { store });
    const on = await screen.findByRole("switch", { name: "Count visits to the website" });
    expect(on.getAttribute("aria-checked")).toBe("false");
  });
});
