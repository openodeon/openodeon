/**
 * The block picker and the pages list.
 */
import { blockRegistry, type StoredBlock } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { catalogBlocks, needsChoice, newBlockOf, starterKey } from "../../../src/editor/catalog.ts";
import { PageEditorScreen } from "../../../src/site/editor/page-editor.tsx";
import { PagesScreen } from "../../../src/site/editor/pages.tsx";
import { mockFetch } from "../../render.tsx";
import { block, FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("new blocks", () => {
  const starter = {
    locale: "fr",
    pageId: "0b5e1e00-0000-4000-8000-000000000001",
    text: (field: string) => (starterKey(field) ? `[${starterKey(field)}]` : null),
  };
  it("start from the definition's defaults, valid, without references, with new ids", () => {
    for (const d of catalogBlocks()) {
      if (d.name === "form") continue;
      const chosen =
        needsChoice(d.type) === "url"
          ? { url: "https://video.test/x" }
          : needsChoice(d.type) === "collection"
            ? { query: { source: "custom", collection: "exhibitors" } }
            : {};
      for (const v of d.variants) {
        for (const b of [newBlockOf(d.type, v, chosen, starter)]) {
          const ok = blockRegistry.storedBlockSchema().safeParse(b).success;
          expect(ok, `${d.type} ${v}`).toBe(true);
          expect(b.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
          expect(b.id.startsWith("fx-")).toBe(false);
          const json = JSON.stringify(b);
          expect(json).not.toMatch(/3ed1a000|9a9e0000|91ace000/);
          // No demo festival: its texts, its addresses, its languages.
          expect(json, `${d.type} ${v}`).not.toMatch(/\.example|Demo|"en":/);
          expect(b.variant ?? d.defaultVariant).toBe(v);
        }
      }
    }
    // Texts are the starter's, in its locale; a link the block needs leads to the page edited.
    const hero = newBlockOf("hero@1", "image", {}, starter);
    expect(hero.props.heading).toEqual({ fr: "[heading]" });
    expect(hero.props.link).toBeUndefined();
    const button = newBlockOf("button@1", "primary", {}, starter);
    expect(button.props.link).toEqual({
      kind: "page",
      pageId: "0b5e1e00-0000-4000-8000-000000000001",
    });
    expect(() => newBlockOf("video@1", "embed")).toThrow();
    // On a page the picker asks for nothing more: the button leads to that page.
    expect(needsChoice("button@1", starter.pageId)).toBeNull();
    // Nor on an app screen, where it leads to that screen.
    expect(needsChoice("button@1", "home")).toBeNull();
    expect(
      newBlockOf("button@1", undefined, {}, { ...starter, pageId: undefined, screenId: "home" })
        .props.link,
    ).toEqual({ kind: "screen", screenId: "home" });
    // With neither, it asks for the button's address.
    expect(needsChoice("button@1")).toBe("link");
    expect(needsChoice("hero@1")).toBeNull();
    const link = { kind: "url", url: "https://tickets.test/" };
    expect(
      newBlockOf("button@1", "primary", { link }, { ...starter, pageId: undefined }).props,
    ).toEqual({ link });
    const form = newBlockOf("form@1", "card", { formId: "f0a00000-0000-4000-8000-000000000009" });
    expect(form.props.formId).toBe("f0a00000-0000-4000-8000-000000000009");
  });
});

describe("the block picker", () => {
  async function editor(blocks: StoredBlock[]) {
    const { store } = await fakeDraft(new FakeDraftApi({ pages: [{ id: "home", blocks }] }));
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store, role: "editor" });
    await screen.findByRole("region", { name: "Blocks of the page" });
    return { store, ids: () => store.page("home")!.blocks!.map((b) => b.type) };
  }

  it("searches, picks a variant and adds after the selected block", async () => {
    const { store, ids } = await editor([block("a"), block("b")]);
    await clickOn('[data-block-row="a"]');
    await userEvent.click(screen.getByRole("button", { name: "Add a block" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a block" });
    await userEvent.type(within(dialog).getByRole("searchbox"), "artists");
    expect(within(dialog).getAllByRole("radio")).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole("radio", { name: /Lineup/ }));
    await userEvent.click(within(dialog).getByRole("radio", { name: "List" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(ids()).toEqual(["hero@1", "lineup@1", "hero@1"]);
    const added = store.page("home")!.blocks![1]!;
    expect(added.variant).toBe("list");
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("data-block-row")).toBe(added.id),
    );
    expect(screen.getAllByRole("status").some((s) => s.textContent === "Lineup added.")).toBe(true);
  });

  it("offers no section inside a section", async () => {
    await editor([{ id: "s", type: "section@1", props: {} }]);
    await userEvent.click(screen.getByRole("button", { name: "Add a block inside" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a block to the section" });
    expect(within(dialog).queryByRole("radio", { name: /^Section/ })).toBeNull();
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Text/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
  });

  it("asks for the form of a form block", async () => {
    mockFetch({
      "/v1/forms": {
        items: [{ id: "f0a00000-0000-4000-8000-000000000009", name: "Contact" }],
        nextCursor: null,
      },
    });
    const { store } = await editor([]);
    await userEvent.click(screen.getAllByRole("button", { name: "Add a block" })[0]!);
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Form/ }));
    const add = within(dialog).getByRole("button", { name: "Add" });
    expect(add).toHaveProperty("disabled", true);
    await userEvent.selectOptions(
      await within(dialog).findByRole("combobox", { name: "Form" }),
      "Contact",
    );
    await userEvent.click(add);
    expect(store.page("home")!.blocks![0]!.props.formId).toBe(
      "f0a00000-0000-4000-8000-000000000009",
    );
  });

  it("points a collection block at the event's first collection, or at the one chosen", async () => {
    mockFetch({
      "/v1/collections": {
        items: [
          { id: "c1", key: "exhibitors", name: { en: "Exhibitors" } },
          { id: "c2", key: "food-trucks", name: { en: "Food trucks" } },
        ],
        nextCursor: null,
      },
    });
    const { store } = await editor([]);
    await userEvent.click(screen.getAllByRole("button", { name: "Add a block" })[0]!);
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Collection/ }));
    const select = (await within(dialog).findByRole("combobox", {
      name: "Collection",
    })) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("exhibitors"));
    await userEvent.selectOptions(select, "Food trucks");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(store.page("home")!.blocks![0]!.props.query).toEqual({
      source: "custom",
      collection: "food-trucks",
      sort: "position",
    });
  });

  it("says so and adds no collection block when the event has no collection", async () => {
    mockFetch({ "/v1/collections": { items: [], nextCursor: null } });
    await editor([]);
    await userEvent.click(screen.getAllByRole("button", { name: "Add a block" })[0]!);
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: /^Collection/ }));
    expect(await within(dialog).findByText(/no custom collections yet/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Add" })).toHaveProperty("disabled", true);
  });
});

