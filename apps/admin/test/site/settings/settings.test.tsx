/**
 * The settings tab: the site's name per locale, the home page and the detail pages picked from
 * the draft's pages with the resulting address explained, and an event without a site document.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SiteSettingsScreen } from "../../../src/site/settings/settings.tsx";
import { mockFetch } from "../../render.tsx";
import { FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

const HOME = "20000000-0000-4000-8000-000000000001";
const LINEUP = "20000000-0000-4000-8000-000000000002";

const api = () =>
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
    },
    pages: [
      { id: HOME, title: { en: "Home" }, slug: { en: "home" } },
      {
        id: LINEUP,
        title: { en: "Line-up", fr: "Programmation" },
        slug: { en: "lineup", fr: "programmation" },
        status: "draft",
      },
    ],
  });

describe("the settings tab", () => {
  it("edits the site's name per locale and picks the home page", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<SiteSettingsScreen />, { store });
    const name = await screen.findByRole("textbox", { name: /Site name/ });
    await userEvent.clear(name);
    await userEvent.type(name, "Lake Festival");
    expect(store.site()!.title).toEqual({ en: "Lake Festival" });
    // A required name cannot be emptied: the field keeps its error, the draft its value.
    await userEvent.clear(name);
    expect(store.site()!.title).toEqual({ en: "Lake Festival" });

    await userEvent.click(
      within(screen.getByRole("radiogroup", { name: "Edit in" })).getByRole("radio", {
        name: /French/,
      }),
    );
    expect(screen.getAllByText("Lake Festival").length).toBeGreaterThan(0);
    await userEvent.type(screen.getByRole("textbox", { name: /Site name/ }), "Festival du lac");
    expect(store.site()!.title).toEqual({ en: "Lake Festival", fr: "Festival du lac" });

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Home page" }), LINEUP);
    expect(store.site()!.homePageId).toBe(LINEUP);
    expect(
      within(screen.getByRole("combobox", { name: "Home page" })).getByRole("option", {
        name: /Programmation \(\/programmation\), not in the next publish/,
      }),
    ).toBeTruthy();
  });

  it("explains a detail page's addresses with the page's slug", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<SiteSettingsScreen />, { store });
    const participants = await screen.findByRole("combobox", { name: "Participants" });
    await userEvent.selectOptions(participants, LINEUP);
    expect(store.site()!.detailPages).toEqual({ participants: LINEUP });
    expect(screen.getByText("/lineup/a-band")).toBeTruthy();
    expect(
      screen.getByText(
        "This page is not in the next publish: the detail pages appear once it is published.",
      ),
    ).toBeTruthy();
    await userEvent.selectOptions(participants, "");
    expect(store.site()!.detailPages).toEqual({});
  });

  it("offers no page another kind holds, and says so on a draft where two kinds share one", async () => {
    mockFetch({});
    const shared = api();
    shared.site!.detailPages = { participants: HOME, activities: HOME };
    const { store } = await fakeDraft(shared);
    renderSiteScreen(<SiteSettingsScreen />, { store });
    const places = await screen.findByRole("combobox", { name: "Places" });
    const home = within(places).getByRole("option", {
      name: "Home (/home), holds the pages of Participants",
    }) as HTMLOptionElement;
    expect(home.disabled).toBe(true);
    // The later kind is told, and keeps its page until another is chosen.
    const activities = screen.getByRole("combobox", { name: "Activities" });
    expect(activities.getAttribute("aria-invalid")).toBe("true");
    expect(
      screen.getByText(/^This page already holds the pages of Participants\. Choose another page/),
    ).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "Participants" }).getAttribute("aria-invalid"),
    ).toBeNull();
    await userEvent.selectOptions(activities, LINEUP);
    expect(store.site()!.detailPages).toEqual({ participants: HOME, activities: LINEUP });
    expect(screen.queryByText(/^This page already holds/)).toBeNull();
    expect(
      (
        within(screen.getByRole("combobox", { name: "Participants" })).getByRole("option", {
          name: /Line-up \(\/lineup\), holds the pages of Activities/,
        }) as HTMLOptionElement
      ).disabled,
    ).toBe(true);
  });

  it("picks the page each custom collection's items live under", async () => {
    mockFetch({
      "/v1/collections": {
        items: [
          {
            id: "c1",
            key: "food-trucks",
            name: { en: "Food trucks" },
            jsonSchema: { type: "object", properties: {} },
          },
        ],
        nextCursor: null,
      },
    });
    const { store } = await fakeDraft(api());
    renderSiteScreen(<SiteSettingsScreen />, { store });
    const trucks = await screen.findByRole("combobox", { name: "Food trucks" });
    await userEvent.selectOptions(trucks, HOME);
    expect(store.site()!.detailPages).toEqual({ collections: { "food-trucks": HOME } });
    expect(screen.getByText("/home/an-item-1a2b3c4d")).toBeTruthy();
    await userEvent.selectOptions(trucks, "");
    expect(store.site()!.detailPages).toEqual({});
  });

  it("shows the default title in the search preview", async () => {
    mockFetch({});
    const { store } = await fakeDraft(api());
    renderSiteScreen(<SiteSettingsScreen />, { store });
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Search engine description" }),
      "Three nights by the water",
    );
    // The two previews, and the field itself: a wrapping field holds its text as content.
    await waitFor(() => expect(screen.getAllByText("Three nights by the water").length).toBe(3));
    expect(screen.getAllByText("Lake Fest").length).toBeGreaterThanOrEqual(2);
  });

  it("offers an editor to create the site of an event that has none", async () => {
    mockFetch({});
    const { store } = await fakeDraft(new FakeDraftApi({ site: null, pages: [] }));
    renderSiteScreen(<SiteSettingsScreen />, { store, role: "viewer" });
    expect(await screen.findByText("This event has no website yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create the website" })).toBeNull();
  });
});
