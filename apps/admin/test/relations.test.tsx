// Relation pickers search on the server (`q`) once typing pauses, beyond the loaded items.
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { FieldDesc } from "../src/forms/describe.ts";
import { RelationWidget } from "../src/forms/widgets/relations.tsx";
import { renderInApp } from "./render.tsx";

const stamp = { updatedAt: "2027-01-01T00:00:00Z", createdAt: "2027-01-01T00:00:00Z" };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number, name: string) => ({
  id: id(n),
  kind: "person",
  name: { en: name },
  ...stamp,
});

/** Answers participant lists: every one without `q`, the server's matches with it. */
function serve() {
  const queries: (string | null)[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const q = url.searchParams.get("q");
    queries.push(q);
    const items =
      q === null
        ? [person(1, "Alice"), person(2, "Bob")]
        : q.startsWith("beyon")
          ? [person(3, "Beyoncé")]
          : [];
    return new Response(JSON.stringify({ items, nextCursor: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return queries;
}

const field = (multiple: boolean): FieldDesc => ({
  name: "who",
  kind: "relation",
  label: { text: "who" },
  translatable: false,
  required: false,
  multiple,
  ref: "participant",
});

function Harness({ multiple, onValue }: { multiple: boolean; onValue: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(undefined);
  return (
    <RelationWidget
      field={field(multiple)}
      value={value}
      onChange={(v) => (setValue(v), onValue(v))}
      disabled={false}
      locale={null}
    />
  );
}

describe("relation pickers", () => {
  it("find an item the server matches, accents ignored, and keep its label once chosen", async () => {
    const queries = serve();
    let value: unknown;
    const user = userEvent.setup();
    renderInApp(<Harness multiple={false} onValue={(v) => (value = v)} />);
    await user.click(screen.getAllByRole("button")[0]!);
    await screen.findByRole("option", { name: /Alice/ });
    await user.type(screen.getByRole("combobox"), "beyonce");
    await user.click(await screen.findByRole("option", { name: /Beyoncé/ }));
    expect(value).toBe(id(3));
    expect(screen.getAllByRole("button")[0]!.textContent).toContain("Beyoncé");
    // Debounced: a search once typing pauses, not one per keystroke.
    const searched = queries.filter((q) => q !== null);
    expect(searched.length).toBeLessThan("beyonce".length);
    expect(searched.at(-1)).toBe("beyonce");
  });

  it("search in the ordered list's picker too, and start over when it reopens", async () => {
    const queries = serve();
    let value: unknown;
    const user = userEvent.setup();
    renderInApp(<Harness multiple onValue={(v) => (value = v)} />);
    await user.click(await screen.findByRole("button", { name: "Add…" }));
    await user.type(screen.getByRole("combobox"), "beyon");
    await user.click(await screen.findByRole("option", { name: /Beyoncé/ }));
    expect(value).toEqual([id(3)]);
    await user.click(screen.getByRole("button", { name: "Add…" }));
    await waitFor(() => expect(screen.getByRole("option", { name: /Alice/ })).toBeTruthy());
    expect(queries.filter((q) => q !== null).at(-1)).toBe("beyon");
  });
});
