// The second pass's widgets: media variant URLs, the media picker's upload, the audit summary,
// import target fields, and the translation view's unit editor with its bulk write.
import { Article, Partner } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Summary } from "../src/audit/audit.tsx";
import { describeEntity } from "../src/forms/describe.ts";
import { targetFields } from "../src/imports/fields.ts";
import { MediaWidget } from "../src/forms/widgets/relations.tsx";
import { MediaUsageList, pathLabel, usageHref } from "../src/media/usage.tsx";
import { ladder, previewSource, thumbSources, variantName } from "../src/media/variants.ts";
import { TranslationsPage } from "../src/routes/translations.tsx";
import { edition, event, mockFetch, renderInApp } from "./render.tsx";

describe("media variants", () => {
  it("builds variant URLs on the documented ladder", () => {
    expect(ladder(150)).toBe(160);
    expect(ladder(5000)).toBe(3840);
    expect(variantName(150, 150, true)).toBe("w160-h160-cover.webp");
    expect(variantName(1000)).toBe("w1024.webp");
    const m = { contentType: "image/png", url: "https://x.test/v1/media-files/o/m/sig" };
    // On the admin's own origin, whatever host the public URL names: the admin's policy allows no
    // other, and the admin is not always open at the server's public address.
    expect(thumbSources(m, 64)).toEqual({
      src: "/v1/media-files/o/m/sig/w64-h64-cover.webp",
      srcSet:
        "/v1/media-files/o/m/sig/w64-h64-cover.webp 1x, /v1/media-files/o/m/sig/w128-h128-cover.webp 2x",
    });
    expect(previewSource(m, 320)).toBe("/v1/media-files/o/m/sig/w640.webp");
    expect(thumbSources({ contentType: "application/pdf", url: "u" }, 64)).toBeNull();
    expect(thumbSources({ contentType: "image/png", fileId: "f" }, 64)).toEqual({
      src: "/v1/files/f",
    });
  });
});

describe("media usage", () => {
  const at = {
    orgSlug: "test",
    eventId: event.id,
    editionId: edition.id,
    base: `/o/test/e/fest/ed/${edition.id}`,
  };
  const u = (over: Record<string, unknown>) =>
    ({
      resource: "sessions",
      entityType: "session",
      id: "s1",
      label: "Opening",
      kind: "field",
      field: "imageId",
      fieldLabelId: "field.common.imageId.label",
      path: null,
      fieldTitle: null,
      locales: [],
      eventId: event.id,
      editionId: edition.id,
      collectionId: null,
      draft: false,
      ...over,
    }) as never;

  it("links to the editor in the open edition, elsewhere through /go", () => {
    expect(usageHref(u({}), at)).toBe(`${at.base}/c/sessions/s1`);
    expect(usageHref(u({ entityType: "participant", editionId: null, id: "p1" }), at)).toBe(
      `${at.base}/c/participants/p1`,
    );
    expect(
      usageHref(u({ entityType: "collection_item", editionId: null, collectionId: "c1" }), at),
    ).toBe(`${at.base}/collections/c1/items/s1`);
    expect(usageHref(u({ editionId: "other" }), at)).toBe("/o/test/go/session/s1");
    expect(usageHref(u({ eventId: "other", editionId: null }), at)).toBe("/o/test/go/session/s1");
    expect(usageHref(u({}), { ...at, editionId: null })).toBe("/o/test/go/session/s1");
  });

  it("reads custom item paths", () => {
    expect(pathLabel('$."booth"."pl\\"an"')).toBe('booth / pl"an');
    expect(pathLabel('$."gallery"[*]')).toBe("gallery");
  });

  it("lists the referring items with their kind, field and languages, and loads more", async () => {
    const calls = mockFetch({
      "/v1/media/m1/usage": {
        items: [
          u({}),
          u({
            resource: "participants",
            entityType: "participant",
            id: "p1",
            label: "Ada",
            kind: "markdown",
            field: "bio",
            fieldLabelId: null,
            locales: ["en", "fr"],
            editionId: null,
            draft: true,
          }),
          u({
            resource: "collection-items",
            entityType: "collection_item",
            id: "i1",
            label: null,
            kind: "collection",
            field: "data",
            fieldLabelId: null,
            path: '$."logo"',
            fieldTitle: "Logo",
            editionId: null,
            collectionId: "c1",
          }),
        ],
        nextCursor: "next",
      },
    });
    renderInApp(<MediaUsageList id="m1" pageSize={3} />, { router: true });
    const list = await screen.findByTestId("media-usage");
    expect(within(list).getByRole("link", { name: "Opening" }).getAttribute("href")).toBe(
      `${at.base}/c/sessions/s1`,
    );
    expect(list.textContent).toContain("Session");
    expect(list.textContent).toContain("Image");
    expect(list.textContent).toContain("bio, in the text (English and French)");
    expect(list.textContent).toContain("Draft");
    expect(within(list).getByRole("link", { name: "i1" })).toBeTruthy();
    expect(list.textContent).toContain("Logo");
    expect(calls[0]!.url).toContain("limit=3");
    expect(calls[0]!.url).toContain("locale=en");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("cursor=next"))).toBe(true));
  });
});

