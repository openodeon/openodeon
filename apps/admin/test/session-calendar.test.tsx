// The sessions calendar and a venue's week: what a month shows, adding a session from an empty day, moving one by
// dragging it (with its undo and its refusal), and what a reader without the right to edit gets.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SessionCalendar } from "../src/calendar/calendar.tsx";
import { VenueWeek } from "../src/calendar/this-week.tsx";
import type { Resource } from "../src/content/resources.ts";
import { address, renderInApp, venueCtx } from "./render.tsx";

const ROOM = "00000000-0000-4000-8000-0000000000a1";
const at = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const show = (n: number, extra: Partial<Resource>): Resource => ({
  id: at(n),
  label: { en: `Show ${n}` },
  status: "published",
  placeId: ROOM,
  updatedAt: "2026-11-01T00:00:00Z",
  createdAt: "2026-11-01T00:00:00Z",
  ...extra,
});

/** The API of the calendar's screen: the sessions of a month, the lookups, and a session's update. */
function fakeApi(sessions: Resource[], refuse = false) {
  const calls: { method: string; path: string; body?: unknown; headers?: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname + url.search, body, headers: init?.headers });
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (method === "PATCH") {
      if (refuse) return json(412, { error: { code: "version_mismatch" } });
      const id = url.pathname.split("/").at(-1);
      const item = { ...sessions.find((s) => s.id === id)! };
      for (const [k, v] of Object.entries(body as object)) {
        if (v === null) delete item[k];
        else item[k] = v;
      }
      return json(200, { ...item, updatedAt: "2026-11-02T00:00:00Z" });
    }
    if (url.pathname === "/v1/sessions") return json(200, { items: sessions, nextCursor: null });
    if (url.pathname === "/v1/places") {
      return json(200, {
        items: [{ id: ROOM, name: { en: "Studio" }, kind: "room" }],
        nextCursor: null,
      });
    }
    return json(200, { items: [], nextCursor: null });
  }) as typeof fetch;
  return calls;
}

function calendar(canWrite = true) {
  return (
    <SessionCalendar
      title={(i) => (i.label as { en: string }).en}
      itemLink={(i) => `/c/sessions/${i.id}`}
      newLink="/c/sessions/new"
      canWrite={canWrite}
    />
  );
}

/** A session on the calendar (the overlaps above it name sessions too). */
async function chip(name: string, within_: Pick<typeof screen, "findAllByRole"> = screen) {
  const links = await within_.findAllByRole("link", { name: new RegExp(`^[^,]*${name}\\b`) });
  return links.find((l) => l.dataset.session !== undefined)!;
}

/** Drags `from` onto the element `to`, with a mouse, as the calendar reads it. */
async function drag(from: HTMLElement, to: HTMLElement) {
  const original = document.elementFromPoint;
  document.elementFromPoint = () => to;
  // jsdom scrolls nothing: the week's grid, under the pointer, is asked to.
  Element.prototype.scrollBy ??= () => {};
  const o = (x: number, y: number) => ({
    bubbles: true,
    clientX: x,
    clientY: y,
    button: 0,
    pointerType: "mouse",
  });
  await act(async () => {
    fireEvent.pointerDown(from, o(0, 0));
    window.dispatchEvent(new PointerEvent("pointermove", o(30, 30)));
    window.dispatchEvent(new PointerEvent("pointerup", o(30, 30)));
  });
  document.elementFromPoint = original;
}

afterEach(() => {
  try {
    localStorage.clear();
  } catch {
    // no storage
  }
});

