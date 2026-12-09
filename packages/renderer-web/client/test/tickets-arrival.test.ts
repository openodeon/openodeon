// @vitest-environment jsdom
/**
 * A ready basket (`hold=1`, CONTRACT.md "In the apps"): the address's passes and session lines,
 * read and taken out of the address, held on arrival behind "Reserving your tickets…", and the
 * fall back to picking when the hold is refused. And the checkout's quantity steppers.
 */
import type { SessionItem, TicketTypeItem } from "@openodeon/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderCheckoutPage, type TicketCatalog } from "../../src/index.ts";
import {
  fixtureFeeds,
  fixtureSnapshot,
  NOW,
  resolver,
  translator,
  URLS,
} from "../../test/harness.ts";
import { memoryData } from "../../test/memory-data.ts";
import { forget } from "../storage.ts";
import { nextQuantity } from "../stepper.ts";
import { applyQuery, emptyBasket, readBasket, setQuantity } from "../tickets/basket.ts";
import { startCheckout } from "../tickets/checkout.ts";
import { load } from "./page.ts";

const PASS = "7e000000-0000-4000-8000-000000000001";
const GROUP = "7e000000-0000-4000-8000-000000000002";
const ADULT = "7e000000-0000-4000-8000-000000000006";
const CHILD = "7e000000-0000-4000-8000-000000000007";
const OTHER = "5e000000-0000-4000-8000-0000000000ff";
const CLAIM = "A".repeat(43);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forget();
});

describe("a step of a quantity", () => {
  it("goes from 0 to the fewest per order, back to 0 from there, and never above the most", () => {
    expect(nextQuantity(0, 1, 1, 10)).toBe(1);
    expect(nextQuantity(0, 1, 4, 10)).toBe(4);
    expect(nextQuantity(4, -1, 4, 10)).toBe(0);
    expect(nextQuantity(5, -1, 4, 10)).toBe(4);
    expect(nextQuantity(10, 1, 1, 10)).toBe(10);
    expect(nextQuantity(0, -1, 1, 10)).toBe(0);
    expect(nextQuantity(0, 1, 6, 4)).toBe(4);
  });
});

describe("the address of a ready basket", () => {
  const isPass = (id: string) => id === PASS || id === GROUP;
  const S1 = "5e000000-0000-4000-8000-000000000001";
  const S2 = "5e000000-0000-4000-8000-000000000002";
  const sells = (sid: string, id: string) => sid === S1 && (id === ADULT || id === CHILD);

  it("names a session's types after its session, and leaves out what it does not sell", () => {
    const { basket, used, hold } = applyQuery(
      emptyBasket(),
      new URLSearchParams(`session=${S1}&${ADULT}=2&${CHILD}=1&session=${S2}&${ADULT}=3&hold=1`),
      isPass,
      sells,
    );
    expect(used).toBe(true);
    expect(hold).toBe(true);
    expect(basket.sessions).toEqual([S1, S2]);
    expect(basket.lines).toEqual([
      { ticketTypeId: ADULT, sessionId: S1, quantity: 2 },
      { ticketTypeId: CHILD, sessionId: S1, quantity: 1 },
    ]);
    // Without a session before it, a session type is nothing.
    expect(
      applyQuery(emptyBasket(), new URLSearchParams(`${ADULT}=2`), isPass, sells).basket,
    ).toMatchObject({ lines: [] });
  });

  it("replaces the basket's lines with `hold=1`, and adds to them without it", () => {
    let before = setQuantity(emptyBasket(), GROUP, undefined, 2);
    before = { ...before, code: "SPRING", sessions: [S2] };
    const whole = applyQuery(before, new URLSearchParams(`${PASS}=1&hold=1`), isPass, sells);
    expect(whole.basket.lines).toEqual([{ ticketTypeId: PASS, quantity: 1 }]);
    expect(whole.basket.sessions).toEqual([]);
    // The buyer's code stays.
    expect(whole.basket.code).toBe("SPRING");
    const added = applyQuery(before, new URLSearchParams(`${PASS}=1`), isPass, sells);
    expect(added.hold).toBe(false);
    expect(added.basket.lines).toHaveLength(2);
    // Nothing to hold: no hold.
    expect(applyQuery(before, new URLSearchParams(`${PASS}=0&hold=1`), isPass, sells).hold).toBe(
      false,
    );
  });
});

