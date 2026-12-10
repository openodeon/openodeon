/** The list of events: each card is named after its event, the slug under it. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RESOURCES } from "../src/content/resources.ts";
import { useT } from "../src/i18n/i18n.tsx";
import { VenueWords } from "../src/i18n/venue.tsx";
import { EditionFormPage, EventFormPage, EventsPage } from "../src/routes/events.tsx";
import { event, mockFetch, renderInApp, venueCtx } from "./render.tsx";

const chanclachella = {
  ...event,
  id: "00000000-0000-4000-8000-0000000000a1",
  name: { en: "Chanclachella" },
  slug: "chanclachella",
};
const fresh = {
  ...event,
  id: "00000000-0000-4000-8000-0000000000a2",
  name: { en: "Cannes-sur-Meuse" },
  slug: "cannes-sur-meuse",
};
const chanclachellaEdition = {
  id: "00000000-0000-4000-8000-0000000000b1",
  eventId: chanclachella.id,
  name: { en: "2027" },
  startsOn: "2027-08-16",
  endsOn: "2027-08-21",
  timeZone: "Europe/Madrid",
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
};

/** `GET /v1/usage` with a limit on events, or none. */
const usage = (events: number, limit: number | null) => ({
  limits: {
    custom_domains: null,
    storage_bytes: null,
    events: limit,
    members: null,
    live_streams: null,
  },
  usage: { custom_domains: 0, storage_bytes: 0, events, members: 0, live_streams: 0 },
  nextEditions: [],
});

function api(limit: number | null = null) {
  mockFetch({
    "/v1/events": { items: [chanclachella, fresh], nextCursor: null },
    "/v1/editions": { items: [chanclachellaEdition], nextCursor: null },
    "/v1/usage": usage(2, limit),
  });
}

