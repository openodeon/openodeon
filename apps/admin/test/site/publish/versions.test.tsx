/**
 * The versions screen: the list with the live marker, a version's changes against the live one,
 * rollback after a confirmation that shows them, and unpublishing; hidden actions per role.
 */
import type { SiteVersion } from "@openodeon/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { VersionsScreen } from "../../../src/site/publish/versions.tsx";
import { FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";
import { diff, serve, type Served } from "./serve.ts";

const version = (n: number, live: boolean, over: Partial<SiteVersion> = {}): SiteVersion => ({
  version: n,
  contentHash: `h${n}`,
  note: null,
  createdBy: "u1",
  createdAt: `2027-01-0${n}T10:00:00Z`,
  live,
  diffSummary: diff({
    pages: { added: [{ id: `p${n}`, title: `Page ${n}` }], removed: [], changed: [] },
  }) as unknown as Record<string, unknown>,
  ...over,
});

let api: Served;
beforeEach(() => {
  api = serve();
  api.on("GET", "/v1/site-versions", {
    items: [version(2, true, { note: "Lineup" }), version(1, false)],
    nextCursor: null,
  });
  api.handle("GET", "/v1/site/diff", ({ url }) =>
    url.searchParams.get("to") === "1"
      ? diff({
          from: 2,
          to: 1,
          pages: { added: [], removed: [{ id: "p2", title: "Page 2" }], changed: [] },
        })
      : diff(),
  );
});

async function render(role = "owner") {
  const { store } = await fakeDraft(new FakeDraftApi({ site: { liveVersion: 2 }, pages: [] }));
  renderSiteScreen(<VersionsScreen />, { store, role });
  return { store };
}

describe("versions", () => {
  it("lists versions with their note, summary and the live one", async () => {
    await render();
    const v2 = await screen.findByTestId("version-2");
    expect(within(v2).getByText("Live")).toBeTruthy();
    expect(within(v2).getByText("Lineup")).toBeTruthy();
    expect(within(v2).getByText("1 page added")).toBeTruthy();
    expect(within(screen.getByTestId("version-1")).queryByText("Live")).toBeNull();
  });

  it("shows a version's changes against the live one", async () => {
    await render();
    const v1 = await screen.findByTestId("version-1");
    await userEvent.click(within(v1).getByRole("button", { name: "Changes" }));
    expect(await within(v1).findByText("Page 2")).toBeTruthy();
    expect(within(v1).getByText("Taken off the site")).toBeTruthy();
  });

  it("rolls back after showing what changes, and says the draft stays", async () => {
    api.on("POST", "/v1/site/rollback", { status: "rolled_back", liveVersion: 1 });
    const { store } = await render();
    const v1 = await screen.findByTestId("version-1");
    await userEvent.click(within(v1).getByRole("button", { name: "Roll back to this version" }));
    const dialog = await screen.findByRole("dialog", { name: "Roll back to version 1?" });
    expect(within(dialog).getByText(/The editor is not changed/)).toBeTruthy();
    expect(await within(dialog).findByText("Page 2")).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "Roll back" }));
    await screen.findByText(/Version 1 is live again/);
    expect(api.calls.find((c) => c.path === "/v1/site/rollback")!.body).toMatchObject({
      version: 1,
    });
    await waitFor(() => expect(store.site()?.liveVersion).toBe(1));
  });

  it("takes the site offline after a confirmation", async () => {
    api.on("POST", "/v1/site/unpublish", { status: "unpublished", liveVersion: null });
    const { store } = await render();
    await userEvent.click(await screen.findByRole("button", { name: "Take the website offline" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Take offline" }));
    await waitFor(() => expect(store.site()?.liveVersion).toBeNull());
  });

  it("lets a viewer read versions and their changes, without rollback or unpublish", async () => {
    await render("viewer");
    const v1 = await screen.findByTestId("version-1");
    expect(within(v1).queryByRole("button", { name: /Roll back/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Take the website offline" })).toBeNull();
    await userEvent.click(within(v1).getByRole("button", { name: "Changes" }));
    expect(await within(v1).findByText("Page 2")).toBeTruthy();
  });
});
