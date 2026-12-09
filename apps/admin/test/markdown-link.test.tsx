// "Insert link" in the markdown widget: the destinations a field is offered,
// what is written at the cursor, in a generic content form and in the page editor's inspector.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { FieldDesc } from "../src/forms/describe.ts";
import { FormEntity } from "../src/forms/widget.ts";
import { MarkdownWidget } from "../src/forms/widgets/basic.tsx";
import {
  insertMarkdownLink,
  markdownDestination,
  markdownLinkKinds,
} from "../src/forms/widgets/markdown-link.tsx";
import { PageEditorScreen } from "../src/site/editor/page-editor.tsx";
import { renderInApp } from "./render.tsx";
import { FakeDraftApi, fakeDraft, renderSiteScreen } from "./site/fakes.tsx";

const PERSON = "6f1c0000-0000-4000-8000-000000000001";
const PAGE = "9a9e0000-0000-4000-8000-000000000001";

describe("markdown link destinations", () => {
  it("offers content only where the website renders the text and an event is open", () => {
    expect(markdownLinkKinds({ hasEvent: true, entityName: "Article" })).toEqual([
      "page",
      "participant",
      "place",
      "article",
      "session",
      "activity",
      "url",
      "email",
      "phone",
    ]);
    expect(markdownLinkKinds({ hasEvent: true, entityName: null })[0]).toBe("page");
    // A block of an app screen offers no page of the website.
    expect(markdownLinkKinds({ hasEvent: true, entityName: null, surface: "app" })).not.toContain(
      "page",
    );
    // A form's settings are private: never on the site.
    expect(markdownLinkKinds({ hasEvent: true, entityName: "FormSettings" })).toEqual([
      "url",
      "email",
      "phone",
    ]);
    expect(markdownLinkKinds({ hasEvent: false, entityName: "Participant" })).toEqual([
      "url",
      "email",
      "phone",
    ]);
  });

  it("writes the destinations the renderer resolves", () => {
    expect(markdownDestination("page", PAGE)).toBe(`page:${PAGE}`);
    expect(markdownDestination("participant", PERSON)).toBe(`participant:${PERSON}`);
    expect(markdownDestination("url", "tickets.example/buy")).toBe("https://tickets.example/buy");
    expect(markdownDestination("url", "/fr/programme")).toBe("/fr/programme");
    expect(markdownDestination("url", "https://a.example/x (y)")).toBe("<https://a.example/x (y)>");
    expect(markdownDestination("email", "info@fest.example")).toBe("mailto:info@fest.example");
    expect(markdownDestination("phone", "+33 1 23 45 67 89")).toBe("tel:+33123456789");
    expect(markdownDestination("url", "  ")).toBeNull();
  });

  it("replaces the selection with the link and puts the caret after it", () => {
    expect(
      insertMarkdownLink("See the line-up today", { start: 8, end: 15 }, "line-up", `page:${PAGE}`),
    ).toEqual({
      value: `See the [line-up](page:${PAGE}) today`,
      caret: 8 + `[line-up](page:${PAGE})`.length,
    });
    expect(insertMarkdownLink("", { start: 0, end: 0 }, "a [b]", "https://x.example").value).toBe(
      "[a \\[b\\]](https://x.example)",
    );
  });
});

const BIO: FieldDesc = {
  name: "bio",
  kind: "markdown",
  label: { text: "Biography" },
  translatable: false,
  required: false,
  multiple: false,
};

function Bio({ initial, entity }: { initial: string; entity: string }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <FormEntity.Provider value={entity}>
      <MarkdownWidget field={BIO} value={value} onChange={setValue} disabled={false} locale="en" />
      <output data-testid="value">{String(value)}</output>
    </FormEntity.Provider>
  );
}

describe("insert link in a generic content form", () => {
  it("links the selected words to a participant found by search", async () => {
    globalThis.fetch = (async (input: string | URL) => {
      const url = new URL(String(input));
      const items = url.pathname.endsWith("/participants")
        ? [
            {
              id: PERSON,
              kind: "person",
              name: { en: "Alice Coltrane" },
              updatedAt: "2027-01-01T00:00:00Z",
              createdAt: "2027-01-01T00:00:00Z",
            },
          ]
        : [];
      return new Response(JSON.stringify({ items, nextCursor: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    renderInApp(<Bio initial="Played with Alice last year." entity="Participant" />);
    const area = screen.getByRole("textbox") as HTMLTextAreaElement;
    area.setSelectionRange(12, 17);
    await userEvent.click(screen.getByRole("button", { name: "Insert link" }));
    const dialog = await screen.findByRole("dialog", { name: "Insert a link" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Participant" }));
    // The selected words stay the link's text.
    await userEvent.click(await within(dialog).findByRole("option", { name: /Alice Coltrane/ }));
    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe(
        `Played with [Alice](participant:${PERSON}) last year.`,
      ),
    );
  });

  it("offers a private record's notes addresses only", async () => {
    renderInApp(<Bio initial="" entity="FormSettings" />);
    await userEvent.click(screen.getByRole("button", { name: "Insert link" }));
    const dialog = await screen.findByRole("dialog", { name: "Insert a link" });
    expect(
      within(dialog)
        .getAllByRole("tab")
        .map((o) => o.textContent),
    ).toEqual(["Web address", "Email address", "Phone number"]);
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Web address" }), "a.example");
    // No words selected: the address is the link's text.
    await userEvent.click(within(dialog).getByRole("button", { name: "Use this link" }));
    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe("[a.example](https://a.example)"),
    );
  });
});

describe("insert link in the page editor", () => {
  it("links to a page of the draft, its title as the text", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        pages: [
          {
            id: "home",
            blocks: [{ id: "t", type: "richText@1", props: { body: { en: "Read on. " } } }],
          },
          { id: PAGE, title: { en: "Practical info" }, slug: { en: "info" }, status: "published" },
        ],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store, role: "editor" });
    await userEvent.click(await screen.findByRole("treeitem"));
    const area = (await screen.findByRole("textbox", { name: /Text/ })) as HTMLTextAreaElement;
    area.setSelectionRange(9, 9);
    await userEvent.click(screen.getByRole("button", { name: "Insert link" }));
    const dialog = await screen.findByRole("dialog", { name: "Insert a link" });
    expect(within(dialog).getByRole("tab", { name: "Page" })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    await userEvent.click(within(dialog).getByRole("option", { name: /Practical info/ }));
    await waitFor(() =>
      expect(store.page("home")!.blocks![0]!.props.body).toEqual({
        en: `Read on. [Practical info](page:${PAGE})`,
      }),
    );
    // The page's title stands in for words of the writer's own: it is left selected.
    await waitFor(() => expect([area.selectionStart, area.selectionEnd]).toEqual([10, 24]));
  });
});