type Answer = { status?: number; body?: unknown };

describe("the checkout given a ready basket", () => {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  let answers: Record<string, (body: Record<string, unknown> | null) => Answer>;

  afterEach(() => {
    vi.unstubAllGlobals();
    calls.length = 0;
  });

  function page() {
    const snapshot = fixtureSnapshot("en");
    const feeds = fixtureFeeds("en");
    const session = (feeds.sessions as SessionItem[])[0]!;
    const types = [
      { id: PASS, name: "Festival pass", price: 12050, scope: "edition", maxPerOrder: 4 },
      { id: GROUP, name: "Group pass", price: 30000, scope: "edition", minPerOrder: 3 },
      { id: ADULT, name: "Adult", price: 900, scope: "session" },
      { id: CHILD, name: "Child", price: 500, scope: "session" },
    ].map(
      (t, i) => ({ kind: "admission", position: i, status: "published", ...t }) as TicketTypeItem,
    );
    const data = memoryData({
      feeds: { ...feeds, "ticket-types": types },
      resolve: resolver(NOW),
    });
    const catalog = {
      eventId: snapshot.event.id,
      editionId: snapshot.event.editionId,
      open: true,
      locale: "en",
      currency: "EUR",
      questions: [],
      sessions: {
        [session.id]: [
          { ticketTypeId: ADULT, price: 900 },
          { ticketTypeId: CHILD, price: 500 },
        ],
      },
    } as TicketCatalog;
    const { html } = renderCheckoutPage({
      snapshot,
      data,
      catalog,
      api: "/_/api/v1/events/e1",
      orderBase: "/order",
      ticketBase: "/ticket",
      checkout: "/tickets",
      now: NOW,
      urls: URLS,
      assets: {},
      t: translator("en"),
      fromApp: {},
    });
    return { html, eventId: snapshot.event.id, sessionId: session.id };
  }

  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 200; i++) {
      if (done()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("the page did not get there");
  };
  const $ = <E extends Element = HTMLElement>(sel: string) => document.querySelector<E>(sel)!;

  function serve() {
    vi.stubGlobal("fetch", async (url: string, init: { method?: string; body?: string }) => {
      const path = new URL(url, "https://festival.example").pathname.replace(
        "/_/api/v1/events/e1",
        "",
      );
      const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ method: init.method ?? "GET", path, body });
      const a = answers[`${init.method ?? "GET"} ${path}`]?.(body) ?? { status: 404, body: {} };
      return new Response(JSON.stringify(a.body ?? {}), {
        status: a.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    });
  }

  const held = (lines: { ticketTypeId: string; sessionId?: string; quantity: number }[]) => ({
    id: "o1-id",
    token: "o1",
    state: "held",
    test: false,
    currency: "EUR",
    total: 2300,
    heldUntil: new Date(Date.now() + 600_000).toISOString(),
    lines: lines.map((l, i) => ({
      id: `l${i}`,
      ...l,
      name: l.ticketTypeId === ADULT ? "Adult" : "Child",
      listPrice: 900,
      discount: 0,
      price: 900,
      tax: 0,
      total: 900 * l.quantity,
      personalized: false,
    })),
    missing: [],
  });

  it("asks the holders' names in a group per type, each field named apart", async () => {
    const { html, sessionId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
      "GET /orders/challenge": () => ({ body: { challenge: "c", bits: 0 } }),
      "POST /orders": (b) => {
        const order = held(b!.lines as never);
        return {
          status: 201,
          body: { ...order, lines: order.lines.map((l) => ({ ...l, personalized: true })) },
        };
      },
    };
    serve();
    load(html, `/tickets?session=${sessionId}&${ADULT}=2&${CHILD}=1&hold=1&source=app`);
    startCheckout(document);
    await settle(() => !$("[data-tp-step=details]").hidden);
    const groups = [...document.querySelectorAll("[data-tp-holder-list] fieldset")];
    // A session's type is named with its session.
    expect(groups.map((g) => g.querySelector("legend")!.textContent)).toEqual([
      expect.stringMatching(/^Adult \(/),
      expect.stringMatching(/^Child \(/),
    ]);
    const labels = [...document.querySelectorAll<HTMLLabelElement>("[data-tp-holder-list] label")];
    // What shows: which ticket. What a screen reader names: the type too, so no two are alike.
    const shown = labels.map((l) =>
      [...l.childNodes]
        .filter((n) => !(n instanceof HTMLElement && n.classList.contains("visually-hidden")))
        .map((n) => n.textContent)
        .join(""),
    );
    expect(shown).toEqual([
      "Ticket 1: holder's name *",
      "Ticket 2: holder's name *",
      "Ticket 1: holder's name *",
    ]);
    const names = labels.map((l) => l.textContent);
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toMatch(/^Adult \(.*\) Ticket 1: holder's name/);
  });

  it("holds a session's lines on arrival, says it is reserving, and cleans the address", async () => {
    const { html, eventId, sessionId } = page();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
      "GET /orders/challenge": () => ({ body: { challenge: "c", bits: 0 } }),
      "POST /orders": (b) => ({ status: 201, body: held(b!.lines as never) }),
    };
    serve();
    // The hold waits until the reserving step was seen.
    const inner = globalThis.fetch as (url: string, init: { method?: string }) => Promise<Response>;
    vi.stubGlobal("fetch", async (url: string, init: { method?: string }) => {
      if (init.method === "POST" && String(url).endsWith("/orders")) await gate;
      return inner(url, init);
    });
    load(
      html,
      `/tickets?session=${sessionId}&${ADULT}=2&${CHILD}=1&${OTHER}=1&hold=1&source=app#claim=${CLAIM}`,
    );
    startCheckout(document);
    expect($("[data-tp-step=reserving]").hidden).toBe(false);
    expect($("[data-tp-step=pick]").hidden).toBe(true);
    expect($("[data-tp-code-box]").hidden).toBe(true);
    expect($("[data-tp-step=reserving]").textContent).toContain("Reserving your tickets…");
    // The address keeps `source` alone: the lines, `hold` and the claim are gone from it.
    expect(location.search).toBe("?source=app");
    expect(location.hash).toBe("");
    release();
    await settle(() => !$("[data-tp-step=details]").hidden);
    expect($("[data-tp-step=reserving]").hidden).toBe(true);
    expect($("[data-tp-code-box]").hidden).toBe(false);
    const hold = calls.find((c) => c.method === "POST" && c.path === "/orders")!;
    expect(hold.body).toMatchObject({
      source: "app",
      claimCode: CLAIM,
      lines: [
        { ticketTypeId: ADULT, sessionId, quantity: 2 },
        { ticketTypeId: CHILD, sessionId, quantity: 1 },
      ].sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId)),
    });
    expect(readBasket(eventId).order?.token).toBe("o1");
    // "Change tickets" still leads to picking, the lines there.
    $<HTMLButtonElement>("[data-tp-change]").click();
    expect($("[data-tp-step=pick]").hidden).toBe(false);
    expect($<HTMLInputElement>(`[data-tp-qty="${ADULT}"]`).value).toBe("2");
  });

  it("falls back to picking with the reason when the hold is refused", async () => {
    const { html, eventId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
      "GET /orders/challenge": () => ({ body: { challenge: "c", bits: 0 } }),
      "POST /orders": () => ({
        status: 409,
        body: { error: { code: "sold_out", lines: [{ index: 0, available: 0 }] } },
      }),
    };
    serve();
    load(html, `/tickets?${PASS}=2&hold=1&source=app`);
    startCheckout(document);
    await settle(() => !$("[data-tp-step=pick]").hidden);
    expect($("[data-tp-step=reserving]").hidden).toBe(true);
    expect($("[data-tp-alert]").hidden).toBe(false);
    expect($("[data-tp-alert]").textContent).toContain("Festival pass");
    // The choice stays, to change.
    expect(readBasket(eventId).lines).toEqual([{ ticketTypeId: PASS, quantity: 2 }]);
    expect($<HTMLInputElement>(`[data-tp-qty="${PASS}"]`).value).toBe("2");
  });

  it("fills the buyer's form from an app's verified address in the fragment, and keeps it editable", async () => {
    const { html, eventId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
    };
    serve();
    load(
      html,
      `/tickets?source=app#claim=${CLAIM}&email=ana%2Bfest%40example.org&name=Ana%20Mar%C3%ADa%20%26%20co`,
    );
    startCheckout(document);
    // Out of the address at once, kept for the tab.
    expect(location.hash).toBe("");
    expect(location.search).toBe("?source=app");
    expect(sessionStorage.getItem(`odeon.claim.${eventId}`)).toBe(CLAIM);
    expect($<HTMLInputElement>("#tp-email").value).toBe("ana+fest@example.org");
    expect($<HTMLInputElement>("#tp-name").value).toBe("Ana María & co");
    expect($<HTMLInputElement>("#tp-email").readOnly).toBe(false);
    // A reload of the tab (Stripe's cancel) fills it again; a value typed is never replaced.
    load(html, "/tickets?source=app");
    $<HTMLInputElement>("#tp-name").value = "Bea";
    startCheckout(document);
    expect($<HTMLInputElement>("#tp-email").value).toBe("ana+fest@example.org");
    expect($<HTMLInputElement>("#tp-name").value).toBe("Bea");
  });

  it("fills nothing outside an app, and takes the fragment out of the address all the same", () => {
    const { html, eventId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
    };
    serve();
    load(html, "/tickets#email=ana%40example.org&name=Ana");
    startCheckout(document);
    expect(location.hash).toBe("");
    expect($<HTMLInputElement>("#tp-email").value).toBe("");
    expect(sessionStorage.getItem(`odeon.prefill.${eventId}`)).toBeNull();
  });

  it("steps a quantity with − and +, from the fewest per order, and says it", async () => {
    const { html, eventId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
    };
    serve();
    load(html, "/tickets");
    startCheckout(document);
    await settle(() => !$("[data-tp-step=pick]").hidden);
    const plus = $<HTMLButtonElement>(`[aria-controls="tp-q-${GROUP}"][data-tp-by="1"]`);
    const minus = $<HTMLButtonElement>(`[aria-controls="tp-q-${GROUP}"][data-tp-by="-1"]`);
    expect(minus.disabled).toBe(true);
    expect(plus.getAttribute("aria-label")).toBe("One more: Group pass");
    plus.click();
    expect(readBasket(eventId).lines).toEqual([{ ticketTypeId: GROUP, quantity: 3 }]);
    expect($<HTMLInputElement>(`#tp-q-${GROUP}`).value).toBe("3");
    expect(minus.disabled).toBe(false);
    expect($(`[data-tp-type="${GROUP}"]`).hasAttribute("data-tp-chosen")).toBe(true);
    await settle(() => $("[data-tp-live]").textContent === "3 × Group pass");
    expect($("[data-tp-estimate-amount]").textContent).toBe("€900");
    minus.click();
    expect(readBasket(eventId).lines).toEqual([]);
    // The most per order stops the +.
    const passPlus = $<HTMLButtonElement>(`[aria-controls="tp-q-${PASS}"][data-tp-by="1"]`);
    for (let i = 0; i < 6; i++) passPlus.click();
    expect(readBasket(eventId).lines).toEqual([{ ticketTypeId: PASS, quantity: 4 }]);
    expect(passPlus.disabled).toBe(true);
  });

  it("empties the basket from picking, and Undo puts it back", async () => {
    const { html, eventId, sessionId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
    };
    serve();
    load(html, `/tickets?session=${sessionId}&${ADULT}=2&${PASS}=1`);
    startCheckout(document);
    await settle(() => !$("[data-tp-step=pick]").hidden);
    const empty = $<HTMLButtonElement>("[data-tp-empty-basket]");
    expect(empty.hidden).toBe(false);
    expect($("[data-tp-progress=pick]").getAttribute("aria-current")).toBe("step");
    empty.click();
    await settle(() => !$("[data-tp-alert]").hidden);
    expect(readBasket(eventId).lines).toEqual([]);
    expect(readBasket(eventId).sessions).toEqual([]);
    expect(empty.hidden).toBe(true);
    expect($("[data-tp-alert]").textContent).toContain("Your basket is empty.");
    $<HTMLButtonElement>("[data-tp-alert] button").click();
    expect(readBasket(eventId).sessions).toEqual([sessionId]);
    expect($<HTMLInputElement>(`[data-tp-qty="${ADULT}"]`).value).toBe("2");
    expect($<HTMLInputElement>(`[data-tp-qty="${PASS}"]`).value).toBe("1");
  });

  it("cancels a held order after asking: released on the server, the basket emptied, said for the app", async () => {
    const { html, eventId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
      "GET /orders/challenge": () => ({ body: { challenge: "c", bits: 0 } }),
      "POST /orders": (b) => ({ status: 201, body: held(b!.lines as never) }),
      "DELETE /orders/o1": () => ({ status: 200 }),
    };
    serve();
    load(html, `/tickets?${PASS}=2&hold=1&source=app`);
    startCheckout(document);
    await settle(() => !$("[data-tp-step=details]").hidden);
    expect($("[data-tp-progress=details]").getAttribute("aria-current")).toBe("step");
    const cancel = $<HTMLButtonElement>("[data-tp-release]");
    cancel.click();
    // Asked first, the safe answer focused; "Keep" leaves everything as it was.
    expect($("[data-tp-release-ask]").hidden).toBe(false);
    expect(cancel.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe($("[data-tp-release-keep]"));
    $<HTMLButtonElement>("[data-tp-release-keep]").click();
    expect($("[data-tp-release-ask]").hidden).toBe(true);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    cancel.click();
    $<HTMLButtonElement>("[data-tp-release-confirm]").click();
    await settle(() => !$("[data-tp-step=pick]").hidden);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/orders/o1"]);
    const basket = readBasket(eventId);
    expect(basket.order).toBeUndefined();
    expect(basket.lines).toEqual([]);
    expect($("[data-tp-alert]").textContent).toContain("went back on sale");
    expect($("[data-tp-alert]").textContent).toContain("go back to the app");
  });

  it("names a free order's button for what it does, and lists only the lines that are short", async () => {
    const { html } = page();
    let refused = false;
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
      "GET /orders/challenge": () => ({ body: { challenge: "c", bits: 0 } }),
      "POST /orders": (b) => {
        if (!refused) {
          refused = true;
          return {
            status: 409,
            body: {
              error: {
                code: "stock_short",
                lines: [
                  { index: 0, available: 1 },
                  { index: 1, available: 5 },
                ],
              },
            },
          };
        }
        return { status: 201, body: { ...held(b!.lines as never), total: 0 } };
      },
    };
    serve();
    load(html, `/tickets?${PASS}=2&${GROUP}=3`);
    startCheckout(document);
    await settle(() => !$("[data-tp-step=pick]").hidden);
    $<HTMLButtonElement>("[data-tp-hold]").click();
    await settle(() => !$("[data-tp-alert]").hidden);
    const short = [...document.querySelectorAll("[data-tp-alert] li")].map((li) => li.textContent);
    expect(short).toHaveLength(1);
    $<HTMLButtonElement>("[data-tp-alert] .cta").click();
    // What is left is held after the server's short pause (`SHORT_PAUSE_MS`).
    await new Promise((r) => setTimeout(r, 1800));
    await settle(() => !$("[data-tp-step=details]").hidden);
    expect($("[data-tp-pay]").textContent).toBe("Get my tickets");
  });

  it("stops its clocks and leaves its listeners when destroyed, once or twice", async () => {
    const { html, eventId } = page();
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
    };
    serve();
    const availabilityReads = () => calls.filter((c) => c.path === "/availability").length;
    // jsdom's document is not visible, and the availability is read only on a page that is.
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    vi.useFakeTimers();
    try {
      load(html, "/tickets");
      const checkout = startCheckout(document);
      await vi.advanceTimersByTimeAsync(100);
      expect(availabilityReads()).toBe(1);
      // What is left running: the hold's clock (1 s) and the availability's (30 s).
      expect(vi.getTimerCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(availabilityReads()).toBe(2);
      $<HTMLButtonElement>(`[data-tp-type="${PASS}"] [data-tp-by="1"]`).click();
      expect(readBasket(eventId).lines).toEqual([{ ticketTypeId: PASS, quantity: 1 }]);
      await vi.advanceTimersByTimeAsync(100);
      expect(vi.getTimerCount()).toBe(2);

      checkout.destroy();
      expect(vi.getTimerCount()).toBe(0);
      expect(() => checkout.destroy()).not.toThrow();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(availabilityReads()).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
      // The document's listeners are gone with the clocks.
      $<HTMLButtonElement>(`[data-tp-type="${PASS}"] [data-tp-by="1"]`).click();
      expect(readBasket(eventId).lines).toEqual([{ ticketTypeId: PASS, quantity: 1 }]);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(document, "visibilityState");
    }
  });
});
