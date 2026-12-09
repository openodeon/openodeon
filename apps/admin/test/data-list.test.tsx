// The generated list: server search, filters, load more, bulk actions with If-Match.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Mic2 } from "lucide-react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Page, Resource, ResourceApi } from "../src/content/resources.ts";
import { OdeonApiError } from "../src/api/client.ts";
import { DataList, forgetListViews } from "../src/lists/data-list.tsx";
import { readListSearch, writeListSearch } from "../src/lists/list-search.ts";
import { address, renderInApp } from "./render.tsx";

const item = (n: number, extra: Partial<Resource> = {}): Resource => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title: `Item ${n}`,
  status: "draft",
  position: n,
  updatedAt: `2027-01-01T00:00:0${n % 10}Z`,
  createdAt: "2027-01-01T00:00:00Z",
  ...extra,
});

function fakeOps(
  pages: Page[],
  search?: (q: string) => Page,
  fail?: (body: { items: { id: string }[] }) => Error,
): ResourceApi & { calls: unknown[][]; signals: (AbortSignal | undefined)[] } {
  const calls: unknown[][] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const ops = {
    calls,
    signals,
    list: vi.fn(async (p: Record<string, unknown>, o?: { signal?: AbortSignal }) => {
      calls.push(["list", p]);
      signals.push(o?.signal);
      if (typeof p.q === "string" && search) return search(p.q);
      return p.cursor ? pages[1]! : pages[0]!;
    }),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(async (id: string, o: unknown) => void calls.push(["delete", id, o])),
    restore: vi.fn(),
    publish: vi.fn(async (id: string, o: unknown) => {
      calls.push(["publish", id, o]);
      return item(1);
    }),
    unpublish: vi.fn(),
    schedule: vi.fn(),
    publication: vi.fn(async (b: { items: { id: string }[] }) => {
      calls.push(["publication", b]);
      if (fail) throw fail(b);
      return { items: [] };
    }),
    reorder: vi.fn(async (b: unknown) => {
      calls.push(["reorder", b]);
      return { items: [], nextCursor: null };
    }),
  };
  return ops as never;
}

function list(ops: ResourceApi, extra: Partial<Parameters<typeof DataList>[0]> = {}) {
  return (
    <DataList
      queryKey={["org1", "list", "test"]}
      ops={ops}
      params={{ edition: "e1" }}
      sorts={["position", "createdAt"]}
      hasStatus
      hasPosition
      title={(i) => String(i.title)}
      itemLink={(i) => `/x/${i.id}`}
      columns={[{ id: "kind", header: "Kind", cell: (i) => String(i.kind ?? "") }]}
      newLink="/x/new"
      canWrite
      canPublish
      timeZone="Europe/Paris"
      {...extra}
    />
  );
}