describe("the sessions calendar", () => {
  const sessions = [
    show(1, { startsAt: "2027-07-09T18:00:00Z", endsAt: "2027-07-09T20:00:00Z" }),
    show(2, { startsAt: "2027-07-09T19:00:00Z", status: "draft" }),
    show(3, { day: "2027-07-14", availability: "soldOut" }),
  ];

  it("shows a month's sessions, marks overlaps and drafts, and adds a session on an empty day", async () => {
    fakeApi(sessions);
    renderInApp(calendar(), { router: "/?view=calendar&month=2027-07", ctx: venueCtx });
    const first = await chip("Show 1");
    expect(first.textContent).toContain("Overlaps Show 2 at the same place");
    expect((await chip("Show 2")).textContent).toContain("Draft");
    expect((await chip("Show 3")).textContent).toContain("Sold out");
    expect(screen.getByText("1 overlap at the same place")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "July 2027" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("listitem", { name: "Tuesday, July 20" }));
    });
    await waitFor(() => expect(address.href).toContain("/c/sessions/new?day=2027-07-20"));
  });

  it("moves a session to another day at its time, with its version, and undoes it", async () => {
    const calls = fakeApi(sessions);
    renderInApp(calendar(), { router: "/?view=calendar&month=2027-07", ctx: venueCtx });
    const el = await chip("Show 1");
    await drag(el, screen.getByRole("listitem", { name: "Thursday, July 15" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.path).toBe(`/v1/sessions/${at(1)}`);
    expect(patch.body).toEqual({
      startsAt: "2027-07-15T18:00:00Z",
      endsAt: "2027-07-15T20:00:00Z",
    });
    expect(new Headers(patch.headers as HeadersInit).get("if-match")).toContain(
      "2026-11-01T00:00:00Z",
    );
    const moved = within(screen.getByRole("listitem", { name: "Thursday, July 15" }));
    expect(await chip("Show 1", moved)).toBeTruthy();
    // Moved away from Show 2: no overlap left.
    expect(screen.queryByText("1 overlap at the same place")).toBeNull();
    const toast = await screen.findByText(/^Moved “Show 1” to/);
    await act(async () => {
      fireEvent.click(within(toast.closest("li")!).getByRole("button", { name: "Undo" }));
    });
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PATCH")[1]!.body).toEqual({
      startsAt: "2027-07-09T18:00:00Z",
      endsAt: "2027-07-09T20:00:00Z",
    });
  });

  it("puts a refused move back and says why", async () => {
    fakeApi(sessions, true);
    renderInApp(calendar(), { router: "/?view=calendar&month=2027-07", ctx: venueCtx });
    const el = await chip("Show 3");
    await drag(el, screen.getByRole("listitem", { name: "Friday, July 16" }));
    expect(await screen.findByText(/^“Show 3” was not moved:/)).toBeTruthy();
    const back = within(screen.getByRole("listitem", { name: "Wednesday, July 14" }));
    expect(await chip("Show 3", back)).toBeTruthy();
  });

  it("is read-only without the right to edit: no adding, no moving", async () => {
    const calls = fakeApi(sessions);
    renderInApp(calendar(false), {
      role: "viewer",
      router: "/?view=calendar&month=2027-07",
      ctx: venueCtx,
    });
    const el = await chip("Show 1");
    expect(screen.getByText(/You can look at the calendar/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "New" })).toBeNull();
    await drag(el, screen.getByRole("listitem", { name: "Thursday, July 15" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("listitem", { name: "Tuesday, July 20" }));
    });
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(address.href).not.toContain("/new");
  });

  it("shows a week of a place's sessions in the hours they start in, sessions without a time above them", async () => {
    fakeApi([...sessions, show(4, { day: "2027-07-07" })]);
    renderInApp(calendar(), {
      router: `/?view=calendar&week=2027-07-04&place=${ROOM}`,
      ctx: venueCtx,
    });
    await chip("Show 1");
    // 20:00 to 22:00 in Paris, from days starting at midnight: the hour of 20:00, its end in its tooltip.
    const eight = within(screen.getByRole("group", { name: "Friday, July 9, 8:00 PM" }));
    const timed = await chip("Show 1", eight);
    expect(timed.title).toMatch(/^8:00.*–10:00/);
    expect(screen.getByRole("group", { name: "Sunday, July 4, 12:00 AM" })).toBeTruthy();
    const untimed = screen.getByRole("list", { name: "Wednesday, July 7, No time yet" });
    expect(within(untimed).getByRole("link", { name: /Show 4/ })).toBeTruthy();
  });

  it("moves a session to the hour of another day it is dropped on, keeping its length", async () => {
    const calls = fakeApi(sessions);
    renderInApp(calendar(), { router: "/?view=calendar&week=2027-07-04", ctx: venueCtx });
    const el = await chip("Show 1");
    await drag(el, screen.getByRole("group", { name: /^Tuesday, July 6, 10:00 PM/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({
      startsAt: "2027-07-06T20:00:00Z",
      endsAt: "2027-07-06T22:00:00Z",
    });
  });

  it("shows a busy hour's first sessions and the rest on demand", async () => {
    const many = Array.from({ length: 9 }, (_, k) =>
      show(10 + k, { startsAt: "2027-07-08T19:00:00Z", placeId: undefined }),
    );
    fakeApi(many);
    renderInApp(calendar(), { router: "/?view=calendar&week=2027-07-04", ctx: venueCtx });
    const hour = within(await screen.findByRole("group", { name: /^Thursday, July 8, 9:00 PM/ }));
    await waitFor(() => expect(hour.getAllByRole("link")).toHaveLength(5));
    await act(async () => {
      fireEvent.click(hour.getByRole("button", { name: /4 more sessions/ }));
    });
    expect(hour.getAllByRole("link")).toHaveLength(9);
    await act(async () => {
      fireEvent.click(hour.getByRole("button", { name: "Show fewer" }));
    });
    expect(hour.getAllByRole("link")).toHaveLength(5);
  });
});

describe("a venue's week on its dashboard", () => {
  it("lists the next seven days' shows, the drafts to come and the scheduled publications", async () => {
    const inDays = (n: number) =>
      new Date(Date.now() + n * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
    const publishAt = inDays(3);
    fakeApi([
      show(1, { startsAt: inDays(1), availability: "soldOut" }),
      show(2, { startsAt: inDays(2), status: "draft" }),
      show(3, { startsAt: inDays(12), publishedAt: publishAt }),
      show(4, { startsAt: inDays(14), publishedAt: publishAt }),
    ]);
    renderInApp(<VenueWeek base="/b" />, { router: true, ctx: venueCtx });
    expect(await screen.findByRole("link", { name: "Show 1" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Show 2" })).toBeTruthy();
    // Beyond the week: not listed.
    expect(screen.queryByRole("link", { name: "Show 3" })).toBeNull();
    expect(screen.getByText("Sold out")).toBeTruthy();
    expect(screen.getByText("1 draft show")).toBeTruthy();
    expect(screen.getByText(/^2 shows on /)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the calendar" }).getAttribute("href")).toContain(
      "/b/c/sessions?view=calendar",
    );
  });
});
