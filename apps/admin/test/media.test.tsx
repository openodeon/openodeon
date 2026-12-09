// The media library's names, sizes and upload errors, and the media picker's list: newest first,
// searched on the server, all of the organization's or what the open event uses.
import { createI18n } from "@openodeon/i18n";
import { OdeonApiError } from "@openodeon/sdk";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { itemLabel } from "../src/content/context.tsx";
import { MediaWidget } from "../src/forms/widgets/relations.tsx";
import { uploadErrorMessage } from "../src/i18n/errors.ts";
import { formatter } from "../src/i18n/format.ts";
import { fileDescription, matchesType, typeName } from "../src/media/label.ts";
import { forgetAdded, missingAlt, noteAdded, storedScope } from "../src/media/scope.tsx";
import { event, org, renderInApp } from "./render.tsx";

const t = createI18n("admin", "en").t;
const f = formatter("en");
const stamp = { updatedAt: "2027-01-01T00:00:00Z", createdAt: "2027-01-01T00:00:00Z" };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const png = { id: id(1), contentType: "image/png", size: 802, width: 640, height: 480, ...stamp };
const pdf = { id: id(2), contentType: "application/pdf", size: 4096, ...stamp };

describe("media names", () => {
  it("names the file type as people know it", () => {
    expect(typeName("image/png")).toBe("PNG");
    expect(typeName("image/svg+xml")).toBe("SVG");
    expect(typeName("application/pdf")).toBe("PDF");
    expect(typeName(undefined)).toBe("");
  });
  it("describes a file by its type and dimensions", () => {
    expect(fileDescription(png)).toBe("PNG · 640 × 480 px");
    expect(fileDescription(pdf)).toBe("PDF");
  });
  it("names an item by its alternative text, else its credit, else what the file is", () => {
    const alt = { ...png, alt: { fr: "Scène", en: "Stage" }, credit: { en: "Ana" } };
    expect(itemLabel("media", alt as never, ["en", "fr"])).toBe("Stage");
    expect(itemLabel("media", { ...png, credit: { en: "Ana" } } as never, ["en"])).toBe("Ana");
    expect(itemLabel("media", png as never, ["en"])).toBe("PNG · 640 × 480 px");
    expect(itemLabel("media", { id: id(3), ...stamp } as never, ["en"])).toBe(id(3));
  });
  it("filters by type", () => {
    expect([png, pdf].filter((m) => matchesType(m, "images"))).toEqual([png]);
    expect([png, pdf].filter((m) => matchesType(m, "documents"))).toEqual([pdf]);
    expect([png, pdf].filter((m) => matchesType(m, ""))).toEqual([png, pdf]);
  });
});

describe("file sizes", () => {
  it("writes bytes in full and larger units short", () => {
    expect(f.bytes(1)).toBe("1 byte");
    expect(f.bytes(802)).toBe("802 bytes");
    expect(f.bytes(2048)).toBe("2 kB");
    expect(f.bytes(50 * 1024 * 1024)).toBe("50 MB");
  });
});

describe("upload errors", () => {
  const error = (code: string, details: Record<string, unknown> = {}) =>
    new OdeonApiError({
      status: 413,
      body: { error: { code, ...details } },
      method: "POST",
      url: "/v1/media/upload",
    });
  it("names the size limit when the server tells it", () => {
    expect(uploadErrorMessage(t, f.bytes, error("payload_too_large", { max: 52428800 }))).toBe(
      "The file is larger than 50 MB, the most this server accepts.",
    );
  });
  it("speaks of the file when the server does not tell the limit", () => {
    expect(uploadErrorMessage(t, f.bytes, error("payload_too_large"))).toBe(
      "The file is larger than the server accepts.",
    );
  });
  it("leaves other errors to the general messages", () => {
    expect(uploadErrorMessage(t, f.bytes, error("empty_file"))).toBe("The file is empty.");
  });
});

