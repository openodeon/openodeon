/**
 * The page editor's widgets: `link`, the list of objects, `query` and
 * `blocks`, through the inspector of a block that has them, and in a generic form.
 */
import type { StoredBlock } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { FieldDesc } from "../../../src/forms/describe.ts";
import { PageEditorScreen } from "../../../src/site/editor/page-editor.tsx";
import { BlocksWidget } from "../../../src/editor/widgets/blocks.tsx";
import { mockFetch, renderInApp } from "../../render.tsx";
import { FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

async function inspect(b: StoredBlock, pages: Record<string, unknown>[] = [], role = "editor") {
  const { api, store } = await fakeDraft(
    new FakeDraftApi({ pages: [{ id: "home", blocks: [b] }, ...pages] }),
  );
  renderSiteScreen(<PageEditorScreen pageId="home" />, { store, role });
  await userEvent.click(await screen.findByRole("treeitem"));
  const props = () => store.page("home")!.blocks![0]!.props;
  return { api, store, props };
}

describe("the link widget", () => {
  it("links to a page of the draft, marks a draft page, and keeps a half-made link out", async () => {
    const { props } = await inspect(
      { id: "b", type: "button@1", props: { link: { kind: "url", url: "https://a.example" } } },
      [
        {
          id: "9a9e0000-0000-4000-8000-000000000001",
          title: { en: "Info" },
          slug: { en: "info" },
          status: "draft",
        },
      ],
    );
    // The row says where the link leads now, and opens the picker on its kind.
    const row = screen.getByRole("button", { name: /a\.example.*Web address.*Change/ });
    await userEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Choose a link" });
    expect(within(dialog).getByRole("tab", { name: /Web address/ })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    // The website offers its pages, not the app's screens.
    expect(within(dialog).queryByRole("tab", { name: "Screen" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Page" }));
    // Not written until a page is chosen.
    expect(props().link).toEqual({ kind: "url", url: "https://a.example" });
    const info = within(dialog).getByRole("option", { name: /Info/ });
    expect(info.textContent).toContain("/info");
    expect(info.textContent).toContain("Not in the next publish");
    await userEvent.click(info);
    expect(props().link).toEqual({ kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /Info.*Page · \/info.*Change/ })).toBeTruthy();
    expect(screen.getByText(/not part of the next publish/)).toBeTruthy();
  });

  it("writes an address and its label in the content locale", async () => {
    const { props } = await inspect({ id: "h", type: "hero@1", props: {} });
    await userEvent.click(screen.getByRole("button", { name: /Choose a link/ }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a link" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Web address" }));
    // The field has the focus: an address typed without its scheme gets one, Enter gives the link.
    await userEvent.keyboard("tickets{Enter}");
    expect(within(dialog).getByRole("alert").textContent).toMatch(/not a web address/);
    expect(props().link).toBeUndefined();
    await userEvent.keyboard(".example{Enter}");
    expect(props().link).toEqual({ kind: "url", url: "https://tickets.example" });
    await userEvent.type(screen.getByRole("textbox", { name: /^Label/ }), "Tickets");
    expect(props().link).toEqual({
      kind: "url",
      url: "https://tickets.example",
      label: { en: "Tickets" },
    });
    // Another target keeps the label.
    await userEvent.click(screen.getByRole("button", { name: /tickets\.example.*Change/ }));
    await userEvent.click(await screen.findByRole("tab", { name: "Email address" }));
    await userEvent.keyboard("hello@t.example{Enter}");
    expect(props().link).toEqual({
      kind: "email",
      email: "hello@t.example",
      label: { en: "Tickets" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Remove the link" }));
    expect(props().link).toBeUndefined();
  });

  it("searches the list from the keyboard", async () => {
    const page = (n: number, title: string) => ({
      id: `9a9e0000-0000-4000-8000-00000000000${n}`,
      title: { en: title },
      slug: { en: title.toLowerCase() },
      status: "published",
    });
    const { props } = await inspect({ id: "h", type: "hero@1", props: {} }, [
      page(1, "Info"),
      page(2, "Tickets"),
      page(3, "Travel"),
    ]);
    await userEvent.click(screen.getByRole("button", { name: /Choose a link/ }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a link" });
    await userEvent.keyboard("zz");
    expect(within(dialog).getByText("Nothing matches “zz”.")).toBeTruthy();
    await userEvent.keyboard("{Backspace}{Backspace}t");
    expect(
      within(dialog)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Tickets/tickets", "Travel/travel"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(props().link).toEqual({ kind: "page", pageId: page(3, "Travel").id });
  });
});

describe("the list of objects", () => {
  it("adds items with an id, edits, reorders and removes them", async () => {
    const { props } = await inspect({
      id: "c",
      type: "cards@1",
      props: { items: [{ id: "one", heading: { en: "One" } }] },
    });
    const items = () => props().items as { id: string; heading?: Record<string, string> }[];
    await userEvent.click(screen.getByRole("button", { name: "Add an item" }));
    expect(items()).toHaveLength(2);
    expect(items()[1]!.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    const second = document.querySelector(`[data-list-item="${items()[1]!.id}"]`) as HTMLElement;
    await userEvent.type(within(second).getByRole("textbox", { name: /Heading/ }), "Two");
    expect(items()[1]!.heading).toEqual({ en: "Two" });
    await userEvent.click(screen.getByRole("button", { name: /Move up.*Two/ }));
    expect(items().map((i) => i.heading?.en)).toEqual(["Two", "One"]);
    await userEvent.click(screen.getByRole("button", { name: /Remove: One/ }));
    expect(items().map((i) => i.heading?.en)).toEqual(["Two"]);
  });
});

describe("the query widget", () => {
  it("offers the filters and sorts of its source only", async () => {
    const { props } = await inspect({
      id: "l",
      type: "lineup@1",
      props: { query: { source: "participants", sort: "rank" } },
    });
    expect(screen.getByText("Shows:", { exact: false })).toBeTruthy();
    // Participants filter by tag and rank; not by day or place.
    expect(screen.getByText("Tag")).toBeTruthy();
    expect(screen.getByText("Billing rank", { selector: "span" })).toBeTruthy();
    expect(screen.queryByText("Day")).toBeNull();
    // The filters are headed in plain words, and a picker is named by its label and its value.
    expect(screen.getByRole("group", { name: "Show only" })).toBeTruthy();
    // (A browser reads "Tag Any": the button names itself after its label. jsdom stops at it.)
    const tag = screen.getByRole("button", { name: /^Tag/ });
    expect(tag.textContent).toBe("Any");
    expect(screen.queryByRole("button", { name: "Any" })).toBeNull();
    const sort = screen.getByRole("combobox", { name: "Order" }) as HTMLSelectElement;
    expect([...sort.options].map((o) => o.value)).toEqual(["", "title", "position", "rank"]);
    expect(sort.options[0]!.textContent).toBe("No particular order");
    await userEvent.type(screen.getByRole("spinbutton", { name: "Billing rank" }), "1");
    await userEvent.type(screen.getByRole("spinbutton", { name: "At most" }), "8");
    expect(props().query).toEqual({
      source: "participants",
      sort: "rank",
      filter: { rank: 1 },
      limit: 8,
    });
    await userEvent.selectOptions(sort, "title");
    expect((props().query as { sort: string }).sort).toBe("title");
  });

  it("filters sessions by a day of the edition and by when", async () => {
    const { props } = await inspect({
      id: "s",
      type: "schedule@1",
      props: { query: { source: "sessions", sort: "start" } },
    });
    const day = screen.getByRole("combobox", { name: "Day" }) as HTMLSelectElement;
    expect([...day.options].map((o) => o.value)).toEqual([
      "",
      "2027-07-09",
      "2027-07-10",
      "2027-07-11",
    ]);
    await userEvent.selectOptions(day, "2027-07-10");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "When" }), "upcoming");
    await waitFor(() =>
      expect((props().query as { filter: unknown }).filter).toEqual({
        day: "2027-07-10",
        when: "upcoming",
      }),
    );
  });

  it("picks the custom collection and filters it by the properties its schema can match", async () => {
    const realFetch = globalThis.fetch;
    mockFetch({
      "/v1/collections": {
        items: [
          {
            id: "c1",
            key: "food-trucks",
            name: { en: "Food trucks" },
            jsonSchema: {
              type: "object",
              properties: {
                name: { type: "string", "x-odeon-role": "title" },
                menu: { type: "string", "x-odeon-translatable": true },
                vegetarian: { type: "boolean", title: "Vegetarian" },
                cuisine: {
                  type: "string",
                  title: "Cuisine",
                  enum: ["crepes", "pizza"],
                },
                photo: { type: "string", "x-odeon-ref": "media" },
              },
            },
          },
          {
            id: "c2",
            key: "exhibitors",
            name: { en: "Exhibitors" },
            jsonSchema: {},
          },
        ],
        nextCursor: null,
      },
    });
    try {
      const { props } = await inspect({
        id: "c",
        type: "collection@1",
        props: {
          query: {
            source: "custom",
            collection: "food-trucks",
            filter: { data: { stand: "A1" } },
          },
        },
      });
      const collection = (await screen.findByRole("combobox", {
        name: "Collection",
      })) as HTMLSelectElement;
      await waitFor(() => expect(collection.value).toBe("food-trucks"));
      // A yes or no, a choice and a text; not a translatable text or a picture.
      const vegetarian = await screen.findByRole("combobox", {
        name: "Vegetarian",
      });
      expect(screen.getByRole("combobox", { name: "Cuisine" })).toBeTruthy();
      expect(screen.getByRole("textbox", { name: "name" })).toBeTruthy();
      expect(screen.queryByText("menu")).toBeNull();
      expect(screen.queryByText("photo")).toBeNull();
      // A condition the schema does not offer stays, to be removed.
      expect(screen.getByText(/stand: "A1"/)).toBeTruthy();
      await userEvent.selectOptions(vegetarian, "true");
      expect((props().query as { filter: unknown }).filter).toEqual({
        data: { stand: "A1", vegetarian: true },
      });
      await userEvent.click(screen.getByRole("button", { name: "Remove the condition on stand" }));
      expect((props().query as { filter: unknown }).filter).toEqual({
        data: { vegetarian: true },
      });
      // Another collection starts without the filter of the first.
      await userEvent.selectOptions(collection, "Exhibitors");
      expect(props().query).toEqual({
        source: "custom",
        collection: "exhibitors",
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("a block's form", () => {
  it("opens with the style, and shows the fields the style draws", async () => {
    const { store } = await inspect({ id: "h", type: "hero@1", props: { heading: { en: "Hi" } } });
    const group = screen.getByRole("group", { name: "Style" });
    expect(within(group).getByRole("radio", { name: "Image" })).toHaveProperty("checked", true);
    expect(screen.getByText("Photo shade")).toBeTruthy();
    // The shade's four levels show at once; one that is not set is medium, what the hero draws.
    const shade = screen.getByRole("radiogroup", { name: "Photo shade" });
    expect(within(shade).getAllByRole("radio")).toHaveLength(4);
    expect(within(shade).getByRole("radio", { name: "Medium" })).toHaveProperty(
      "ariaChecked",
      "true",
    );
    await userEvent.click(within(shade).getByRole("radio", { name: "None" }));
    expect(store.page("home")!.blocks![0]!.props.shade).toBe("none");
    expect(screen.queryByText("Video", { selector: "label" })).toBeNull();
    // The style comes before the first field.
    const heading = screen.getByRole("textbox", { name: /Heading/ });
    expect(group.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(within(group).getByRole("radio", { name: "Text only" }));
    expect(store.page("home")!.blocks![0]!.variant).toBe("minimal");
    expect(screen.queryByText("Photo shade")).toBeNull();
    await userEvent.click(within(group).getByRole("radio", { name: "Video" }));
    expect(screen.getByText("Video", { selector: "label" })).toBeTruthy();
  });

  it("gives a countdown its date with the choice of counting down to one", async () => {
    const { props } = await inspect({
      id: "c",
      type: "countdown@1",
      props: { to: "editionStart" },
    });
    expect(screen.queryByText("Date and time")).toBeNull();
    const to = screen.getByRole("combobox", { name: /Counts down to/ });
    await userEvent.selectOptions(to, "custom");
    expect(props().to).toBe("custom");
    expect(props().at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(screen.getByText("Date and time")).toBeTruthy();
    await userEvent.selectOptions(to, "editionStart");
    expect(props()).toEqual({ to: "editionStart" });
  });
});

describe("the blocks widget", () => {
  it("counts the blocks and says where to edit them", () => {
    const field = {
      name: "blocks",
      kind: "blocks",
      label: { text: "Blocks" },
    } as unknown as FieldDesc;
    renderInApp(
      <BlocksWidget
        field={field}
        value={[{ id: "a", children: [{ id: "b" }] }, { id: "c" }]}
        onChange={() => {}}
        disabled={false}
        locale={null}
      />,
      { router: true },
    );
    return waitFor(() => expect(screen.getByText("3 blocks")).toBeTruthy());
  });
});

describe("roles", () => {
  it("shows the editor read-only to a viewer", async () => {
    await inspect({ id: "h", type: "hero@1", props: { heading: { en: "Hi" } } }, [], "viewer");
    expect(screen.getByRole("textbox", { name: /Heading/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("radio", { name: "Poster" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/can read the site but not change it/)).toBeTruthy();
  });

  it("lets a translator edit translatable values outside the default locale only", async () => {
    const { props } = await inspect(
      {
        id: "h",
        type: "hero@1",
        props: { heading: { en: "Hi" }, link: { kind: "url", url: "https://a.example" } },
      },
      [],
      "translator",
    );
    // The editor opened in French, the default locale shown as the source.
    expect((screen.getByRole("combobox", { name: "Language" }) as HTMLSelectElement).value).toBe(
      "fr",
    );
    const heading = screen.getByRole("textbox", { name: /Heading/ });
    expect(heading).toHaveProperty("disabled", false);
    // Where the link leads is not a translator's to change.
    expect(screen.getByRole("button", { name: /a\.example.*Web address/ })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.queryByRole("button", { name: "Remove the link" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Poster" })).toHaveProperty("disabled", true);
    await userEvent.type(heading, "Salut");
    await userEvent.type(screen.getByRole("textbox", { name: /^Label/ }), "Billets");
    expect(props().heading).toEqual({ en: "Hi", fr: "Salut" });
    expect(props().link).toEqual({
      kind: "url",
      url: "https://a.example",
      label: { fr: "Billets" },
    });
    // No structure: no add, move or delete.
    expect(screen.queryByRole("toolbar", { name: "Block commands" })).toBeNull();
    // Back in English, the text is read-only.
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Language" }), "en");
    expect(screen.getByRole("textbox", { name: /Heading/ })).toHaveProperty("disabled", true);
  });
});
