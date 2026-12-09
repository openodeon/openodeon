/**
 * The banners' screens: the edition's list with its numbers for roles that read insights, and the
 * editor of a promo with its entry, which saves each part with its own version, says where to
 * write the alt text that publishing needs, adds a banner of the event to the edition, and shows
 * each role what it may do.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouterState } from "@tanstack/react-router";
import type { Me } from "@openodeon/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { PromoScreen } from "../../../src/audience/promos/editor.tsx";
import { PromosScreen } from "../../../src/audience/promos/list.tsx";
import { forgetListViews } from "../../../src/lists/data-list.tsx";
import { edition, renderInApp } from "../../render.tsx";
import { serve, type Served } from "../../site/publish/serve.ts";

const stamp = { createdAt: "2027-01-01T00:00:00Z" };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PROMO = id(10);
const ENTRY = id(11);
const IMAGE = id(12);

const promo = {
  id: PROMO,
  eventId: "e",
  name: "Brasserie, all weekend",
  imageId: { en: IMAGE },
  link: { en: { kind: "url", url: "https://brasserie.example" } },
  schemaVersion: 1,
  updatedAt: "2027-01-02T00:00:00Z",
  ...stamp,
};
const entry = {
  id: ENTRY,
  editionId: edition.id,
  promoId: PROMO,
  placements: [{ slot: "block", weight: 3 }],
  status: "draft",
  schemaVersion: 1,
  updatedAt: "2027-01-03T00:00:00Z",
  ...stamp,
};
const image = (alt?: string) => ({
  id: IMAGE,
  contentType: "image/png",
  size: 3000,
  width: 1200,
  height: 360,
  ...(alt ? { alt: { en: alt } } : {}),
  updatedAt: "2027-01-01T00:00:00Z",
  ...stamp,
});

let api: Served;
beforeEach(() => {
  forgetListViews();
  api = serve();
  api.on("GET", `/v1/promos/${PROMO}`, promo);
  api.on("GET", "/v1/promos", { items: [promo], nextCursor: null });
  api.on("GET", "/v1/promo-entries", { items: [entry], nextCursor: null });
  api.on("GET", "/v1/media", { items: [image("A mug of beer")], nextCursor: null });
});

describe("the banners of an edition", () => {
  it("lists each banner with its slots and its numbers", async () => {
    api.on("GET", "/v1/insights", {
      section: "promos",
      promos: {
        promos: [
          {
            id: PROMO,
            name: promo.name,
            partnerId: null,
            total: { impressions: 1200, clicks: 24, clickRate: 0.02 },
            app: { impressions: 1000, clicks: 20, clickRate: 0.02 },
            web: { impressions: 200, clicks: 4, clickRate: 0.02 },
            slots: [],
            days: [],
          },
        ],
      },
    });
    renderInApp(<PromosScreen />, { router: true });
    const link = await screen.findByRole("link", { name: promo.name });
    expect(link.getAttribute("href")).toMatch(new RegExp(`/promos/${PROMO}$`));
    const row = link.closest("tr")!;
    expect(within(row).getAllByText("Where a block is placed, weight 3").length).toBeGreaterThan(0);
    expect((await within(row).findAllByText("1,200")).length).toBeGreaterThan(0);
    expect(within(row).getAllByText("2%").length).toBeGreaterThan(0);
    const read = api.calls.find((c) => c.path === "/v1/insights")!;
    expect(read.search.get("section")).toBe("promos");
    expect(read.search.get("edition")).toBe(edition.id);
  });

  it("shows no numbers to a role without insights:read, and no way to add one", async () => {
    renderInApp(<PromosScreen />, { router: true, role: "viewer" });
    await screen.findByRole("link", { name: promo.name });
    expect(screen.queryByRole("columnheader", { name: "Views" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a banner" })).toBeNull();
    expect(api.calls.some((c) => c.path === "/v1/insights")).toBe(false);
  });

  it("says what to do when the edition runs none", async () => {
    api.on("GET", "/v1/promo-entries", { items: [], nextCursor: null });
    api.on("GET", "/v1/promos", { items: [], nextCursor: null });
    renderInApp(<PromosScreen />, { router: true });
    expect(await screen.findByText(/This edition runs no banner yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a banner" })).toBeTruthy();
  });
});

describe("every banner of the event", () => {
  it("offers a role that cannot publish to delete only the banners no edition shows", async () => {
    const other = { ...promo, id: id(20), name: "Cider, Sunday" };
    api.on("GET", "/v1/promos", { items: [promo, other], nextCursor: null });
    api.handle("GET", "/v1/promo-entries", ({ url }) => ({
      items:
        url.searchParams.get("status") === "published"
          ? [{ ...entry, status: "published" }]
          : [entry],
      nextCursor: null,
    }));
    renderInApp(<PromosScreen />, {
      router: "/?tab=all",
      role: "editor",
      permissions: ["content:read", "content:write"],
    });
    const box = (name: string) =>
      screen.getByRole("checkbox", { name: `Select ${name}` }) as HTMLInputElement;
    await screen.findByRole("link", { name: other.name });
    await waitFor(() => expect(box(promo.name).disabled).toBe(true));
    expect(box(other.name).disabled).toBe(false);
  });
});

describe("a banner's editor", () => {
  it("saves the promo and its entry, each with its own version", async () => {
    api.handle("PATCH", `/v1/promos/${PROMO}`, ({ body }) => ({
      ...promo,
      ...(body as object),
      updatedAt: "2027-01-04T00:00:00Z",
    }));
    api.handle("PATCH", `/v1/promo-entries/${ENTRY}`, ({ body }) => ({
      ...entry,
      ...(body as object),
      updatedAt: "2027-01-05T00:00:00Z",
    }));
    const user = userEvent.setup();
    renderInApp(<PromoScreen promoId={PROMO} />, { router: true });
    const name = await screen.findByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Brasserie, Saturday");
    await user.click(screen.getByRole("checkbox", { name: "In the lineup" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    // The entry first: a write of the promo touches its entries.
    const patches = api.calls.filter((c) => c.method === "PATCH");
    expect(patches[0]).toMatchObject({
      path: `/v1/promo-entries/${ENTRY}`,
      body: {
        placements: [
          { slot: "block", weight: 3 },
          { slot: "lineup", weight: 1 },
        ],
      },
    });
    expect(patches[1]).toMatchObject({
      path: `/v1/promos/${PROMO}`,
      body: { name: "Brasserie, Saturday" },
    });
    // The banner is the image alone: no words over or above it.
    expect(screen.getByTestId("promo-preview-figure").textContent).toBe("");
  });

  it("publishes after a save of the promo, which touched the entry, and still sees a real change", async () => {
    // The server: a write of the promo gives its entry a new version, and a write with an old
    // version is refused.
    let current = { ...entry };
    let promoNow = { ...promo };
    const refused = { status: 412, code: "version_mismatch" };
    api.handle("GET", `/v1/promo-entries/${ENTRY}`, () => current);
    api.handle("GET", `/v1/promos/${PROMO}`, () => promoNow);
    api.handle("PATCH", `/v1/promos/${PROMO}`, ({ body, headers }) => {
      if (headers.get("if-match") !== promoNow.updatedAt) return refused;
      promoNow = { ...promoNow, ...(body as object), updatedAt: "2027-01-04T00:00:00Z" };
      current = { ...current, updatedAt: "2027-01-04T00:00:00.000001Z" };
      return promoNow;
    });
    api.handle("POST", `/v1/promo-entries/${ENTRY}/publish`, ({ headers }) => {
      if (headers.get("if-match") !== current.updatedAt) return refused;
      current = { ...current, status: "published", updatedAt: "2027-01-05T00:00:00Z" };
      return current;
    });
    const user = userEvent.setup();
    renderInApp(<PromoScreen promoId={PROMO} />, { router: true });
    const name = await screen.findByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Brasserie, Saturday");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(promoNow.name).toBe("Brasserie, Saturday"));
    await user.click(await screen.findByRole("button", { name: "Publish" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Publish" }),
    );
    await waitFor(() => expect(current.status).toBe("published"));

    // Someone else unpublishes it and changes where it runs: that is not a touch.
    current = {
      ...current,
      status: "draft",
      placements: [{ slot: "places", weight: 1 }],
      updatedAt: "2027-01-06T00:00:00Z",
    };
    api.handle("POST", `/v1/promo-entries/${ENTRY}/unpublish`, ({ headers }) =>
      headers.get("if-match") === current.updatedAt ? current : refused,
    );
    await user.click(await screen.findByRole("button", { name: "Unpublish" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unpublish" }),
    );
    expect(await screen.findByText(/changed/i)).toBeTruthy();
  });

  it("says which part is saved when the other is refused, and keeps what was typed", async () => {
    api.handle("PATCH", `/v1/promo-entries/${ENTRY}`, ({ body }) => ({
      ...entry,
      ...(body as object),
      updatedAt: "2027-01-05T00:00:00Z",
    }));
    api.on("PATCH", `/v1/promos/${PROMO}`, { status: 422, code: "promo_image_ratio" });
    const user = userEvent.setup();
    renderInApp(<PromoScreen promoId={PROMO} />, { router: true });
    const name = await screen.findByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Brasserie, Saturday");
    await user.click(screen.getByRole("checkbox", { name: "In the lineup" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Where and when the banner runs in 2027 is saved/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).value).toBe(
      "Brasserie, Saturday",
    );
    // Saving again sends the promo only, the entry being saved.
    api.handle("PATCH", `/v1/promos/${PROMO}`, ({ body }) => ({
      ...promo,
      ...(body as object),
      updatedAt: "2027-01-06T00:00:00Z",
    }));
    const before = api.calls.length;
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.calls.slice(before).some((c) => c.path === `/v1/promos/${PROMO}`)).toBe(true),
    );
    expect(
      api.calls.slice(before).some((c) => c.method === "PATCH" && c.path.includes("entries")),
    ).toBe(false);
  });

  it("keeps what was chosen for the edition when adding a new banner to it fails", async () => {
    api.handle("POST", "/v1/promos", ({ body }) => ({ ...promo, ...(body as object) }));
    api.on("POST", "/v1/promo-entries", { status: 422, code: "reference_not_found" });
    api.on("GET", "/v1/promo-entries", { items: [], nextCursor: null });
    const user = userEvent.setup();
    // The screen of the address, as the app's route gives it: `promos/new`, then the banner's.
    function Routed() {
      const path = useRouterState({ select: (r) => r.location.pathname });
      return <PromoScreen promoId={/\/promos\/([^/]+)$/.exec(path)?.[1] ?? "new"} />;
    }
    renderInApp(<Routed />, { router: "/promos/new" });
    await user.type(await screen.findByRole("textbox", { name: /^Name/ }), "Cider");
    await user.click(screen.getByRole("button", { name: /^Image/ }));
    const picker = await screen.findByTestId("media-picker-list");
    await user.click(await within(picker).findByRole("button", { name: /A mug of beer/ }));
    await user.click(screen.getByRole("checkbox", { name: "In the lineup" }));
    await user.click(screen.getByRole("button", { name: "Create" }));
    const kept = await screen.findByTestId("promo-pending");
    expect(
      (within(kept).getByRole("checkbox", { name: "In the lineup" }) as HTMLInputElement).checked,
    ).toBe(true);
    api.handle("POST", "/v1/promo-entries", ({ body }) => ({ ...entry, ...(body as object) }));
    await user.click(within(kept).getByRole("button", { name: "Add to 2027" }));
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.method === "POST" && c.path === "/v1/promo-entries").at(-1)?.body,
      ).toMatchObject({
        promoId: PROMO,
        placements: expect.arrayContaining([expect.objectContaining({ slot: "lineup" })]),
      }),
    );
  });

  it("leads to the image's page when publishing needs its alt text", async () => {
    api.on("GET", "/v1/media", { items: [image()], nextCursor: null });
    renderInApp(<PromoScreen promoId={PROMO} />, { router: true });
    const alert = await screen.findByTestId("promo-alt-missing");
    expect(
      within(alert)
        .getByRole("link", { name: "Write it on the image's page" })
        .getAttribute("href"),
    ).toMatch(new RegExp(`/media/${IMAGE}$`));
  });

  it("adds a banner of the event to the edition, and removing it keeps it in the event", async () => {
    api.on("GET", "/v1/promo-entries", { items: [], nextCursor: null });
    api.handle("POST", "/v1/promo-entries", ({ body }) => ({ ...entry, ...(body as object) }));
    const user = userEvent.setup();
    renderInApp(<PromoScreen promoId={PROMO} />, { router: true });
    await user.click(await screen.findByRole("button", { name: "Add to 2027" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
        editionId: edition.id,
        promoId: PROMO,
        placements: [{ slot: "block", weight: 1 }],
      }),
    );
    expect(await screen.findByRole("checkbox", { name: "Where a block is placed" })).toBeTruthy();
    api.on("DELETE", `/v1/promo-entries/${ENTRY}`, undefined);
    await user.click(screen.getByRole("button", { name: "Remove from this edition" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/stays in the event/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Remove from this edition" }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.method === "DELETE" && c.path.includes("promo-entries"))).toBe(
        true,
      ),
    );
    expect(api.calls.some((c) => c.method === "DELETE" && c.path.startsWith("/v1/promos"))).toBe(
      false,
    );
  });

  it("lets a role that writes but cannot publish edit, without publishing", async () => {
    renderInApp(<PromoScreen promoId={PROMO} />, {
      router: true,
      role: "editor",
      permissions: ["content:read", "content:write", "media:write"],
    });
    expect(await screen.findByRole("textbox", { name: /^Name/ })).toBeTruthy();
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).disabled).toBe(
      false,
    );
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Schedule" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove from this edition" })).toBeTruthy();
  });

  it("lets a role that cannot publish delete a banner only while no edition shows it", async () => {
    const writer = {
      router: true,
      role: "editor",
      permissions: ["content:read", "content:write"] as Me["permissions"],
    };
    // Published in another edition: deleting it would take it down there.
    const elsewhere = { ...entry, id: id(13), editionId: id(14), status: "published" };
    api.handle("GET", "/v1/promo-entries", ({ url }) => ({
      items: url.searchParams.get("status") === "published" ? [elsewhere] : [entry],
      nextCursor: null,
    }));
    const view = renderInApp(<PromoScreen promoId={PROMO} />, writer);
    expect(await screen.findByRole("button", { name: "Remove from this edition" })).toBeTruthy();
    await waitFor(() =>
      expect(api.calls.some((c) => c.search.get("status") === "published")).toBe(true),
    );
    expect(screen.queryByRole("button", { name: "Delete the banner" })).toBeNull();
    view.unmount();

    api.handle("GET", "/v1/promo-entries", ({ url }) => ({
      items: url.searchParams.get("status") === "published" ? [] : [entry],
      nextCursor: null,
    }));
    renderInApp(<PromoScreen promoId={PROMO} />, writer);
    expect(await screen.findByRole("button", { name: "Delete the banner" })).toBeTruthy();
  });

  it("shows a viewer the banner read-only", async () => {
    renderInApp(<PromoScreen promoId={PROMO} />, { router: true, role: "viewer" });
    expect(await screen.findByText("Your role can view this item but not change it.")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove from this edition" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete the banner" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