describe("media picker list", () => {
  const field = { name: "imageId", kind: "media", label: { text: "Image" } } as never;
  /** Answers media lists and records each list's query. */
  function serve() {
    const queries: URLSearchParams[] = [];
    globalThis.fetch = (async (input: string | URL) => {
      const url = new URL(String(input));
      queries.push(url.searchParams);
      const q = url.searchParams.get("q");
      const items = q ? [{ ...png, alt: { en: "Poster for the lake" } }] : [png, pdf];
      return new Response(JSON.stringify({ items, nextCursor: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return queries;
  }
  const open = async () => {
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
    return screen.findByRole("dialog");
  };

  it("lists the library newest first, unnamed files by what they are", async () => {
    const queries = serve();
    const dialog = await open();
    expect(await within(dialog).findByText("PNG · 640 × 480 px")).toBeTruthy();
    expect(within(dialog).getByText("PDF")).toBeTruthy();
    expect(queries.some((q) => q.get("sort") === "-createdAt")).toBe(true);
  });
  it("searches on the server and filters by type", async () => {
    const queries = serve();
    const dialog = await open();
    await within(dialog).findByText("PDF");
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Type" }), "images");
    expect(within(dialog).queryByText("PDF")).toBeNull();
    await userEvent.type(within(dialog).getByRole("searchbox"), "poster");
    expect(await within(dialog).findByText("Poster for the lake")).toBeTruthy();
    await waitFor(() => expect(queries.some((q) => q.get("q") === "poster")).toBe(true));
  });

  describe("scope", () => {
    afterEach(() => {
      sessionStorage.clear();
      forgetAdded();
    });
    const lists = (queries: URLSearchParams[]) => queries.filter((q) => q.get("sort"));

    it("says the library is shared and opens on everything in the organization", async () => {
      const queries = serve();
      const dialog = await open();
      expect(
        within(dialog).getByText("The library is shared by all events of the organization."),
      ).toBeTruthy();
      await within(dialog).findByText("PDF");
      expect(
        within(dialog)
          .getByRole("radio", { name: "Everything in the organization" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      expect(lists(queries).every((q) => !q.has("usedInEvent"))).toBe(true);
    });

    it("narrows to the media the event uses, on the server, and keeps the choice", async () => {
      const queries = serve();
      const dialog = await open();
      await within(dialog).findByText("PDF");
      await userEvent.click(within(dialog).getByRole("radio", { name: "Used in this event" }));
      await waitFor(() => expect(lists(queries).at(-1)!.get("usedInEvent")).toBe(event.id));
      // With the search, in one request: the server filters, not the loaded page.
      await userEvent.type(within(dialog).getByRole("searchbox"), "poster");
      await waitFor(() =>
        expect(
          lists(queries).some((q) => q.get("q") === "poster" && q.get("usedInEvent") === event.id),
        ).toBe(true),
      );
      expect(storedScope()).toBe("event");
      // The next picker of the session opens the same way.
      cleanup();
      const again = serve();
      const next = await open();
      await within(next).findByTestId("media-picker-list");
      expect(lists(again).every((q) => q.get("usedInEvent") === event.id)).toBe(true);
      await userEvent.click(
        within(next).getByRole("radio", { name: "Everything in the organization" }),
      );
      await waitFor(() => expect(lists(again).at(-1)!.has("usedInEvent")).toBe(false));
      expect(storedScope()).toBe("all");
    });

    it("lists a file added in this session first, though nothing uses it yet", async () => {
      sessionStorage.setItem("odeon.admin.media.scope", "event");
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ items: [pdf], nextCursor: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch;
      noteAdded(org.id, { ...png, alt: { en: "Just uploaded" } } as never);
      const dialog = await open();
      await within(dialog).findByText("PDF");
      const names = within(within(dialog).getByTestId("media-picker-list"))
        .getAllByRole("button")
        .map((b) => b.textContent);
      expect(names[0]).toContain("Just uploaded");
      expect(names[1]).toContain("PDF");
    });

    it("says so when the event uses nothing yet", async () => {
      sessionStorage.setItem("odeon.admin.media.scope", "event");
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch;
      const dialog = await open();
      expect(await within(dialog).findByText(/This event uses no media yet/)).toBeTruthy();
    });
  });
});

describe("missing alternative text", () => {
  const poster = { ...png, alt: { en: "Poster" } };
  it("is owed in the event's languages by the media the event uses", () => {
    expect(missingAlt(poster, ["en", "nl"], true)).toEqual(["nl"]);
    expect(
      missingAlt({ ...poster, alt: { en: "Poster", nl: "Affiche" } }, ["en", "nl"], true),
    ).toEqual([]);
  });
  it("is not owed by another event's media, unless it has none at all", () => {
    expect(missingAlt(poster, ["en", "nl"], false)).toEqual([]);
    expect(missingAlt({ ...poster, alt: { fr: "Affiche" } }, ["en", "nl"], false)).toEqual([]);
    expect(missingAlt(png, ["en", "nl"], false)).toEqual(["en", "nl"]);
    expect(missingAlt({ ...png, alt: {} }, ["en", "nl"], true)).toEqual(["en", "nl"]);
  });
  it("is never owed by a document", () => {
    expect(missingAlt(pdf, ["en"], true)).toEqual([]);
  });
});