describe("media picker", () => {
  const field = { name: "imageId", kind: "media", label: { text: "Image" } } as never;
  it("offers an upload in place to roles that write media", async () => {
    mockFetch({ "/v1/media": { items: [], nextCursor: null } });
    renderInApp(
      <MediaWidget
        field={field}
        value={undefined}
        onChange={() => {}}
        disabled={false}
        locale={null}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Choose from the library" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Choose a file" })).toBeTruthy();
  });
  it("does not offer it to a viewer", async () => {
    mockFetch({ "/v1/media": { items: [], nextCursor: null } });
    renderInApp(
      <MediaWidget
        field={field}
        value={undefined}
        onChange={() => {}}
        disabled={false}
        locale={null}
      />,
      { role: "viewer" },
    );
    await userEvent.click(screen.getByRole("button", { name: "Choose from the library" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Choose a file" })).toBeNull();
  });
  it("says the size to give the image, under the field and where the file is chosen", async () => {
    mockFetch({ "/v1/media": { items: [], nextCursor: null } });
    const cover = describeEntity(Article.schema).find((f) => f.name === "coverId")!;
    const logo = describeEntity(Partner.schema).find((f) => f.name === "logoId")!;
    renderInApp(
      <>
        <MediaWidget
          field={cover}
          value={undefined}
          onChange={() => {}}
          disabled={false}
          locale={null}
        />
        <MediaWidget
          field={logo}
          value={undefined}
          onChange={() => {}}
          disabled={false}
          locale={null}
        />
      </>,
    );
    const [coverButton, logoButton] = screen.getAllByRole("button", {
      name: "Choose from the library",
    });
    expect(coverButton!.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Recommended size: 1920 × 1080 pixels")).toBeTruthy();
    // An image that keeps its proportions: the width alone.
    expect(screen.getByText("Recommended width: 800 pixels")).toBeTruthy();
    await userEvent.click(logoButton!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Recommended width: 800 pixels")).toBeTruthy();
  });
});

describe("audit log summary", () => {
  it("shows field changes with their labels, per language, and long texts by size", () => {
    renderInApp(
      <Summary
        entry={{
          entity: { type: "activity", id: "s", label: "x", exists: true, deleted: false },
          summary: {
            changes: {
              title: { from: { en: "Old", fr: "Vieux" }, to: { en: "New", fr: "Vieux" } },
              description: {
                from: { en: { bytes: 4000, sha256: "a" } },
                to: { en: { bytes: 5000, sha256: "b" } },
              },
            },
            via: "deleteUnused",
          },
        }}
      />,
    );
    expect(screen.getByText("Title")).toBeTruthy();
    expect(screen.getByText("Old")).toBeTruthy();
    expect(screen.getByText("New")).toBeTruthy();
    // The unchanged French title is not listed.
    expect(screen.queryByText("Vieux")).toBeNull();
    expect(screen.getAllByText(/long text changed/)).toHaveLength(2);
    expect(screen.getByText("deleteUnused")).toBeTruthy();
  });

  const place = "84ec01bf-0000-4000-8000-000000000001";
  const oldPlace = "5d0c2a11-0000-4000-8000-000000000002";
  const category = "7bbe9c00-0000-4000-8000-000000000003";
  const session = { type: "session", id: "s", label: "x", exists: true, deleted: false };

  it("names what ids point at, a deleted item included, and shows times in the edition's zone", async () => {
    const asked: string[] = [];
    globalThis.fetch = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      const reply = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      // The edition's places are in the lookup; the category is another edition's, read by itself.
      if (url.pathname === "/v1/places")
        return reply({ items: [{ id: place, name: { en: "Main stage" } }], nextCursor: null });
      if (url.pathname === `/v1/categories/${category}`)
        return reply({ id: category, name: { fr: "Scène jazz" } });
      // The old place is deleted: the log still has its name.
      if (url.pathname === `/v1/places/${oldPlace}`)
        return reply({ error: { code: "not_found" } }, 404);
      if (url.pathname === "/v1/audit" && url.searchParams.get("entityId") === oldPlace)
        return reply({
          items: [{ entity: { type: "place", id: oldPlace, label: "Old barn", deleted: true } }],
          nextCursor: null,
        });
      return reply({ items: [], nextCursor: null });
    }) as typeof fetch;
    const { container } = renderInApp(
      <Summary
        entry={{
          entity: session,
          summary: {
            changes: {
              placeId: { from: oldPlace, to: place },
              categoryId: { to: category },
              startsAt: { to: "2026-11-11T15:30:00.000Z" },
              availability: { from: "onSale", to: "soldOut" },
            },
          },
        }}
      />,
    );
    expect(await screen.findByText("Main stage")).toBeTruthy();
    expect(await screen.findByText("Scène jazz")).toBeTruthy();
    expect(await screen.findByText("Old barn (deleted)")).toBeTruthy();
    // 15:30 UTC is 16:30 in Paris.
    expect(screen.getByText(/Nov 11, 2026, 4:30/)).toBeTruthy();
    expect(screen.getByText("Sold out")).toBeTruthy();
    expect(container.textContent).not.toMatch(/84ec01bf|7bbe9c00|5d0c2a11|T15:30/);
    // One request per id, however often the page shows it.
    expect(asked.filter((p) => p === `/v1/categories/${category}`)).toHaveLength(1);
  });

  it("reads structured values as text and a scheduled publication as one fact", () => {
    mockFetch({});
    const { container } = renderInApp(
      <>
        <Summary
          entry={{
            entity: { ...session, type: "event" },
            summary: {
              changes: {
                locales: {
                  from: { defaultLocale: "en", enabledLocales: ["en"] },
                  to: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
                },
              },
            },
          }}
        />
        <Summary
          entry={{
            entity: session,
            createdAt: "2026-11-12T10:00:00.000000Z",
            summary: {
              changes: {
                status: { from: "draft", to: "published" },
                publishedAt: { to: "2026-11-20T08:00:00Z" },
                links: { to: { en: [{ kind: "tickets", url: "https://t.test/", label: "Buy" }] } },
              },
            },
          }}
        />
        <Summary
          entry={{
            entity: { ...session, type: "collection_item" },
            summary: { changes: { data: { to: { stock: 3, sizes: ["S", "M"] } } } },
          }}
        />
      </>,
    );
    // Only the list of languages changed; the default language is not repeated.
    expect(container.textContent).toContain("English, French");
    expect(screen.queryByText("Default language")).toBeNull();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText(/^Scheduled for Nov 20, 2026, 9:00/)).toBeTruthy();
    expect(screen.queryByText("Publish at")).toBeNull();
    expect(screen.queryByText("Published")).toBeNull();
    expect(screen.getByText("Tickets")).toBeTruthy();
    expect(screen.getByText("https://t.test/")).toBeTruthy();
    expect(screen.getByText("stock")).toBeTruthy();
    expect(container.textContent).toContain("S, M");
    expect(container.textContent).not.toMatch(/[{}[\]"]/);
  });
});

describe("import targets", () => {
  it("lists an entity's fields without id, owner and publication, plus the virtual ones", () => {
    const names = targetFields("participants").map((f) => f.name);
    expect(names).toContain("name");
    expect(names).toContain("rank");
    expect(names).not.toContain("id");
    expect(names).not.toContain("status");
    const name = targetFields("participants").find((f) => f.name === "name")!;
    expect(name).toMatchObject({ type: "translatable", required: true });
    expect(targetFields("sessions").map((f) => f.name)).toEqual(
      expect.arrayContaining(["date", "startTime", "endTime", "tagIds"]),
    );
  });
});

describe("translation view", () => {
  const unit = {
    id: "participant:p1:bio",
    entityType: "participant",
    entityId: "p1",
    field: "bio",
    sourceLocale: "en",
    locale: "fr",
    state: "outdated",
    source: "Jazz from the Carla Quartet",
    sourceHash: "h1",
    target: "Jazz du Carla Quartet",
    context: {
      entityLabel: "Carla",
      fieldLabelId: "field.participant.bio.label",
      fieldTitle: null,
      kind: "text",
      maxBytes: 65536,
      maxLength: 30,
    },
    glossary: [{ id: "g", term: "Quartet", rule: "keep" }],
  };
  function mock() {
    const writes: unknown[] = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      let body: unknown = { items: [], nextCursor: null };
      if (path === "/v1/translations/progress")
        body = {
          sourceLocale: "en",
          locales: [
            {
              locale: "fr",
              counts: { total: 2, missing: 0, outdated: 1, current: 1 },
              entityTypes: {},
            },
          ],
        };
      if (path === "/v1/translations/units" && init?.method === "POST") {
        writes.push(JSON.parse(String(init.body)));
        body = { results: [{ id: unit.id, result: "confirmed" }] };
      } else if (path === "/v1/translations/units") body = { items: [unit], nextCursor: null };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return writes;
  }

  it("marks glossary terms, counts characters, and confirms an outdated unit", async () => {
    const writes = mock();
    renderInApp(<TranslationsPage />, { router: true });
    const mark = await screen.findByText("Quartet", { selector: "mark" });
    expect(mark.getAttribute("data-rule")).toBe("keep");
    expect(screen.getByText("21/30")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Still correct" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      locale: "fr",
      units: [{ id: unit.id, target: "Jazz du Carla Quartet", sourceHash: "h1" }],
    });
    expect(await screen.findByText("Marked up to date.")).toBeTruthy();
  });

  it("groups the app's units by name, screen and navigation, with links into the editors", async () => {
    const appUnit = (field: string, source: string, entityType = "app") => ({
      ...unit,
      id: `${entityType}:a1:${field}`,
      entityType,
      entityId: "a1",
      field,
      state: "missing",
      source,
      target: null,
      context: { ...unit.context, entityLabel: null, fieldLabelId: null, maxLength: null },
      glossary: [],
    });
    mockFetch({
      "/v1/translations/progress": { sourceLocale: "en", locales: [] },
      "/v1/translations/units": {
        items: [
          appUnit("name", "Fest"),
          appUnit("screens:home:title", "Home"),
          appUnit("screens:home:blocks:h1:heading", "Hi"),
          appUnit("tabs:t1:label", "Start"),
          appUnit("maintenance:message", "Back soon.", "app_controls"),
        ],
        nextCursor: null,
      },
      "/v1/app": {
        id: "a1",
        screens: [
          {
            id: "home",
            title: { en: "Home" },
            blocks: [{ id: "h1", type: "hero@1", props: {} }],
          },
        ],
        tabs: [{ id: "t1", screenId: "home", icon: "home" }],
        more: [],
      },
    });
    renderInApp(<TranslationsPage />, { router: true });
    await waitFor(() =>
      expect(screen.getByText("Screen “Home”", { selector: "bdi" })).toBeTruthy(),
    );
    const groups = [...document.querySelectorAll("[data-unit-group]")].map((g) => g.textContent);
    expect(groups).toEqual(["App name", "Screen “Home”", "Navigation"]);
    expect(screen.getByRole("link", { name: "App" }).getAttribute("href")).toMatch(
      /\/app\/screens$/,
    );
    expect(screen.getByRole("link", { name: "Maintenance message" }).getAttribute("href")).toMatch(
      /\/app\/operations$/,
    );
    const block = screen.getByRole("link", { name: /^Open Hero › .* in the editor$/ });
    expect(block.getAttribute("href")).toMatch(/\/app\/screens\?screen=home&block=h1&locale=fr$/);
    expect(screen.getByText(/Tab “Home”/)).toBeTruthy();
  });

  it("is read-only for a viewer", async () => {
    mock();
    renderInApp(<TranslationsPage />, { router: true, role: "viewer" });
    expect(
      await screen.findByText("Your role can see translations but not change them."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