async function clickOn(selector: string) {
  await userEvent.click(document.querySelector<HTMLElement>(selector)!);
}

describe("the pages list", () => {
  it("lists the pages in order with their status and the home page", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        site: { homePageId: "b" },
        pages: [
          { id: "a", title: { en: "About" }, status: "draft" },
          { id: "b", title: { en: "Home" } },
          { id: "c", title: { en: "Later" }, publishedAt: "2999-01-01T00:00:00Z" },
        ],
      }),
    );
    renderSiteScreen(<PagesScreen />, { store, role: "editor" });
    const rows = within(await screen.findByRole("region", { name: "Pages" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((r) => within(r).getAllByRole("link")[0]!.textContent)).toEqual([
      "About",
      "Home",
      "Later",
    ]);
    expect(within(rows[0]!).getByText("Not in the next publish")).toBeTruthy();
    expect(within(rows[1]!).getByText("Home page")).toBeTruthy();
    expect(within(rows[1]!).getByText("In the next publish")).toBeTruthy();
    expect(within(rows[2]!).getByText(/From/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Drag.*About/ })).toBeTruthy();
  });

  it("creates a page from a starting point and makes it the draft's", async () => {
    const created: unknown[] = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/pages" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        created.push(body);
        return Response.json(
          { ...body, id: "new", updatedAt: "2027-02-01T00:00:00Z" },
          { status: 201 },
        );
      }
      return Response.json({ items: [], nextCursor: null });
    }) as typeof fetch;
    const { store } = await fakeDraft(
      new FakeDraftApi({ site: { homePageId: "a" }, pages: [{ id: "a" }] }),
    );
    renderSiteScreen(<PagesScreen />, { store, role: "editor" });
    await userEvent.click(await screen.findByRole("button", { name: "New page" }));
    const dialog = await screen.findByRole("dialog", { name: "New page" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Title" }), "Getting thére");
    expect(within(dialog).getByRole("textbox", { name: /Address/ })).toHaveProperty(
      "value",
      "getting-there",
    );
    await userEvent.click(within(dialog).getByRole("radio", { name: /Program/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create the page" }));
    await waitFor(() => expect(store.page("new")).not.toBeNull());
    const body = created[0] as {
      blocks: StoredBlock[];
      slug: unknown;
      status: string;
      position: number;
    };
    expect(body.slug).toEqual({ en: "getting-there" });
    // The site was never published: the page is part of its first publish.
    expect(body.status).toBe("published");
    expect(body.position).toBe(1);
    expect(body.blocks.map((b) => b.type)).toEqual(["hero@1", "lineup@1", "schedule@1"]);
  });

  it("leaves a page created on a live site out of the next publish", async () => {
    const created: { status?: string }[] = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/pages" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        created.push(body);
        return Response.json(
          { ...body, id: "new", updatedAt: "2027-02-01T00:00:00Z" },
          { status: 201 },
        );
      }
      return Response.json({ items: [], nextCursor: null });
    }) as typeof fetch;
    const { store } = await fakeDraft(
      new FakeDraftApi({ site: { homePageId: "a", liveVersion: 3 }, pages: [{ id: "a" }] }),
    );
    renderSiteScreen(<PagesScreen />, { store, role: "editor" });
    await userEvent.click(await screen.findByRole("button", { name: "New page" }));
    const dialog = await screen.findByRole("dialog", { name: "New page" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Title" }), "Tickets");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create the page" }));
    await waitFor(() => expect(store.page("new")).not.toBeNull());
    expect(created[0]!.status).toBe("draft");
  });

  it("shows a viewer the pages without commands", async () => {
    const { store } = await fakeDraft(new FakeDraftApi({ pages: [{ id: "a" }] }));
    renderSiteScreen(<PagesScreen />, { store, role: "viewer" });
    await screen.findAllByRole("listitem");
    expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Drag/ })).toBeNull();
  });
});
