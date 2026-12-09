// What an applied import did, row by row: links to the items' editors, deleted and
// missing items, failed rows with their reasons, and the filter.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Import, ImportItem } from "@openodeon/sdk";
import { describe, expect, it } from "vitest";
import { ImportItems, itemLink, itemsQuery } from "../src/imports/items.tsx";
import { mockFetch, renderInApp } from "./render.tsx";

const base = "/o/test/e/fest/ed/ed1";
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const item = (x: Partial<ImportItem>): ImportItem => ({
  row: 1,
  kind: "row",
  outcome: "created",
  resource: "sessions",
  id: id(1),
  ref: null,
  label: "Opening",
  exists: true,
  deleted: false,
  errors: [],
  ...x,
});
const imp = { id: id(9), status: "applied", counts: { created: 1 } } as unknown as Import;

describe("import items", () => {
  it("builds the query of each filter and the link of each item", () => {
    expect(itemsQuery("rows")).toEqual({ kind: "row" });
    expect(itemsQuery("failed")).toEqual({ kind: "row", outcome: "failed" });
    expect(itemsQuery("related")).toEqual({ kind: "related" });
    expect(itemLink(base, item({}))).toBe(`${base}/c/sessions/${id(1)}`);
    expect(itemLink(base, item({ resource: "places", id: id(2) }))).toBe(
      `${base}/c/places/${id(2)}`,
    );
    expect(itemLink(base, item({ deleted: true }))).toBeNull();
    expect(itemLink(base, item({ exists: false }))).toBeNull();
    expect(itemLink(base, item({ outcome: "failed", id: null }))).toBeNull();
  });

  it("lists each row's item with a link, deleted items and failed rows", async () => {
    const calls = mockFetch({
      [`/v1/imports/${id(9)}/items`]: {
        items: [
          item({ ref: "s1" }),
          item({ kind: "related", resource: "places", id: id(2), label: "Main" }),
          item({ row: 2, outcome: "updated", id: id(3), label: "Late set", deleted: true }),
          item({ row: 3, outcome: "unchanged", id: id(4), label: null, exists: false }),
          item({
            row: 4,
            outcome: "failed",
            id: null,
            label: null,
            exists: false,
            errors: [{ code: "reference_not_found", column: "Category" }],
          }),
        ],
        nextCursor: null,
      },
    });
    renderInApp(<ImportItems imp={imp} base={base} problem={(p) => `bad ${p.code}`} />, {
      router: true,
    });
    const rows = await screen.findAllByTestId("import-item");
    expect(rows).toHaveLength(5);
    expect(within(rows[0]!).getByRole("link", { name: "Opening" }).getAttribute("href")).toBe(
      `${base}/c/sessions/${id(1)}`,
    );
    expect(within(rows[0]!).getByText("s1")).toBeTruthy();
    expect(within(rows[1]!).getByRole("link", { name: "Main" })).toBeTruthy();
    expect(within(rows[1]!).getByText("Created by name")).toBeTruthy();
    expect(within(rows[2]!).queryByRole("link")).toBeNull();
    expect(within(rows[2]!).getByText("deleted")).toBeTruthy();
    expect(within(rows[3]!).getByText("no longer exists")).toBeTruthy();
    expect(within(rows[4]!).getByText("Failed")).toBeTruthy();
    expect(within(rows[4]!).getByText("bad reference_not_found")).toBeTruthy();
    expect(new URL(calls.at(-1)!.url).searchParams.get("kind")).toBe("row");

    await userEvent.selectOptions(screen.getByLabelText("Show"), "failed");
    await waitFor(() => {
      const q = new URL(calls.at(-1)!.url).searchParams;
      expect([q.get("kind"), q.get("outcome")]).toEqual(["row", "failed"]);
    });
  });
});
