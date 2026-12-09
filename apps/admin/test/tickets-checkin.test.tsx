/**
 * Check-in and passes in the admin: a ticket checked in from its order on a list that may admit
 * it, with the decision said in words; a device paired with a code shown as a QR code, the names
 * profile closed to a role that cannot read orders; a pass's bookings under it on the order; and
 * the booking rules a pass type asks.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { bookingRow } from "../src/tickets/booking-rules.tsx";
import { CheckInDevicesScreen } from "../src/tickets/checkin-devices.tsx";
import { OrderScreen } from "../src/tickets/order.tsx";
import { edition, renderInApp } from "./render.tsx";

const at = "2027-01-01T00:00:00Z";
const ORDER = "00000000-0000-4000-8000-0000000000f1";
const PASS = "00000000-0000-4000-8000-0000000000f2";
const BOOKING = "00000000-0000-4000-8000-0000000000f3";
const SESSION = "00000000-0000-4000-8000-0000000000a1";
const SESSION_LIST = "00000000-0000-4000-8000-0000000000c1";
const EDITION_LIST = "00000000-0000-4000-8000-0000000000c2";

const ticket = (over: Record<string, unknown>) => ({
  orderId: ORDER,
  editionId: edition.id,
  ticketTypeId: "t1",
  listPrice: 0,
  discount: 0,
  price: 0,
  tax: 0,
  taxRate: 0,
  state: "valid",
  stockReleased: false,
  test: false,
  tokenVersion: 1,
  createdAt: at,
  ...over,
});

const detail = {
  order: {
    id: ORDER,
    eventId: "e1",
    editionId: edition.id,
    code: "ABC234",
    state: "paid",
    paymentStatus: "paid",
    source: "web",
    test: false,
    email: "ana@example.com",
    name: "Ana",
    answers: {},
    currency: "EUR",
    total: 0,
    paid: 0,
    refunded: 0,
    refundable: 0,
    tokenVersion: 1,
    needsReview: false,
    tickets: 2,
    createdAt: at,
    paidAt: at,
  },
  lines: [],
  tickets: [
    ticket({ id: BOOKING, name: "Adult", sessionId: SESSION, bookedWith: PASS }),
    ticket({ id: PASS, name: "Five films", lineId: "l1", pass: { uses: 1, maxUses: 5 } }),
  ],
  sessions: [{ id: SESSION, title: "Night film", startsAt: "2027-07-09T20:00:00Z" }],
  payments: [],
  refunds: [],
  attempts: [],
  disputes: [],
  ledger: [],
  audit: [],
};

const lists = [
  {
    id: SESSION_LIST,
    automatic: true,
    admits: { kind: "session", sessionShortId: 7 },
    sessionId: SESSION,
    validFrom: "2027-07-09T19:00:00Z",
    validUntil: "2027-07-09T23:00:00Z",
    fastMode: false,
  },
  {
    id: EDITION_LIST,
    name: "Main gate",
    automatic: false,
    admits: { kind: "edition" },
    fastMode: false,
  },
];

function serve(o: { invites?: Record<string, unknown>[] } = {}) {
  const admits: { listId: string; ticketId: string }[] = [];
  const pairings: Record<string, unknown>[] = [];
  const cancelled: string[] = [];
  let invites = o.invites ?? [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    const p = url.pathname;
    if (p === `/v1/orders/${ORDER}`) return json(detail);
    if (p === "/v1/checkin/overview") return json({ editionId: edition.id, lists });
    if (p === "/v1/checkin/scans") return json({ items: [] });
    if (p === "/v1/checkin/admit") {
      const body = JSON.parse(String(init?.body));
      admits.push(body);
      return json({
        outcome: "ok",
        nonce: "admin-nonce-0000000",
        recorded: true,
        ticket: {
          id: body.ticketId,
          typeShortId: 1,
          typeName: "Adult",
          sessionTitle: "Night film",
        },
      });
    }
    if (p === "/v1/checkin/devices") return json({ items: [] });
    if (p === "/v1/checkin/pairings" && init?.method !== "POST") return json({ items: invites });
    if (p === "/v1/checkin/pairings") {
      const body = JSON.parse(String(init?.body));
      pairings.push(body);
      return json(
        {
          id: "p1",
          token: "odeon_cp_x",
          expiresAt: new Date(Date.now() + (body.invite ? 172_800_000 : 300_000)).toISOString(),
          qr: '{"openodeonScan":1,"api":"http://localhost/v1","token":"odeon_cp_x"}',
          ...(body.invite ? { link: "http://localhost/scan/pair/odeon_cp_x" } : {}),
        },
        201,
      );
    }
    if (p.startsWith("/v1/checkin/pairings/") && init?.method === "DELETE") {
      const id = p.split("/").at(-1)!;
      cancelled.push(id);
      invites = invites.filter((i) => i.id !== id);
      return new Response(null, { status: 204 });
    }
    return json({ items: [], nextCursor: null });
  }) as typeof fetch;
  return { admits, pairings, cancelled };
}

describe("an order with a pass", () => {
  it("lists the pass's bookings under it, each saying what booked it", async () => {
    serve();
    renderInApp(<OrderScreen orderId={ORDER} />, { role: "sales", router: true });
    const rows = await screen.findAllByRole("row");
    const names = rows.slice(1).map((r) => within(r).getAllByRole("cell")[0]!.textContent);
    expect(names[0]).toContain("Five films");
    expect(names[0]).toContain("1 of 5 sessions booked");
    expect(names[1]).toContain("Booked with Five films");
  });

  it("checks a booking in on its session's list and says what was decided", async () => {
    const { admits } = serve();
    renderInApp(<OrderScreen orderId={ORDER} />, { role: "sales", router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Check in the ticket Adult" }));
    const dialog = await screen.findByRole("dialog");
    // Only the session's own list may admit a session ticket.
    const select = await within(dialog).findByRole("combobox", { name: "On the list" });
    expect(within(select).getAllByRole("option")).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "Check in" }));
    expect(await within(dialog).findByText("Checked in.")).toBeTruthy();
    expect(admits).toEqual([{ listId: SESSION_LIST, ticketId: BOOKING }]);
  });

  it("offers no check-in to a role without it", async () => {
    serve();
    renderInApp(<OrderScreen orderId={ORDER} />, {
      role: "sales",
      router: true,
      permissions: ["content:read", "orders:read"],
    });
    await screen.findAllByRole("row");
    expect(screen.queryByRole("button", { name: /Check in the ticket/ })).toBeNull();
  });
});

describe("pairing a device", () => {
  it("asks its name, then shows the code as a QR code with its expiry", async () => {
    const { pairings } = serve();
    renderInApp(<CheckInDevicesScreen />, { role: "sales", router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Pair a device" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Show the pairing code" }));
    expect(await within(dialog).findByText("Fill in this field.")).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: /Device name/ }), "Phone 3");
    await user.click(within(dialog).getByRole("button", { name: "Show the pairing code" }));
    expect(
      await within(dialog).findByRole("img", { name: "Pairing code for openodeon Scan" }),
    ).toBeTruthy();
    expect(within(dialog).getByText(/Expires in 4:5\d|Expires in 5:00/)).toBeTruthy();
    expect(pairings).toEqual([{ editionId: edition.id, name: "Phone 3", profile: "gate" }]);
  });

  it("makes an invite link to send, which closing the dialog leaves working", async () => {
    const { pairings, cancelled } = serve();
    renderInApp(<CheckInDevicesScreen />, { role: "sales", router: true });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Pair a device" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Send an invite link" }));
    expect(await within(dialog).findByText("Fill in this field.")).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: /Device name/ }), "Anna");
    await user.click(within(dialog).getByRole("button", { name: "Send an invite link" }));
    const link = await within(dialog).findByRole("textbox", { name: "Invite link" });
    expect(link).toHaveProperty("value", "http://localhost/scan/pair/odeon_cp_x");
    expect(within(dialog).getByRole("heading", { name: "Invite link for Anna" })).toBeTruthy();
    expect(within(dialog).queryByRole("img")).toBeNull();
    expect(pairings).toEqual([
      { editionId: edition.id, name: "Anna", profile: "gate", invite: true },
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cancelled).toEqual([]);
  });

  it("lists the invites not used yet, and cancels one after asking", async () => {
    const { cancelled } = serve({
      invites: [
        {
          id: "i1",
          name: "Anna",
          gate: "Gate B",
          profile: "gate",
          listIds: [],
          createdAt: "2027-07-01T10:00:00Z",
          expiresAt: "2027-07-03T10:00:00Z",
        },
      ],
    });
    renderInApp(<CheckInDevicesScreen />, { role: "sales", router: true });
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Invites not used yet" });
    expect(within(section).getByText("Anna")).toBeTruthy();
    expect(within(section).getByText("Gate B")).toBeTruthy();
    await user.click(within(section).getByRole("button", { name: "Cancel the invite for Anna" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Cancel the invite" }));
    await waitFor(() => expect(cancelled).toEqual(["i1"]));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Invites not used yet" })).toBeNull(),
    );
  });

  it("offers the names profile only to a role that reads orders", async () => {
    serve();
    renderInApp(<CheckInDevicesScreen />, {
      role: "sales",
      router: true,
      permissions: ["content:read", "checkin:scan"],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Pair a device" }));
    const names = await screen.findByRole("radio", { name: /Names and search/ });
    expect((names as HTMLInputElement).disabled).toBe(true);
    await waitFor(() => expect(screen.getByText(/Your role cannot read orders/)).toBeTruthy());
  });
});

describe("a pass's booking rules", () => {
  it("need a session type to book, and apply to edition types only", () => {
    expect(
      bookingRow.validate!({ scope: "edition", booking: { ticketTypeIds: [] } }),
    ).toHaveProperty("booking");
    expect(bookingRow.validate!({ scope: "edition", booking: { ticketTypeIds: ["t"] } })).toEqual(
      {},
    );
    expect(bookingRow.validate!({ scope: "edition" })).toEqual({});
    expect(bookingRow.validate!({ scope: "days", booking: { ticketTypeIds: [] } })).toEqual({});
  });
});