describe("EventsPage", () => {
  it("opens an event at its current edition, as the server names it", async () => {
    const next = {
      ...chanclachellaEdition,
      id: "00000000-0000-4000-8000-0000000000b2",
      name: { en: "2028" },
      startsOn: "2028-08-16",
      endsOn: "2028-08-21",
    };
    mockFetch({
      "/v1/events": {
        items: [{ ...chanclachella, resolvedEditionId: chanclachellaEdition.id }],
        nextCursor: null,
      },
      "/v1/editions": { items: [next, chanclachellaEdition], nextCursor: null },
      "/v1/usage": usage(1, null),
    });
    renderInApp(<EventsPage />, { router: true });
    const title = await screen.findByRole("link", { name: "Chanclachella" });
    expect(title.getAttribute("href")).toBe(
      `/o/test/e/chanclachella/ed/${chanclachellaEdition.id}`,
    );
    expect(title.closest("li")!.textContent).toContain("2 editions");
  });

  it("names an event with its own name, with the slug as a quiet line", async () => {
    api();
    renderInApp(<EventsPage />, { router: true });
    const title = await screen.findByRole("link", { name: "Chanclachella" });
    expect(title.getAttribute("href")).toBe(
      `/o/test/e/chanclachella/ed/${chanclachellaEdition.id}`,
    );
    const card = title.closest("li")!;
    expect(card.textContent).toContain("chanclachella");
    expect(card.textContent).toContain("1 edition");
    expect(card.textContent).toContain("Time zone: Europe/Madrid");
    expect(card.textContent).not.toContain("No edition yet");
    // No slug as a link of its own.
    expect(screen.queryByRole("link", { name: "chanclachella" })).toBeNull();
  });

  it("offers to create the first edition of an event without one", async () => {
    api();
    renderInApp(<EventsPage />, { router: true });
    const title = await screen.findByRole("link", { name: "Cannes-sur-Meuse" });
    expect(title.getAttribute("href")).toBe("/o/test/e/cannes-sur-meuse");
    const card = title.closest("li")!;
    expect(card.textContent).toContain("No edition yet.");
    const create = screen.getByRole("link", { name: "Create the first edition" });
    expect(create.getAttribute("href")).toBe("/o/test/e/cannes-sur-meuse/editions/new");
  });

  it("does not offer a viewer to create an edition", async () => {
    api();
    renderInApp(<EventsPage />, { router: true, role: "viewer" });
    const title = await screen.findByRole("link", { name: "Cannes-sur-Meuse" });
    expect(title.closest("li")!.textContent).toContain("No edition yet.");
    expect(screen.queryByRole("link", { name: "Create the first edition" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New event" })).toBeNull();
  });

  it("offers a new event below the plan's limit, and without one", async () => {
    api(3);
    renderInApp(<EventsPage />, { router: true, contactUrl: "https://example.test/plans" });
    await screen.findByRole("link", { name: "Cannes-sur-Meuse" });
    expect(screen.getByRole("link", { name: "New event" }).getAttribute("href")).toBe(
      "/o/test/events/new",
    );
    expect(screen.queryByTestId("events-used-up")).toBeNull();
  });

  it("says the plan's events are used up at the limit, with the way to more", async () => {
    api(2);
    renderInApp(<EventsPage />, {
      router: true,
      contactUrl: "https://example.test/plans?from=admin",
    });
    const note = await screen.findByTestId("events-used-up");
    expect(note.textContent).toContain("as many events as its plan allows");
    expect(screen.queryByRole("link", { name: "New event" })).toBeNull();
    const more = screen.getByRole("link", { name: "Get more events" });
    expect(more.getAttribute("href")).toBe("https://example.test/plans?from=admin&org=test");
  });

  it("speaks of no edition on a venue's card", async () => {
    const hall = { ...fresh, perpetual: true, resolvedEditionId: chanclachellaEdition.id };
    const { startsOn: _s, endsOn: _e, ...dateless } = chanclachellaEdition;
    mockFetch({
      "/v1/events": { items: [hall], nextCursor: null },
      "/v1/editions": { items: [{ ...dateless, eventId: hall.id }], nextCursor: null },
      "/v1/usage": usage(1, null),
    });
    renderInApp(<EventsPage />, { router: true });
    const title = await screen.findByRole("link", { name: "Cannes-sur-Meuse" });
    const card = title.closest("li")!;
    expect(card.textContent).not.toContain("edition");
    expect(card.textContent).toContain("Time zone: Europe/Madrid");
  });

  it("says so without a link when the install names no contact", async () => {
    api(2);
    renderInApp(<EventsPage />, { router: true });
    const note = await screen.findByTestId("events-used-up");
    expect(note.querySelector("a")).toBeNull();
    expect(screen.queryByRole("link", { name: "New event" })).toBeNull();
  });
});

describe("EditionFormPage", () => {
  it("says what an edition's name is for, and asks before naming one like its event", async () => {
    const calls = mockFetch({});
    renderInApp(<EditionFormPage />, { router: true });
    const name = await screen.findByRole("textbox", { name: /Name/ });
    expect(screen.getByText(/What tells this edition apart/)).toBeTruthy();
    fireEvent.change(name, { target: { value: " fest" } });
    fireEvent.change(screen.getByLabelText(/First day/), { target: { value: "2027-07-09" } });
    fireEvent.change(screen.getByLabelText(/Last day/), { target: { value: "2027-07-11" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Name the edition like the event?")).toBeTruthy();
    expect(calls.some((c) => c.init?.method === "POST")).toBe(false);
    // Another name is saved without the question.
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    fireEvent.change(name, { target: { value: "2027" } });
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("EventFormPage", () => {
  it("creates a venue with the time zone of its programme, sent as its edition", async () => {
    const calls = mockFetch({});
    renderInApp(<EventFormPage />, { router: true });
    expect(screen.queryByLabelText(/^Time zone/)).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: /Year-round venue/ }));
    expect(await screen.findByLabelText(/^Time zone/)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
      target: { value: "The Hall" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /Slug/ }), {
      target: { value: "the-hall" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));
    const body = JSON.parse(String(calls.find((c) => c.init?.method === "POST")!.init!.body));
    expect(body).toMatchObject({ perpetual: true, edition: { timeZone: expect.any(String) } });
  });

  it("shows how a stored event runs without letting it change", async () => {
    mockFetch({ "/v1/events": { items: [event], nextCursor: null } });
    renderInApp(<EventFormPage eventSlug={event.slug} />, { router: true });
    const dated = (await screen.findByRole("radio", {
      name: /Dated editions/,
    })) as HTMLInputElement;
    expect(dated.disabled).toBe(true);
  });

  it("takes the short name once: a new event's form says so, a stored event's does not change it", async () => {
    mockFetch({ "/v1/events": { items: [event], nextCursor: null } });
    const stored = renderInApp(<EventFormPage eventSlug={event.slug} />, { router: true });
    const slug = (await screen.findByRole("textbox", { name: /Slug/ })) as HTMLInputElement;
    expect(slug.disabled || slug.readOnly).toBe(true);
    stored.unmount();
    renderInApp(<EventFormPage />, { router: true });
    expect(await screen.findByText(/it cannot be changed afterwards/)).toBeTruthy();
    const fresh = screen.getByRole("textbox", { name: /Slug/ }) as HTMLInputElement;
    expect(fresh.disabled || fresh.readOnly).toBe(false);
  });
});

describe("a venue", () => {
  it("edits its one edition's time zone as a tab of the event's settings", async () => {
    mockFetch({});
    renderInApp(<EditionFormPage />, { router: true, ctx: venueCtx });
    expect(await screen.findByRole("link", { name: "Time" })).toBeTruthy();
    expect(screen.getByLabelText(/^Time zone/)).toBeTruthy();
    expect(screen.queryByLabelText(/First day/)).toBeNull();
    expect(screen.queryByRole("textbox", { name: /^Name/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("calls its sessions shows", () => {
    const sessions = RESOURCES.find((r) => r.key === "sessions")!;
    function Label() {
      return <p>{useT()(sessions.many)}</p>;
    }
    renderInApp(
      <VenueWords venue>
        <Label />
      </VenueWords>,
    );
    expect(screen.getByText("Shows")).toBeTruthy();
  });
});
