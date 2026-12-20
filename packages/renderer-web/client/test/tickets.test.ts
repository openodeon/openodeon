// @vitest-environment jsdom
/**
 * The buyer's basket (`tickets/basket.ts`), and the link to the checkout every page of the site
 * holds (`basket-link.ts`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { enhance } from "../enhance.ts";
import { forget } from "../storage.ts";
import {
  applyQuery,
  BASKET_KEY,
  BASKET_TTL_MS,
  clock,
  emptyBasket,
  holdLeft,
  readBasket,
  setQuantity,
  writeBasket,
} from "../tickets/basket.ts";
import { load } from "./page.ts";

const EVENT = "e7e00000-0000-4000-8000-000000000001";
const PASS = "7e000000-0000-4000-8000-000000000001";
const ADULT = "7e000000-0000-4000-8000-000000000006";
const SESSION = "5e000000-0000-4000-8000-000000000001";

beforeEach(() => {
  localStorage.clear();
  forget();
});

describe("the basket", () => {
  it("takes sessions, pass quantities and a test key from the address", () => {
    const { basket, used } = applyQuery(
      emptyBasket(),
      new URLSearchParams(`session=${SESSION}&${PASS}=2&${ADULT}=1&nope=3&test=k1`),
      (id) => id === PASS,
    );
    expect(used).toBe(true);
    expect(basket.sessions).toEqual([SESSION]);
    expect(basket.lines).toEqual([{ ticketTypeId: PASS, quantity: 2 }]);
    expect(basket.testKey).toBe("k1");
    expect(applyQuery(emptyBasket(), new URLSearchParams("page=2"), () => true).used).toBe(false);
  });

  it("is stored per event, shared through localStorage, and forgotten when stale or unreadable", () => {
    const now = Date.now();
    writeBasket(EVENT, setQuantity(emptyBasket(now), PASS, undefined, 2), now);
    expect(readBasket(EVENT, now).lines).toEqual([{ ticketTypeId: PASS, quantity: 2 }]);
    expect(readBasket(EVENT, now + BASKET_TTL_MS + 1).lines).toEqual([]);
    localStorage.setItem(BASKET_KEY(EVENT), "{not json");
    expect(readBasket(EVENT).lines).toEqual([]);
    localStorage.setItem(
      BASKET_KEY(EVENT),
      JSON.stringify({
        v: 1,
        at: now,
        lines: [{ ticketTypeId: "x", quantity: 1 }],
        sessions: ["y"],
      }),
    );
    expect(readBasket(EVENT, now)).toMatchObject({ lines: [], sessions: [] });
    // An empty basket is removed.
    writeBasket(EVENT, emptyBasket());
    expect(localStorage.getItem(BASKET_KEY(EVENT))).toBeNull();
  });

  it("says the time a hold has left", () => {
    const b = {
      order: { token: "t", id: "i", heldUntil: new Date(100_000).toISOString(), lines: [] },
    };
    expect(holdLeft(b, 40_500)).toBe(59_500);
    expect(holdLeft(b, 200_000)).toBe(0);
    expect(holdLeft({}, 0)).toBeNull();
    expect(clock(59_500)).toBe("1:00");
    expect(clock(601_000)).toBe("10:01");
  });
});

describe("the link to the checkout", () => {
  const PAGE = `<html data-odeon-locale="en"><body><p class="basket-link-bar" data-odeon-basket="${EVENT}" hidden><a class="basket-link" href="/tickets" data-odeon-basket-held="Tickets held for {time}" data-one="# ticket in your basket" data-other="# tickets in your basket"></a></p></body></html>`;

  it("shows a live hold's time left, second by second", () => {
    vi.useFakeTimers({ now: 0 });
    try {
      writeBasket(
        EVENT,
        {
          ...emptyBasket(0),
          order: { token: "t", id: "i", heldUntil: new Date(125_000).toISOString(), lines: [] },
        },
        0,
      );
      load(PAGE);
      enhance(document);
      const link = document.querySelector("a.basket-link")!;
      expect(link.textContent).toBe("Tickets held for 2:05");
      vi.advanceTimersByTime(5000);
      expect(link.textContent).toBe("Tickets held for 2:00");
    } finally {
      vi.useRealTimers();
    }
  });
});
