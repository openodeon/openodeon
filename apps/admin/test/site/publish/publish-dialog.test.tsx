/**
 * The publish dialog against a fake API: it sends pending edits first, shows each shape of
 * `site.diff` (changes, blockers, warnings, nothing to publish), publishes with the note, and says
 * what to do on each refusal (`invalid_blocks`, `compile_failed`, `version_mismatch`).
 */
import type { SiteDiff } from "@openodeon/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { SitePublishActions } from "../../../src/site/publish/actions.tsx";
import { block, FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";
import { diff, serve, type Served } from "./serve.ts";

const pages = [
  {
    id: "home",
    title: { en: "Home" },
    blocks: [block("hero", { heading: { en: "Hi" } }), block("faq1", {}, "faq@1")],
  },
  { id: "about", title: { en: "About us" }, blocks: [] },
];

let api: Served;
beforeEach(() => {
  api = serve();
});

async function open(d: SiteDiff, role = "owner") {
  api.on("GET", "/v1/site/diff", d);
  const { store, api: draft } = await fakeDraft(
    new FakeDraftApi({ site: { liveVersion: d.from, homePageId: "home" }, pages }),
  );
  renderSiteScreen(<SitePublishActions />, { store, role });
  await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
  const dialog = await screen.findByRole("dialog", { name: "Publish the website" });
  return { dialog, store, draft };
}

describe("the publish dialog", () => {
  it("sends pending edits before reading the diff", async () => {
    api.on("GET", "/v1/site/diff", diff());
    const { store, api: draft } = await fakeDraft(new FakeDraftApi({ pages }));
    store.apply({ kind: "page.update", pageId: "home", patch: { title: { en: "Start" } } });
    renderSiteScreen(<SitePublishActions />, { store });
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    await screen.findByText("Live now: version 1");
    expect(draft.sent.map((s) => s.edit.kind)).toEqual(["page.update"]);
    const diffs = api.calls.filter((c) => c.path === "/v1/site/diff");
    expect(diffs.length).toBeGreaterThan(0);
  });

  it("lists what goes live in words, with block names from the draft", async () => {
    const { dialog } = await open(
      diff({
        pages: {
          added: [{ id: "about", title: "About us" }],
          removed: [{ id: "old", title: "Old page" }],
          changed: [
            {
              id: "home",
              title: "Home",
              fields: ["title"],
              blocks: { added: ["faq1"], removed: ["gone"], changed: ["hero"], moved: [] },
            },
          ],
        },
        site: ["theme", "navigation"],
        slugs: [{ pageId: "home", locale: "en", from: "home", to: "start" }],
        strings: [{ catalog: "site", locale: "fr", messageId: "site.x" }],
      }),
    );
    const d = within(dialog);
    expect(d.getByText("New page")).toBeTruthy();
    expect(d.getByText("Old page")).toBeTruthy();
    expect(d.getByText("Blocks added: FAQ")).toBeTruthy();
    expect(d.getByText("Blocks changed: Hero")).toBeTruthy();
    expect(d.getByText("1 block removed")).toBeTruthy();
    expect(d.getByRole("link", { name: /Theme/ })).toBeTruthy();
    expect(d.getByRole("link", { name: /Menu/ })).toBeTruthy();
    expect(d.getByRole("link", { name: /Add a redirect/ })).toBeTruthy();
    expect(d.getByText(/French: 1 text changed/)).toBeTruthy();
    expect(d.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", false);
  });

  it("cannot publish with a blocker, and says where to fix it", async () => {
    const { dialog } = await open(diff({ blockers: ["home_page_missing"] }));
    const d = within(dialog);
    expect(d.getByRole("alert").textContent).toMatch(/no home page/);
    expect(d.getByRole("link", { name: /Choose the home page/ })).toBeTruthy();
    expect(d.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", true);
  });

  it("sends a home page left out of the publish to that page's publishing settings", async () => {
    api.on("GET", "/v1/site/diff", diff({ blockers: ["home_page_missing"] }));
    const { store } = await fakeDraft(
      new FakeDraftApi({
        site: { homePageId: "home" },
        pages: [{ id: "home", title: { en: "Welcome" }, status: "draft" }],
      }),
    );
    renderSiteScreen(<SitePublishActions />, { store });
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    const d = within(await screen.findByRole("dialog", { name: "Publish the website" }));
    expect((await d.findByRole("alert")).textContent).toMatch(
      /The home page, “Welcome”, is not part of the next publish/,
    );
    const fix = d.getByRole("link", { name: /Open its page settings/ });
    expect(fix.getAttribute("href")).toMatch(/\/site\/pages\/home#page-publishing$/);
    expect(d.queryByRole("link", { name: /Choose the home page/ })).toBeNull();
  });

  it("shows warnings, which do not stop a publish", async () => {
    api.on("GET", "/v1/forms", {
      items: [{ id: "f1", name: "Contact", status: "draft" }],
      nextCursor: null,
    });
    const { dialog } = await open(
      diff({
        warnings: {
          links: [{ target: "about", pageId: "home", blockId: "hero", path: "/link/pageId" }],
          forms: [{ formId: "f1", pageId: "home", blockId: "faq1" }],
          contrast: [{ text: "text", on: "background", ratio: 2.14 }],
          scheduled: [{ id: "about", title: "About us", publishedAt: "2027-06-01T10:00:00Z" }],
          translations: [{ locale: "fr", missing: 3, outdated: 1 }],
          privacy: true,
        },
      }),
    );
    const d = within(dialog);
    expect(d.getByText(/The consent banner links no privacy policy/)).toBeTruthy();
    expect(d.getByRole("link", { name: "Link the privacy policy" }).getAttribute("href")).toMatch(
      /\/site\/tracking$/,
    );
    expect(d.getByText(/1 link points to a page/)).toBeTruthy();
    expect(d.getByRole("link", { name: "Home › Hero, to About us" })).toBeTruthy();
    expect(await d.findByText("Contact, on Home › FAQ")).toBeTruthy();
    expect(d.getByText("Text on Background: contrast 2.1 to 1")).toBeTruthy();
    expect(d.getByText(/About us: from/)).toBeTruthy();
    const tr = d.getByTestId("diff-translations");
    expect(tr.textContent).toMatch(/French/);
    expect(tr.textContent).toMatch(/3 missing, 1 outdated/);
    expect(d.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", false);
  });

  it("says when there is nothing to publish", async () => {
    const { dialog } = await open(diff({ unchanged: true }));
    const d = within(dialog);
    expect(d.getByText(/Nothing changed since the live version/)).toBeTruthy();
    expect(d.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", true);
  });

  it("publishes with the note and reports the new version", async () => {
    api.on("POST", "/v1/site/publish", { status: "published", liveVersion: 2 });
    const { dialog, store } = await open(
      diff({ pages: { added: [{ id: "about", title: "About us" }], removed: [], changed: [] } }),
    );
    await userEvent.type(within(dialog).getByTestId("publish-note"), "Summer lineup");
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(await within(dialog).findByText("Version 2 is live.")).toBeTruthy();
    const call = api.calls.find((c) => c.path === "/v1/site/publish")!;
    expect(call.body).toMatchObject({ note: "Summer lineup" });
    // The header's badge reads the store: it follows at once.
    await waitFor(() => expect(store.site()?.liveVersion).toBe(2));
  });

  it("links each invalid block to the page editor", async () => {
    api.on("POST", "/v1/site/publish", {
      status: 422,
      code: "invalid_blocks",
      details: { pages: ["home"], blocks: ["hero"] },
    });
    const { dialog } = await open(diff());
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    const link = await within(dialog).findByRole("link", { name: "Home › Hero" });
    expect(link.getAttribute("href")).toMatch(/\/site\/pages\/home\?block=hero$/);
  });

  it("names the language that failed to build", async () => {
    api.on("POST", "/v1/site/publish", {
      status: 422,
      code: "compile_failed",
      details: { locale: "fr" },
    });
    const { dialog } = await open(diff());
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(await within(dialog).findByText(/could not be built in French/)).toBeTruthy();
  });

  it("reads the diff again when the draft changed meanwhile", async () => {
    api.on("POST", "/v1/site/publish", { status: 412, code: "version_mismatch" });
    const { dialog } = await open(diff());
    const before = api.calls.filter((c) => c.path === "/v1/site/diff").length;
    await userEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect(await within(dialog).findByText(/changed while you were reading/)).toBeTruthy();
    expect(api.calls.filter((c) => c.path === "/v1/site/diff").length).toBeGreaterThan(before);
  });
});

describe("the header's actions per role", () => {
  it("shows neither Publish nor Share preview to a viewer or a translator", async () => {
    for (const role of ["viewer", "translator"]) {
      api.on("GET", "/v1/site/diff", diff());
      const { store } = await fakeDraft(new FakeDraftApi({ pages }));
      const { unmount } = renderSiteScreen(<SitePublishActions />, { store, role });
      expect(await screen.findByRole("link", { name: /Versions/ })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Share preview/ })).toBeNull();
      unmount();
    }
  });

  it("shares a preview with the chosen expiry and moment, and explains a missing address", async () => {
    api.on("GET", "/v1/site/diff", diff());
    api.handle("POST", /\/site\/preview-links$/, ({ body }) =>
      (body as { expiresIn: number }).expiresIn === 3600
        ? {
            url: "https://fest.example.org/_/preview/tok/",
            token: "tok",
            expiresAt: "2027-01-01T01:00:00Z",
          }
        : { status: 409, code: "site_url_missing" },
    );
    const { store } = await fakeDraft(new FakeDraftApi({ pages }));
    renderSiteScreen(<SitePublishActions />, { store, role: "editor" });
    await userEvent.click(await screen.findByRole("button", { name: /Share preview/ }));
    const dialog = await screen.findByRole("dialog", { name: "Share a preview" });
    const d = within(dialog);
    await userEvent.click(d.getByRole("button", { name: "Create the link" }));
    expect(await d.findByText(/does not know the website's address/)).toBeTruthy();
    await userEvent.selectOptions(d.getByRole("combobox", { name: "Works for" }), "3600");
    await userEvent.selectOptions(d.getByRole("combobox", { name: "Show the site as" }), "before");
    await userEvent.click(d.getByRole("button", { name: "Create the link" }));
    const link = await d.findByTestId("preview-link");
    expect(link).toHaveProperty("value", "https://fest.example.org/_/preview/tok/?as=before");
    expect(d.getByText(/cannot be taken back/)).toBeTruthy();
  });
});
