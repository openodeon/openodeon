// @vitest-environment jsdom
/**
 * The buyer's basket (`tickets/basket.ts`), the QR code of a ticket (`tickets/qr.ts`), and the
 * link to the checkout every page of the site holds (`basket-link.ts`).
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
  holdLines,
  readBasket,
  removeSession,
  sameLines,
  setQuantity,
  ticketCount,
  writeBasket,
} from "../tickets/basket.ts";
import { QUIET_ZONE, qrPath, qrSvg } from "../tickets/qr.ts";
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

  it("keeps a session's lines while the session is in it, and drops them with it", () => {
    let b = applyQuery(
      emptyBasket(),
      new URLSearchParams(`session=${SESSION}`),
      () => false,
    ).basket;
    b = setQuantity(b, ADULT, SESSION, 3);
    b = setQuantity(b, PASS, undefined, 1);
    expect(ticketCount(b)).toBe(4);
    b = setQuantity(b, ADULT, SESSION, 0);
    expect(b.lines).toHaveLength(2);
    expect(holdLines(b)).toEqual([{ ticketTypeId: PASS, quantity: 1 }]);
    b = setQuantity(b, ADULT, SESSION, 2);
    b = removeSession(b, SESSION);
    expect(b.sessions).toEqual([]);
    expect(b.lines).toEqual([{ ticketTypeId: PASS, quantity: 1 }]);
    // A pass at 0 leaves.
    expect(setQuantity(b, PASS, undefined, 0).lines).toEqual([]);
  });

  it("compares lines whatever their order", () => {
    const a = [
      { ticketTypeId: PASS, quantity: 1 },
      { ticketTypeId: ADULT, sessionId: SESSION, quantity: 2 },
    ];
    expect(sameLines(a, [...a].reverse())).toBe(true);
    expect(sameLines(a, [{ ...a[0]!, quantity: 2 }, a[1]!])).toBe(false);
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

describe("a ticket's QR code", () => {
  const SECRET = "NCFOXN%TS3DH3ZSUZK+.V0ETD%65NL-AH-R6IOOK.IVQ4L%C8QN.8:-BCLVSDP-%UNW%2QO.6";

  it("has a quiet zone of four modules round the code", () => {
    const { size, d } = qrPath(SECRET);
    const coords = [...d.matchAll(/M(\d+) (\d+)h(\d+)/g)].map((m) => m.slice(1).map(Number));
    expect(Math.min(...coords.map(([x]) => x!))).toBe(QUIET_ZONE);
    expect(Math.min(...coords.map(([, y]) => y!))).toBe(QUIET_ZONE);
    expect(Math.max(...coords.map(([x, , w]) => x! + w!))).toBe(size - QUIET_ZONE);
  });

  it("is black on an opaque white square, named for a screen reader", () => {
    const svg = qrSvg(document, SECRET, "QR code of ticket Pass");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("QR code of ticket Pass");
    const [ground, modules] = svg.children;
    expect(ground!.getAttribute("fill")).toBe("#fff");
    expect(ground!.getAttribute("width")).toBe(svg.getAttribute("viewBox")!.split(" ")[2]);
    expect(modules!.getAttribute("fill")).toBe("#000");
  });
});

describe("the link to the checkout", () => {
  const PAGE = `<html data-odeon-locale="en"><body><p class="basket-link-bar" data-odeon-basket="${EVENT}" hidden><a class="basket-link" href="/tickets" data-odeon-basket-held="Tickets held for {time}" data-one="# ticket in your basket" data-other="# tickets in your basket"></a></p></body></html>`;

  it("stays hidden without a basket", () => {
    load(PAGE);
    enhance(document);
    expect(document.querySelector<HTMLElement>("[data-odeon-basket]")!.hidden).toBe(true);
  });

  it("counts the tickets in the basket in the locale's plural form", () => {
    writeBasket(EVENT, setQuantity(emptyBasket(), PASS, undefined, 1));
    load(PAGE);
    enhance(document);
    const bar = document.querySelector<HTMLElement>("[data-odeon-basket]")!;
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toBe("1 ticket in your basket");
    writeBasket(EVENT, setQuantity(emptyBasket(), PASS, undefined, 3));
    enhance(document);
    expect(bar.textContent).toBe("3 tickets in your basket");
  });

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
  it("empties the basket, says so, and offers Undo for 10 seconds; a held order has no Empty", () => {
    vi.useFakeTimers({ now: 0 });
    try {
      const page = PAGE.replace(
        "</a></p>",
        '</a><button type="button" data-odeon-basket-empty hidden>Empty basket</button><span role="status" data-odeon-basket-note></span><button type="button" data-odeon-basket-undo hidden>Undo</button></p>',
      ).replace("hidden>", 'data-emptied="Your basket is empty." hidden>');
      writeBasket(EVENT, { ...setQuantity(emptyBasket(0), PASS, undefined, 2), code: "SPRING" }, 0);
      load(page);
      enhance(document);
      const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
      expect($("[data-odeon-basket-empty]").hidden).toBe(false);
      $("[data-odeon-basket-empty]").click();
      expect(readBasket(EVENT, 0).lines).toEqual([]);
      // The code is no ticket: it stays.
      expect(readBasket(EVENT, 0).code).toBe("SPRING");
      expect($("[data-odeon-basket]").hidden).toBe(false);
      expect($("a.basket-link").hidden).toBe(true);
      expect($("[data-odeon-basket-note]").textContent).toBe("Your basket is empty.");
      expect(document.activeElement).toBe($("[data-odeon-basket-undo]"));
      $("[data-odeon-basket-undo]").click();
      expect(readBasket(EVENT, 0).lines).toEqual([{ ticketTypeId: PASS, quantity: 2 }]);
      expect($("a.basket-link").textContent).toBe("2 tickets in your basket");
      $("[data-odeon-basket-empty]").click();
      vi.advanceTimersByTime(11_000);
      expect($("[data-odeon-basket]").hidden).toBe(true);
      // While an order is held, the bar is the way to it, and has no Empty.
      writeBasket(
        EVENT,
        {
          ...setQuantity(emptyBasket(11_000), PASS, undefined, 1),
          order: { token: "t", id: "i", heldUntil: new Date(200_000).toISOString(), lines: [] },
        },
        11_000,
      );
      enhance(document);
      expect($("[data-odeon-basket-empty]").hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
