import { fixtureForm, fixturePages, linkListBlock, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock, routeFeeds } from "../../src/index.ts";
import { fixtureContext, goldenBlock } from "../harness.ts";

goldenBlock("linkList");

const HOME = fixturePages[0]!.id;
const LEGAL = fixturePages[1]!.id;
const PLACE = "91ace000-0000-4000-8000-000000000003";
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

const linkList = (props: Record<string, unknown>, variant?: string): BlockJson =>
  ({ id: "l", type: linkListBlock.type, variant, props }) as BlockJson;
const items = [
  { id: "a", link: { kind: "page", pageId: LEGAL } },
  { id: "b", link: { kind: "entity", entity: "place", id: PLACE, label: "The main stage" } },
  { id: "c", link: { kind: "phone", phone: "+33 1 23 45 67 89" } },
  { id: "d", link: { kind: "url", url: "https://tickets.example/", label: "Tickets" } },
  { id: "e", link: { kind: "email", email: "hello@festival.example" } },
];

describe("linkList@1", () => {
  it("lists links as lines, labelled by the link or by its target", () => {
    const html = renderBlock(fixtureContext(), linkList({ heading: "Practical", items }));
    expect(html).toMatch(/^<section data-block-id="l" class="band linklist linklist-list">/);
    expect(html).toContain('<h2 class="block-heading">Practical</h2>');
    expect(html).toContain('<li><a href="/legal">Legal notice</a></li>');
    expect(html).toContain('<li><a href="tel:+33123456789">+33 1 23 45 67 89</a></li>');
    expect(html).toContain(
      '<li><a href="https://tickets.example/" rel="noopener">Tickets</a></li>',
    );
    expect(html).toContain(
      '<li><a href="mailto:hello@festival.example">hello@festival.example</a></li>',
    );
  });

  it("leaves out a link that does not resolve: a place without detail pages, a draft page", () => {
    const html = renderBlock(fixtureContext(), linkList({ items }));
    expect(html).not.toContain("The main stage");
    expect(count(html, /<li>/g)).toBe(4);
    const withPlaces = fixtureContext("en", {
      change: (s) => (s.site!.detailPages = { places: HOME }),
    });
    expect(renderBlock(withPlaces, linkList({ items }))).toContain(">The main stage</a>");
    const draft = fixtureContext("en", { change: (s) => (s.pages![1]!.draft = true) });
    const without = renderBlock(draft, linkList({ items }));
    expect(without).not.toContain("Legal notice");
    expect(count(without, /<li>/g)).toBe(3);
  });

  it("renders nothing when no link is left, the heading included", () => {
    const draft = fixtureContext("en", { change: (s) => (s.pages![1]!.draft = true) });
    expect(renderBlock(draft, linkList({ heading: "Practical", items: items.slice(0, 2) }))).toBe(
      "",
    );
    expect(renderBlock(fixtureContext(), linkList({ heading: "Practical", items: [] }))).toBe("");
    expect(renderBlock(fixtureContext(), linkList({ heading: "Practical" }))).toBe("");
  });

  it("leads a form link to the form's own page, under the locale's prefix", () => {
    const form = [{ id: "f", link: { kind: "form", formId: fixtureForm.id } }];
    const html = renderBlock(fixtureContext(), linkList({ items: form }));
    // Without a label or a title of the form's own, the link says the event's name.
    expect(html).toContain('<li><a href="/form/contact">Demo Festival</a></li>');
    const fr = renderBlock(
      fixtureContext("fr"),
      linkList({ items: [{ id: "f", link: { ...form[0]!.link, label: "Écrire" } }] }),
    );
    expect(fr).toContain('<li><a href="/fr/form/contact">Écrire</a></li>');
  });

  it("leaves out a form link to a form that is not public: not in the forms feed", () => {
    // The feed holds public forms only, so a draft, a scheduled or a deleted form is not in it.
    const hidden = "f0a00000-0000-4000-8000-0000000000ff";
    const html = renderBlock(
      fixtureContext(),
      linkList({
        heading: "Practical",
        items: [{ id: "f", link: { kind: "form", formId: hidden, label: "Contest" } }],
      }),
    );
    expect(html).toBe("");
  });

  it("asks for the forms feed when the site or the page holds a form link", () => {
    const link = { kind: "form", formId: fixtureForm.id };
    const ctx = fixtureContext("en", {
      change: (s) => {
        s.site!.headerButton = link as never;
      },
    });
    expect(routeFeeds(ctx.snapshot, "/legal")).toContain("forms");
    expect(routeFeeds(fixtureContext().snapshot, "/legal")).not.toContain("forms");
  });

  it("shows the links as buttons", () => {
    const html = renderBlock(fixtureContext(), linkList({ items }, "buttons"));
    expect(html).toContain('class="band linklist linklist-buttons"');
    expect(count(html, /<a class="cta cta-secondary"/g)).toBe(4);
  });
});
