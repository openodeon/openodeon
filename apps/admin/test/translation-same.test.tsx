// The translation list's "Same as source": a name that reads the same in every language is
// written as its own translation in one click, and stops counting as missing.
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TranslationsPage } from "../src/routes/translations.tsx";
import { renderInApp } from "./render.tsx";

const unit = (over: Record<string, unknown> = {}) => ({
  id: "partner:p1:name",
  entityType: "partner",
  entityId: "p1",
  field: "name",
  sourceLocale: "en",
  locale: "fr",
  state: "missing",
  source: "Brasserie Dupont",
  sourceHash: "h1",
  target: null,
  context: {
    entityLabel: "Brasserie Dupont",
    fieldLabelId: "field.common.name.label",
    fieldTitle: null,
    kind: "text",
    maxBytes: 65536,
    maxLength: null,
  },
  glossary: [],
  ...over,
});

function mock(units: unknown[], role?: string) {
  const writes: { units: { id: string; target: string; sourceHash: string }[] }[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    let body: unknown = { items: [], nextCursor: null };
    if (path === "/v1/translations/progress") body = { sourceLocale: "en", locales: [] };
    if (path === "/v1/translations/units" && init?.method === "POST") {
      const sent = JSON.parse(String(init.body));
      writes.push(sent);
      body = { results: sent.units.map((u: { id: string }) => ({ id: u.id, result: "written" })) };
    } else if (path === "/v1/translations/units") body = { items: units, nextCursor: null };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  renderInApp(<TranslationsPage />, { router: true, ...(role ? { role } : {}) });
  return writes;
}

describe("same as source", () => {
  it("writes the source text as the translation of a missing unit", async () => {
    const writes = mock([unit()]);
    await userEvent.click(await screen.findByRole("button", { name: "Same as source" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      locale: "fr",
      units: [{ id: "partner:p1:name", target: "Brasserie Dupont", sourceHash: "h1" }],
    });
    expect(await screen.findByText("Saved.")).toBeTruthy();
    const row = document.querySelector('[data-unit="partner:p1:name"]')!;
    await waitFor(() => expect(row.getAttribute("data-state")).toBe("current"));
    expect(screen.queryByRole("button", { name: "Same as source" })).toBeNull();
  });

  it("is offered for an empty whole field only, to who may translate", async () => {
    mock([
      unit({ id: "partner:p2:name", entityId: "p2", state: "current", target: "Déjà traduit" }),
      unit({
        id: "participant:p3:links:0:label",
        entityType: "participant",
        entityId: "p3",
        field: "links",
        index: 0,
        key: "label",
        context: { ...unit().context, list: "links" },
      }),
    ]);
    await screen.findByText("Déjà traduit");
    expect(screen.queryByRole("button", { name: "Same as source" })).toBeNull();
  });

  it("goes away once a translation is typed", async () => {
    mock([unit()]);
    const same = await screen.findByRole("button", { name: "Same as source" });
    await userEvent.type(screen.getByRole("textbox"), "x");
    expect(same.isConnected).toBe(false);
  });

  it("is not shown to a viewer", async () => {
    mock([unit()], "viewer");
    await screen.findByText("Your role can see translations but not change them.");
    expect(screen.queryByRole("button", { name: "Same as source" })).toBeNull();
  });
});
