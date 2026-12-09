/**
 * Ticketing in the admin: prices typed in the currency's major unit and sent in its minor unit,
 * Stripe's names of a key's permissions, and a session's Tickets part, which says what the session
 * sells and sends only what changed.
 */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { stripePermission } from "../src/tickets/stripe-connection/model.ts";
import { formatMoney, inputToMinor, minorToInput } from "../src/tickets/money.ts";
import { SessionTicketsCard } from "../src/tickets/session-tickets.tsx";
import { edition, renderInApp } from "./render.tsx";

describe("prices", () => {
  it("are typed in the major unit, with a comma or a dot, at most the currency's decimals", () => {
    expect(inputToMinor("12", "EUR")).toBe(1200);
    expect(inputToMinor("12.5", "EUR")).toBe(1250);
    expect(inputToMinor(" 8,50 ", "EUR")).toBe(850);
    expect(inputToMinor("1500", "JPY")).toBe(1500);
    expect(inputToMinor("1.5", "JPY")).toBeNull();
    expect(inputToMinor("1.234", "KWD")).toBe(1234);
    expect(inputToMinor("12.345", "EUR")).toBeNull();
    expect(inputToMinor("-3", "EUR")).toBeNull();
    expect(inputToMinor("abc", "EUR")).toBeNull();
    expect(inputToMinor("", "EUR")).toBeUndefined();
    expect(inputToMinor("2000000", "EUR")).toBeNull();
  });

  it("show in the major unit", () => {
    expect(minorToInput(1250, "EUR")).toBe("12.50");
    expect(minorToInput(1500, "JPY")).toBe("1500");
    expect(formatMoney(1250, "EUR", "en")).toBe("€12.50");
    expect(formatMoney(0, "EUR", "en")).toBe("€0.00");
  });
});

describe("a restricted key's permissions", () => {
  it("are named as Stripe's dashboard names them", () => {
    expect(stripePermission("checkout_sessions_write")).toBe("Checkout Sessions: Write");
    expect(stripePermission("webhook_endpoints_read")).toBe("Webhook Endpoints: Read");
    expect(stripePermission("something_else")).toBe("something_else");
  });
});

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const ADULT = "00000000-0000-4000-8000-0000000000b1";
const STUDENT = "00000000-0000-4000-8000-0000000000b2";
const LIST = "00000000-0000-4000-8000-0000000000c1";
const SALES = "00000000-0000-4000-8000-0000000000d1";
const stamp = { schemaVersion: 1, editionId: edition.id, createdAt: "2027-01-01T00:00:00Z" };
const type = (id: string, name: string) => ({
  ...stamp,
  id,
  name: { en: name },
  kind: "admission",
  scope: "session",
  price: 0,
  position: 0,
  status: "published",
  updatedAt: "2027-01-01T00:00:00Z",
});
const sales = {
  ...stamp,
  id: SALES,
  sessionId: SESSION,
  priceListId: LIST,
  capacity: 120,
  allocationId: "00000000-0000-4000-8000-0000000000e1",
  updatedAt: "2027-01-01T00:00:00Z",
};

/** The API of one session that sells with a price list, and what was sent to it. */
function serve() {
  const sent: { method: string; path: string; body: unknown; ifMatch: string | null }[] = [];
  const page = (items: unknown[]) => ({ items, nextCursor: null });
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const json = (v: unknown) =>
      new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
    if (method !== "GET") {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      sent.push({
        method,
        path: url.pathname,
        body,
        ifMatch: new Headers(init?.headers).get("if-match"),
      });
      return json({ ...sales, ...body, updatedAt: "2027-01-02T00:00:00Z" });
    }
    if (url.pathname === "/v1/ticket-settings")
      return json(page([{ ...stamp, id: "s1", currency: "EUR", updatedAt: stamp.createdAt }]));
    if (url.pathname === "/v1/session-tickets") return json(page([sales]));
    if (url.pathname === "/v1/ticket-types")
      return json(page([type(ADULT, "Adult"), type(STUDENT, "Student")]));
    if (url.pathname === "/v1/price-lists")
      return json(
        page([
          {
            ...stamp,
            id: LIST,
            name: "Standard",
            prices: [
              { ticketTypeId: ADULT, price: 1200 },
              { ticketTypeId: STUDENT, price: 850 },
            ],
            updatedAt: stamp.createdAt,
          },
        ]),
      );
    return json(page([]));
  }) as typeof fetch;
  return sent;
}

describe("a session's tickets", () => {
  it("say what the session sells, and save only what changed, with its version", async () => {
    const sent = serve();
    renderInApp(<SessionTicketsCard sessionId={SESSION} placeId={undefined} />, {
      role: "sales",
      router: true,
    });
    expect(await screen.findByText("Sells: Adult €12.00 and Student €8.50")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("switch", { name: "Sell Adult for this session" }));
    await user.type(screen.getByLabelText("Price of Student for this session"), "6");
    expect(screen.getByText("Sells: Student €6.00")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save the tickets" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      method: "PATCH",
      path: `/v1/session-tickets/${SALES}`,
      body: {
        overrides: [
          { ticketTypeId: ADULT, disabled: true },
          { ticketTypeId: STUDENT, price: 600 },
        ].sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId)),
      },
      ifMatch: sales.updatedAt,
    });
  });

  it("refuses a price that cannot be read, and says why", async () => {
    const sent = serve();
    renderInApp(<SessionTicketsCard sessionId={SESSION} placeId={undefined} />, {
      role: "sales",
      router: true,
    });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Price of Adult for this session"), "1.234");
    expect(screen.getByText("Enter an amount in EUR, with at most 2 decimals.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save the tickets" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(sent).toHaveLength(0);
  });
});
