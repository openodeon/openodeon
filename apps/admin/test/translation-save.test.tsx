// Saving a translation: the text field stays editable while the write is in flight, and what was
// typed meanwhile survives the save.
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TranslationsPage } from "../src/routes/translations.tsx";
import { renderInApp } from "./render.tsx";

const unit = {
  id: "partner:p1:name",
  entityType: "partner",
  entityId: "p1",
  field: "name",
  sourceLocale: "en",
  locale: "fr",
  state: "missing",
  source: "Brewery",
  sourceHash: "h1",
  target: null,
  context: {
    entityLabel: "Brewery",
    fieldLabelId: "field.common.name.label",
    fieldTitle: null,
    kind: "text",
    maxBytes: 65536,
    maxLength: null,
  },
  glossary: [],
};

/** A server whose writes answer only when `release` is called. */
function mock() {
  const writes: { units: { id: string; target: string }[] }[] = [];
  let release = () => {};
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    let body: unknown = { items: [], nextCursor: null };
    if (path === "/v1/translations/progress") body = { sourceLocale: "en", locales: [] };
    if (path === "/v1/translations/units" && init?.method === "POST") {
      const sent = JSON.parse(String(init.body));
      writes.push(sent);
      await new Promise<void>((r) => (release = r));
      body = { results: sent.units.map((u: { id: string }) => ({ id: u.id, result: "written" })) };
    } else if (path === "/v1/translations/units") body = { items: [unit], nextCursor: null };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  renderInApp(<TranslationsPage />, { router: true });
  return { writes, release: () => release() };
}

describe("saving a translation", () => {
  it("keeps what was typed while the save was in flight", async () => {
    const server = mock();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    await userEvent.type(box, "Brasserie");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    await userEvent.type(box, " Dupont");
    server.release();
    await screen.findByText("Saved.");
    expect(server.writes[0]!.units[0]!.target).toBe("Brasserie");
    expect(box.value).toBe("Brasserie Dupont");
    // Still a change to save.
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);
  });

  it("clears the draft once the text that was written is saved", async () => {
    const server = mock();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    await userEvent.type(box, "Brasserie");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    server.release();
    await screen.findByText("Saved.");
    expect(box.value).toBe("Brasserie");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true),
    );
  });
});