describe("generated list", () => {
  it("lists, searches the loaded items, loads more and filters by status", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
    const ops = fakeOps([
      { items: [item(1), item(2, { status: "published" })], nextCursor: "c2" },
      { items: [item(3, { status: "published", publishedAt: future })], nextCursor: null },
    ]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    expect(screen.getByText("2 items shown")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByRole("link", { name: "Item 3" });
    expect(ops.calls.at(-1)).toEqual([
      "list",
      expect.objectContaining({ cursor: "c2", edition: "e1", sort: "position" }),
    ]);
    // Scheduled shows as such.
    // In its column, and in the line a phone shows under the name.
    expect(screen.getAllByText(/Scheduled for/)).toHaveLength(2);

    await user.click(screen.getByRole("radio", { name: "Draft" }));
    await waitFor(() =>
      expect(ops.calls.at(-1)).toEqual(["list", expect.objectContaining({ status: "draft" })]),
    );
    await user.selectOptions(screen.getByLabelText("Sort by"), "createdAt");
    await user.click(screen.getByRole("button", { name: "Ascending" }));
    await waitFor(() =>
      expect(ops.calls.at(-1)).toEqual(["list", expect.objectContaining({ sort: "-createdAt" })]),
    );
  });

  it("searches on the server once typing pauses, keeping filters and sort, aborting older searches", async () => {
    const ops = fakeOps([{ items: [item(1), item(2)], nextCursor: null }], (q) => ({
      items: q.startsWith("item 2") ? [item(2)] : [],
      nextCursor: null,
    }));
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    await user.click(screen.getByRole("radio", { name: "Draft" }));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "item 2");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Item 1" })).toBeNull());
    expect(screen.getByRole("link", { name: "Item 2" })).toBeTruthy();
    const searches = ops.calls.filter((c) => typeof (c[1] as { q?: string }).q === "string");
    // Debounced: not one request per keystroke.
    expect(searches.length).toBeLessThan("item 2".length);
    expect(searches.at(-1)).toEqual([
      "list",
      expect.objectContaining({ q: "item 2", status: "draft", sort: "position", edition: "e1" }),
    ]);
    expect(ops.signals.at(-1)).toBeInstanceOf(AbortSignal);

    await user.clear(screen.getByRole("searchbox", { name: "Search" }));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "zzz");
    expect(await screen.findByText("Nothing matches “zzz”.")).toBeTruthy();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
  });

  it("publishes the selection in one write with each item's version, after confirming", async () => {
    const ops = fakeOps([{ items: [item(1), item(2)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    await user.click(screen.getByRole("checkbox", { name: "Select all shown items" }));
    expect(screen.getAllByText("2 selected").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Publish 2 items?");
    expect(dialog.textContent).toContain("They appear on the website");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Publish" }).at(-1)!);
    });
    await waitFor(() => expect(ops.publication).toHaveBeenCalledTimes(1));
    expect(ops.calls.filter((c) => c[0] === "publication")).toEqual([
      [
        "publication",
        {
          action: "publish",
          items: [
            { id: item(1).id, ifMatch: item(1).updatedAt },
            { id: item(2).id, ifMatch: item(2).updatedAt },
          ],
        },
      ],
    ]);
    expect(ops.publish).not.toHaveBeenCalled();
    expect(await screen.findByText("2 items published.")).toBeTruthy();
  });

  it("publishes the selection at a time, and says which item stopped it when refused", async () => {
    const ops = fakeOps(
      [{ items: [item(1), item(2, { status: "published" })], nextCursor: null }],
      undefined,
      () =>
        new OdeonApiError({
          status: 412,
          body: { error: { code: "version_mismatch", index: 1 } },
          method: "POST",
          url: "/v1/test/publication",
        }),
    );
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    await user.click(screen.getByRole("checkbox", { name: "Select all shown items" }));
    await user.click(screen.getByRole("button", { name: "Publish at…" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Publish 2 items at a time");
    // One of them is public now: it goes offline until then.
    expect(dialog.textContent).toContain("1 of them is published now");
    fireEvent.change(within(dialog).getByLabelText("Publish at"), {
      target: { value: "2099-12-01T10:00" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Schedule" }));
    });
    await waitFor(() => expect(ops.publication).toHaveBeenCalledTimes(1));
    expect(ops.calls.find((c) => c[0] === "publication")).toEqual([
      "publication",
      expect.objectContaining({ action: "schedule", publishedAt: "2099-12-01T09:00:00Z" }),
    ]);
    expect(await screen.findByText(/^Nothing was changed\. Item 2:/)).toBeTruthy();
  });

  it("asks before deleting several items, and says how many were deleted", async () => {
    const ops = fakeOps([{ items: [item(1), item(2)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    await user.click(screen.getByRole("checkbox", { name: "Select all shown items" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete 2 items?");
    expect(dialog.textContent).toContain("They disappear from the admin");
    expect(dialog.textContent).toContain("You can restore them");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Delete" }).at(-1)!);
    });
    expect(await screen.findByText("2 items deleted.")).toBeTruthy();

    // One item is "it".
    await user.click(screen.getByRole("checkbox", { name: "Select Item 1" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "Delete 1 item?It disappears from the admin",
    );
  });

  it("restores a deleted item from an actions column, not from its status", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: "/?deleted=true" });
    const restore = await screen.findByRole("button", { name: "Restore: Item 1" });
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Name", "Kind", "Status", "Changed", "Actions"]);
    const cells = restore.closest("tr")!.querySelectorAll("td");
    expect(restore.closest("td")).toBe(cells[cells.length - 1]);
    expect(cells[2]!.textContent).toBe("Deleted");
    await user.click(restore);
    expect(ops.restore).toHaveBeenCalledWith(item(1).id, { ifMatch: item(1).updatedAt });
  });

  it("deletes a deleted item forever after asking, for who may empty the trash", async () => {
    const purge = vi.fn(async () => {});
    const ops = { ...fakeOps([{ items: [item(1)], nextCursor: null }]), purge };
    const user = userEvent.setup();
    renderInApp(list(ops, { purgeNote: "Its entries go too." }), { router: "/?deleted=true" });
    await user.click(await screen.findByRole("button", { name: "Delete forever: Item 1" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Item 1” forever?" });
    expect(dialog.textContent).toContain("can never be restored. Its entries go too.");
    expect(purge).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    expect(purge).toHaveBeenCalledWith(item(1).id);
    expect(await screen.findByText("Deleted forever.")).toBeTruthy();
  });

  it("offers no forever to a role without it, nor for a resource without a purge", async () => {
    const purge = vi.fn(async () => {});
    const page = [{ items: [item(1)], nextCursor: null }];
    const first = renderInApp(list({ ...fakeOps(page), purge }), {
      router: "/?deleted=true",
      permissions: ["content:read", "content:write"],
    });
    await screen.findByRole("button", { name: "Restore: Item 1" });
    expect(screen.queryByRole("button", { name: /Delete forever/ })).toBeNull();
    first.unmount();
    renderInApp(list(fakeOps(page)), { router: "/?deleted=true" });
    await screen.findByRole("button", { name: "Restore: Item 1" });
    expect(screen.queryByRole("button", { name: /Delete forever/ })).toBeNull();
  });

  it("keeps a narrow screen's row to its name, the facts that tell it apart and an unusual status", async () => {
    const ops = fakeOps([
      {
        items: [
          item(1, { kind: "talk", room: "Hall A" }),
          item(2, { kind: "talk", room: "Hall B", status: "published" }),
        ],
        nextCursor: null,
      },
    ]);
    renderInApp(
      list(ops, {
        columns: [
          { id: "kind", header: "Kind", cell: (i) => String(i.kind) },
          { id: "room", header: "Room", cell: (i) => String(i.room), summary: true },
        ],
      }),
      { router: true },
    );
    const first = (await screen.findByRole("link", { name: "Item 1" })).closest("td")!;
    const second = screen.getByRole("link", { name: "Item 2" }).closest("td")!;
    // The line under the name: the marked column, and the status unless it is "Published".
    const line = (td: Element) => td.querySelector("[data-row-summary]")!;
    expect(line(first).textContent).toBe("Hall ADraft");
    expect(line(second).textContent).toBe("Hall B");
    // The link's name stays the item's.
    expect(first.querySelector("a")!.textContent).toBe("Item 1");
  });

  it("reorders with the buttons and saves positions", async () => {
    const ops = fakeOps([{ items: [item(1), item(2)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    await user.click(screen.getByRole("button", { name: "Options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Reorder" }));
    await user.click(await screen.findByRole("button", { name: "Move down: Item 1" }));
    await user.click(screen.getByRole("button", { name: "Save the order" }));
    await waitFor(() =>
      expect(ops.reorder).toHaveBeenCalledWith({
        items: [
          { id: item(2).id, position: 1 },
          { id: item(1).id, position: 2 },
        ],
      }),
    );
  });

  it("offers no selection, reorder or creation without the right to write", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops, { canWrite: false, canPublish: false }), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("link", { name: "New" })).toBeNull();
    // The deleted items can still be looked at; reordering is for those who write.
    await user.click(screen.getByRole("button", { name: "Options" }));
    await screen.findByRole("menuitem", { name: "Show deleted items" });
    expect(screen.queryByRole("menuitem", { name: "Reorder" })).toBeNull();
  });
});

describe("the list's controls", () => {
  it("filters by status with one segmented control, writing the same parameter", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    const group = screen.getByRole("radiogroup", { name: "Status" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["All", "Published", "Draft", "Scheduled"]);
    // One stop for Tab: the chosen one.
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);

    await user.click(within(group).getByRole("radio", { name: "Scheduled" }));
    await waitFor(() => expect(address.href).toBe("/?status=scheduled"));
    // Scheduled items are published ones whose time has not come: the server is asked for those.
    expect(ops.calls.at(-1)).toEqual(["list", expect.objectContaining({ status: "published" })]);
    expect(radios[3]!.getAttribute("aria-checked")).toBe("true");

    // The arrow keys and Home choose, as in any group of radio buttons.
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(address.href).toBe("/?status=draft"));
    expect(document.activeElement).toBe(radios[2]);
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(document.activeElement).toBe(radios[0]);
    await user.keyboard("{End}");
    await waitFor(() => expect(address.href).toBe("/?status=scheduled"));
    await user.keyboard("{Home}");
    await waitFor(() => expect(address.href).toBe("/"));
  });

  it("opens an item from a click anywhere on its row, but not from its checkbox", async () => {
    const ops = fakeOps([{ items: [item(1, { kind: "talk" }), item(2)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    const link = await screen.findByRole("link", { name: "Item 1" });
    const row = link.closest("tr")!;
    expect(row.className).toContain("cursor-pointer");

    // The checkbox and the cell around it select; nothing opens.
    await user.click(within(row).getByRole("checkbox", { name: "Select Item 1" }));
    await user.click(within(row).getByRole("checkbox").closest("td")!);
    expect(address.href).toBe("/");
    expect(screen.getByRole("region", { name: "1 selected" })).toBeTruthy();

    // A cell that is not a control opens the item.
    // (The kind's own column: the second line under the name says it too, for a phone.)
    await user.click(row.querySelectorAll("td")[2]!);
    await waitFor(() => expect(address.href).toBe(`/x/${item(1).id}`));
  });

  it("does not open a deleted item from its row", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: "/?deleted=true" });
    const name = await screen.findByText("Item 1");
    expect(name.closest("tr")!.className).not.toContain("cursor-pointer");
    await user.click(name);
    expect(address.href).toBe("/?deleted=true");
  });

  it("selects a range with a shift-click, and unselects one the same way", async () => {
    const ops = fakeOps([{ items: [1, 2, 3, 4, 5].map((n) => item(n)), nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    const box = (n: number) =>
      screen.getByRole("checkbox", { name: `Select Item ${n}` }) as HTMLInputElement;
    const ticked = () => [1, 2, 3, 4, 5].filter((n) => box(n).checked);

    await user.click(box(2));
    await user.keyboard("{Shift>}");
    await user.click(box(4));
    await user.keyboard("{/Shift}");
    expect(ticked()).toEqual([2, 3, 4]);
    expect(screen.getByRole("region", { name: "3 selected" })).toBeTruthy();

    // Upwards from the last one clicked, unticking: the range takes the clicked box's state.
    await user.keyboard("{Shift>}");
    await user.click(box(3));
    await user.keyboard("{/Shift}");
    expect(ticked()).toEqual([2]);
  });

  it("floats the selection's actions in a labelled region, out of the filters", async () => {
    const ops = fakeOps([{ items: [item(1), item(2)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    expect(screen.queryByRole("region")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Item 1" }));
    const bar = screen.getByRole("region", { name: "1 selected" });
    expect(bar.className).toContain("fixed");
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent),
    ).toEqual(["Publish", "Publish at…", "Unpublish", "Delete", "Clear the selection"]);
    await user.click(within(bar).getByRole("button", { name: "Clear the selection" }));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("keeps the deleted items and the reorder in an options menu", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    expect(screen.queryByRole("button", { name: "Reorder" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Options" }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Reorder", "Show deleted items"]);
    await user.click(within(menu).getByRole("menuitem", { name: "Show deleted items" }));
    await waitFor(() => expect(address.href).toBe("/?deleted=true"));
    // In the deleted items: said where the status filter was, with the way back, also in the menu.
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByText("Showing deleted items")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Options" }));
    const again = await screen.findByRole("menu");
    expect(
      within(again)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Back to the list"]);
    await user.click(within(again).getByRole("menuitem", { name: "Back to the list" }));
    await waitFor(() => expect(address.href).toBe("/"));
    expect(screen.queryByText("Showing deleted items")).toBeNull();
  });

  it("clears the search and every filter at once", async () => {
    const timing = {
      id: "timing",
      label: "Timing",
      options: [
        { value: "", label: "Any timing" },
        { value: "day", label: "Day only" },
      ],
      test: () => true,
    };
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }], () => ({
      items: [item(1)],
      nextCursor: null,
    }));
    const user = userEvent.setup();
    renderInApp(list(ops, { filters: [timing] }), { router: "/?sort=createdAt" });
    await screen.findByRole("link", { name: "Item 1" });
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Draft" }));
    // One filter is enough to offer it.
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Timing" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Day only" }));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "item");
    await waitFor(() =>
      expect(address.href).toBe("/?sort=createdAt&status=draft&timing=day&q=item"),
    );
    await user.click(screen.getByRole("button", { name: "Clear" }));
    // The sort is not a filter: it stays.
    await waitFor(() => expect(address.href).toBe("/?sort=createdAt"));
    expect((screen.getByRole("searchbox", { name: "Search" }) as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("sends server filters with the list's parameters, a date and a default included", async () => {
    const when = {
      id: "when",
      label: "When",
      kind: "segmented" as const,
      options: [
        { value: "", label: "Upcoming" },
        { value: "past", label: "Past" },
        { value: "all", label: "All" },
      ],
      server: (v: string): Record<string, string> => (v === "all" ? {} : { when: v || "upcoming" }),
    };
    const from = {
      id: "from",
      label: "From",
      kind: "date" as const,
      options: [],
      server: (v: string): Record<string, string> => (v ? { from: v } : {}),
    };
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops, { filters: [when, from] }), { router: "/?from=2026-02-30" });
    await screen.findByRole("link", { name: "Item 1" });
    // A day that does not exist is not read; the list opens on what is upcoming.
    expect(ops.calls.at(-1)).toEqual([
      "list",
      { edition: "e1", when: "upcoming", sort: "position", limit: 100 },
    ]);
    const whenGroup = screen.getByRole("radiogroup", { name: "When" });
    await user.click(within(whenGroup).getByRole("radio", { name: "Past" }));
    await user.click(screen.getByRole("button", { name: "From" }));
    fireEvent.change(await screen.findByLabelText("From"), { target: { value: "2026-09-01" } });
    await waitFor(() => expect(address.href).toBe("/?when=past&from=2026-09-01"));
    await waitFor(() =>
      expect(ops.calls.at(-1)).toEqual([
        "list",
        { edition: "e1", when: "past", from: "2026-09-01", sort: "position", limit: 100 },
      ]),
    );
    await user.click(within(whenGroup).getByRole("radio", { name: "All" }));
    await waitFor(() =>
      expect(ops.calls.at(-1)).toEqual([
        "list",
        { edition: "e1", from: "2026-09-01", sort: "position", limit: 100 },
      ]),
    );
    forgetListViews();
  });

  it("says when the filters hide everything, and offers to clear them", async () => {
    const ops = fakeOps([{ items: [], nextCursor: null }]);
    const user = userEvent.setup();
    renderInApp(list(ops), { router: "/?status=draft" });
    expect(await screen.findByText("Nothing matches these filters.")).toBeTruthy();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
    // The toolbar's "Clear" and the empty list's.
    await user.click(screen.getAllByRole("button", { name: "Clear" }).at(-1)!);
    await waitFor(() => expect(address.href).toBe("/"));
    expect(await screen.findByText("Nothing here yet.")).toBeTruthy();
  });

  it("offers to create the first item from the empty list, with the entity's icon", async () => {
    const ops = fakeOps([{ items: [], nextCursor: null }]);
    renderInApp(list(ops, { icon: Mic2, emptyHint: "Create the first one." }), { router: true });
    expect(await screen.findByText("Nothing here yet.")).toBeTruthy();
    // The screen's "New" (above the list without a shell, never in the filter bar) and the empty
    // list's.
    const links = screen.getAllByRole("link", { name: "New" });
    expect(links).toHaveLength(2);
    expect(links.filter((l) => l.closest(".border-dashed"))).toHaveLength(1);
    expect(links.some((l) => l.closest(".md\\:sticky"))).toBe(false);
    expect(
      document.querySelector(".border-dashed svg.lucide-mic-vocal, .border-dashed svg.lucide-mic2"),
    ).not.toBeNull();
  });

  it("offers no creation from an empty list without the right to write", async () => {
    const ops = fakeOps([{ items: [], nextCursor: null }]);
    renderInApp(list(ops, { canWrite: false }), { router: true });
    expect(await screen.findByText("Nothing here yet.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "New" })).toBeNull();
  });

  it("shows a picture before each name, or the entity's icon without one", async () => {
    const media = {
      id: "m1",
      contentType: "image/jpeg",
      url: "https://public.example/media/m1/photo.jpg",
    };
    const ops = fakeOps([{ items: [item(1, { imageId: "m1" }), item(2)], nextCursor: null }]);
    renderInApp(
      list(ops, {
        icon: Mic2,
        thumbnail: (i) => (i.imageId === "m1" ? media : undefined),
      }),
      { router: true },
    );
    const first = (await screen.findByRole("link", { name: "Item 1" })).closest("td")!;
    const img = first.querySelector("img")!;
    // A small variant, on the admin's own origin, loaded once it nears the screen.
    expect(img.getAttribute("src")).toBe("/media/m1/photo.jpg/w64-h64-cover.webp");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("alt")).toBe("");
    const second = screen.getByRole("link", { name: "Item 2" }).closest("td")!;
    expect(second.querySelector("img")).toBeNull();
    expect(second.querySelector("[data-thumbnail] svg")).not.toBeNull();
    // The link's name stays the item's.
    expect(first.querySelector("a")!.textContent).toBe("Item 1");
  });

  it("shows the table's shape while the first page loads", async () => {
    const ops = fakeOps([]);
    (ops.list as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise(() => {}));
    renderInApp(list(ops, { thumbnail: () => undefined }), { router: true });
    const loading = await screen.findByRole("status");
    expect(loading.textContent).toBe("Loading…");
    // The toolbar stays.
    expect(screen.getByRole("searchbox", { name: "Search" })).toBeTruthy();
    expect(loading.querySelectorAll("[aria-hidden=true] .size-9").length).toBeGreaterThan(0);
  });
});

describe("a list's address", () => {
  const timing = {
    id: "timing",
    label: "Timing",
    options: [
      { value: "", label: "Any timing" },
      { value: "day", label: "Day only" },
    ],
    test: (i: Resource, v: string) => (v === "day") === (typeof i.day === "string"),
  };

  it("opens as its parameters say", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }], () => ({
      items: [item(2, { day: "2027-07-09" })],
      nextCursor: null,
    }));
    renderInApp(list(ops, { filters: [timing] }), {
      router: "/?q=coffe&status=draft&sort=createdAt&dir=desc&timing=day&deleted=true",
    });
    await screen.findByText("Item 2");
    // The first request is already the filtered one.
    expect(ops.calls[0]).toEqual([
      "list",
      {
        edition: "e1",
        q: "coffe",
        status: "draft",
        sort: "-createdAt",
        deleted: "true",
        limit: 100,
      },
    ]);
    expect((screen.getByRole("searchbox", { name: "Search" }) as HTMLInputElement).value).toBe(
      "coffe",
    );
    expect((screen.getByLabelText("Sort by") as HTMLSelectElement).value).toBe("createdAt");
    // The pill says what the list is narrowed to.
    expect(screen.getByRole("button", { name: "Timing Day only" })).toBeTruthy();
    // The deleted items say so, with the way back.
    expect(screen.getByText("Showing deleted items")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to the list" })).toBeTruthy();
    // Nothing to correct: the address stays as it was given.
    expect(address.href).toBe(
      "/?q=coffe&status=draft&sort=createdAt&dir=desc&timing=day&deleted=true",
    );
  });

  it("follows the search, the filters, the sort and the deleted items, leaving defaults out", async () => {
    const ops = fakeOps([{ items: [item(1), item(2)], nextCursor: null }], () => ({
      items: [item(2)],
      nextCursor: null,
    }));
    const user = userEvent.setup();
    renderInApp(list(ops, { filters: [timing] }), { router: "/?lang=en-XA" });
    await screen.findByRole("link", { name: "Item 1" });
    // Untouched: only what was there.
    expect(address.href).toBe("/?lang=en-XA");

    await user.click(screen.getByRole("radio", { name: "Draft" }));
    await waitFor(() => expect(address.href).toBe("/?lang=en-XA&status=draft"));
    await user.click(screen.getByRole("button", { name: "Timing" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Day only" }));
    await user.selectOptions(screen.getByLabelText("Sort by"), "createdAt");
    await user.click(screen.getByRole("button", { name: "Ascending" }));
    await user.click(screen.getByRole("button", { name: "Options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Show deleted items" }));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "item 2");
    // Parameters come in the order they were set.
    const params = () => Object.fromEntries(new URLSearchParams(address.href.slice(2)));
    await waitFor(() =>
      expect(params()).toEqual({
        lang: "en-XA",
        q: "item 2",
        status: "draft",
        sort: "createdAt",
        dir: "desc",
        deleted: "true",
        timing: "day",
      }),
    );

    // Back to the defaults, one by one: a clean address again.
    await user.clear(screen.getByRole("searchbox", { name: "Search" }));
    await user.click(screen.getByRole("button", { name: "Back to the list" }));
    await user.click(screen.getByRole("radio", { name: "All" }));
    await user.click(screen.getByRole("button", { name: "Remove the filter: Timing" }));
    await user.selectOptions(screen.getByLabelText("Sort by"), "position");
    await user.click(screen.getByRole("button", { name: "Descending" }));
    await waitFor(() => expect(address.href).toBe("/?lang=en-XA"));
  });

  it("ignores parameters it does not know", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    renderInApp(list(ops, { filters: [timing] }), {
      router: "/?status=nope&sort=price&dir=sideways&timing=never&deleted=maybe&tag=x&q[]=1",
    });
    await screen.findByRole("link", { name: "Item 1" });
    expect(ops.calls[0]).toEqual(["list", { edition: "e1", sort: "position", limit: 100 }]);
    expect(screen.getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
  });

  it("opens a list named without parameters as it was left, except its deleted items", async () => {
    const ops = fakeOps([{ items: [item(1)], nextCursor: null }]);
    const user = userEvent.setup();
    const first = renderInApp(list(ops), { router: true });
    await screen.findByRole("link", { name: "Item 1" });
    await user.click(screen.getByRole("radio", { name: "Draft" }));
    await user.click(screen.getByRole("button", { name: "Options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Show deleted items" }));
    await waitFor(() => expect(address.href).toBe("/?status=draft&deleted=true"));
    first.unmount();

    // An item's "back" link names the list alone. Strict mode runs the effects twice, as in
    // development: the list must not take its own correction of the address for a new one.
    renderInApp(<StrictMode>{list(ops)}</StrictMode>, { router: true });
    await waitFor(() => expect(address.href).toBe("/?status=draft"));
    expect(screen.getByRole("radio", { name: "Draft" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Showing deleted items")).toBeNull();

    // Signing out forgets it.
    forgetListViews();
  });

  it("reads and writes the same parameters", () => {
    const shape = { sorts: ["startsAt", "createdAt"], hasStatus: true, filters: [timing] };
    expect(writeListSearch(readListSearch({}, shape), shape)).toEqual({});
    const search = { q: 2027, status: "scheduled", sort: "createdAt", dir: "desc", deleted: true };
    expect(
      JSON.parse(JSON.stringify(writeListSearch(readListSearch(search, shape), shape))),
    ).toEqual({ q: "2027", status: "scheduled", sort: "createdAt", dir: "desc", deleted: true });
    // A list read newest first leaves "desc" out and names "asc".
    const dated = { ...shape, newestFirst: true };
    expect(readListSearch({}, dated).desc).toBe(true);
    expect(writeListSearch(readListSearch({ dir: "asc" }, dated), dated).dir).toBe("asc");
    expect(writeListSearch(readListSearch({ dir: "desc" }, dated), dated).dir).toBeUndefined();
    // A list without a status has no status filter.
    expect(readListSearch({ status: "draft" }, { ...shape, hasStatus: false }).status).toBe("");
  });
});
