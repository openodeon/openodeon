// @vitest-environment jsdom
/**
 * A code on the checkout (F2): what the basket keeps of it, the prices it shows before holding
 * (`tickets/code.ts`), and the checkout's script with the code field, against the page the
 * renderer writes and a ticketing API answered here.
 */
import type { TicketTypeItem } from "@openodeon/schema";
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
import {
  applyQuery,
  emptyBasket,
  keepLines,
  readBasket,
  setQuantity,
  writeBasket,
} from "../tickets/basket.ts";
import { startCheckout } from "../tickets/checkout.ts";
import { codePriceOf, estimateTotal, type CodeCheck } from "../tickets/code.ts";
import { load } from "./page.ts";

const PASS = "7e000000-0000-4000-8000-000000000001";
const DAY = "7e000000-0000-4000-8000-000000000002";
const CREW = "7e000000-0000-4000-8000-000000000009";
const SESSION = "5e000000-0000-4000-8000-000000000001";

beforeEach(() => {
  localStorage.clear();
  forget();
});

const CHECK: CodeCheck = {
  valid: true,
  code: "SPRING",
  effect: "percent",
  value: 20,
  prices: [
    { ticketTypeId: PASS, listPrice: 12050, price: 9640, discount: 2410, state: "onSale" },
    { ticketTypeId: CREW, listPrice: 5000, price: 4000, discount: 1000, state: "fewLeft" },
  ],
  unlocked: [{ id: CREW, name: "Crew pass", scope: "edition", price: 5000 }],
};

describe("the basket's code", () => {
  it("comes from the address, trimmed, and is kept with the basket", () => {
    const { basket, used } = applyQuery(
      emptyBasket(),
      new URLSearchParams("code=%20spring%20"),
      () => false,
    );
    expect(used).toBe(true);
    expect(basket.code).toBe("spring");
    writeBasket("e1", basket);
    expect(readBasket("e1").code).toBe("spring");
    // A code alone keeps the basket; one too long is none.
    expect(
      applyQuery(emptyBasket(), new URLSearchParams(`code=${"A".repeat(61)}`), () => false),
    ).toMatchObject({ used: true, basket: { lines: [] } });
    expect(
      applyQuery(emptyBasket(), new URLSearchParams(`code=${"A".repeat(61)}`), () => false).basket
        .code,
    ).toBeUndefined();
  });

  it("takes out the lines of the types it alone sold when it goes", () => {
    let b = setQuantity(emptyBasket(), PASS, undefined, 1);
    b = setQuantity(b, CREW, undefined, 2);
    expect(keepLines(b, (id) => id !== CREW).lines).toEqual([{ ticketTypeId: PASS, quantity: 1 }]);
  });
});

describe("prices before holding", () => {
  const list = (id: string) => ({ [PASS]: 12050, [DAY]: 4500 })[id];

  it("are the list prices without a code, and the code's for the tickets it covers", () => {
    const lines = [
      { ticketTypeId: PASS, quantity: 2 },
      { ticketTypeId: DAY, quantity: 1 },
    ];
    expect(estimateTotal(lines, list, null, () => false)).toEqual({ total: 28600, discount: 0 });
    expect(estimateTotal(lines, list, CHECK, (id) => id === CREW)).toEqual({
      total: 2 * 9640 + 4500,
      discount: 2 * 2410,
    });
    expect(codePriceOf(CHECK, PASS)?.price).toBe(9640);
    expect(codePriceOf(CHECK, PASS, SESSION)).toBeUndefined();
  });

  it("give the code to the tickets that need it first, then to others while its limit lasts", () => {
    const limited = { ...CHECK, maxPerOrder: 2 };
    const lines = [
      { ticketTypeId: PASS, quantity: 2 },
      { ticketTypeId: CREW, quantity: 1 },
    ];
    // The crew pass takes one use, one pass the other; the second pass pays its list price.
    expect(estimateTotal(lines, list, limited, (id) => id === CREW)).toEqual({
      total: 4000 + 9640 + 12050,
      discount: 1000 + 2410,
    });
  });
});

type Answer = { status?: number; body?: unknown; headers?: Record<string, string> };

describe("the checkout's code field", () => {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  let answers: Record<string, (body: Record<string, unknown> | null) => Answer>;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function page() {
    const snapshot = fixtureSnapshot("en");
    const types = [
      { id: PASS, name: "Festival pass", price: 12050, scope: "edition" },
      { id: DAY, name: "Friday", price: 4500, scope: "days", days: ["2027-07-09"] },
    ].map(
      (t, i) =>
        ({
          kind: "admission",
          position: i,
          status: "published",
          ...t,
        }) as TicketTypeItem,
    );
    const data = memoryData({
      feeds: { ...fixtureFeeds("en"), "ticket-types": types },
      resolve: resolver(NOW),
    });
    const catalog = {
      eventId: snapshot.event.id,
      editionId: snapshot.event.editionId,
      open: true,
      locale: "en",
      currency: "EUR",
      questions: [],
      sessions: {},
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
    });
    return { html, editionId: snapshot.event.editionId, eventId: snapshot.event.id };
  }

  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 200; i++) {
      if (done()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("the page did not get there");
  };
  const $ = <E extends Element = HTMLElement>(sel: string) => document.querySelector<E>(sel)!;
  const typeInto = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const line = (
    id: string,
    ticketTypeId: string,
    quantity: number,
    list: number,
    price: number,
  ) => ({
    id,
    ticketTypeId,
    name: ticketTypeId === CREW ? "Crew pass" : "Festival pass",
    quantity,
    listPrice: list,
    discount: list - price,
    ...(list > price ? { discountCode: "SPRING" } : {}),
    price,
    tax: 0,
    total: price * quantity,
    personalized: false,
  });
  const heldOrder = (token: string, lines: unknown[], total: number, code?: string) => ({
    id: `${token}-id`,
    token,
    code: "ABC234",
    state: "held",
    test: false,
    currency: "EUR",
    total,
    ...(code ? { discountCode: code } : {}),
    heldUntil: new Date(Date.now() + 600_000).toISOString(),
    lines,
    missing: [],
  });

  it("unlocks, discounts, holds with the code, and changes it on the held order in one action", async () => {
    const { html, editionId, eventId } = page();
    // A hidden type is in no page: the code's check alone brings it.
    expect(html).not.toContain(CREW);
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
        headers: { "content-type": "application/json", ...a.headers },
      });
    });
    let holds = 0;
    answers = {
      "GET /availability": () => ({ body: { open: true, sessions: {}, ticketTypes: {} } }),
      "POST /codes/check": (b) =>
        b?.code === "nope"
          ? { body: { valid: false, prices: [], unlocked: [] } }
          : b?.code === "again"
            ? {
                status: 429,
                body: { error: { code: "rate_limited" } },
                headers: { "retry-after": "120" },
              }
            : { body: CHECK },
      "GET /orders/challenge": () => ({ body: { challenge: "c", bits: 0 } }),
      "POST /orders": (b) => {
        holds++;
        return holds === 1
          ? {
              status: 201,
              body: heldOrder(
                "o1",
                [line("l1", PASS, 2, 12050, 9640), line("l2", CREW, 1, 5000, 4000)],
                23280,
                b?.code as string,
              ),
            }
          : { status: 201, body: heldOrder("o2", [line("l3", PASS, 2, 12050, 12050)], 24100) };
      },
    };

    load(html, "/tickets?code=spring");
    startCheckout(document);
    await settle(() => !$("[data-tp-unlocked]").hidden);
    // The address's code is checked, kept in the basket, and gone from the address.
    expect(location.search).toBe("");
    expect(calls.find((c) => c.path === "/codes/check")!.body).toEqual({
      code: "spring",
      editionId,
      locale: "en",
    });
    expect(readBasket(eventId).code).toBe("SPRING");
    expect($("[data-tp-code-name]").textContent).toBe("Code SPRING applied.");
    expect($("[data-tp-code-effect]").textContent).toBe("20 % off");
    // The unlocked type shows, with its state from the check; the pass's price has its list price
    // struck and said in words.
    expect($("[data-tp-unlocked]").textContent).toContain("Crew pass");
    expect($(`[data-tp-type="${CREW}"] [data-tp-state]`).textContent).toBe("Only a few left");
    const price = $(`[data-tp-type="${PASS}"] [data-tp-price]`);
    expect(price.querySelector("del")!.textContent).toBe("Regular price: €120.50");
    expect(price.textContent).toContain("€96.40");
    expect(price.textContent).toContain("with code SPRING");

    typeInto($<HTMLInputElement>(`[data-tp-qty="${PASS}"]`), "2");
    typeInto($<HTMLInputElement>(`[data-tp-qty="${CREW}"]`), "1");
    expect($("[data-tp-estimate-amount]").textContent).toBe("€232.80");

    // The hold carries the code; the held order shows what it took off.
    $<HTMLButtonElement>("[data-tp-hold]").click();
    await settle(() => !$("[data-tp-step=details]").hidden);
    const first = calls.find((c) => c.method === "POST" && c.path === "/orders")!;
    expect(first.body).toMatchObject({ code: "SPRING", source: "web", locale: "en" });
    expect(first.body!.replaceOrderToken).toBeUndefined();
    const lines = $("[data-tp-lines]");
    expect(lines.textContent).toContain("Discount with code SPRING");
    expect(lines.textContent).toContain("−€58.20");
    expect(lines.querySelector("del")!.textContent).toBe("Regular price: €241");
    expect(readBasket(eventId).order).toMatchObject({ token: "o1", code: "SPRING" });

    // Removing the code holds the same lines again, without the code and what it alone sold,
    // in place of the held order.
    $<HTMLButtonElement>("[data-tp-code-remove]").click();
    await settle(() => readBasket(eventId).order?.token === "o2");
    const second = calls.filter((c) => c.method === "POST" && c.path === "/orders")[1]!;
    expect(second.body).toMatchObject({
      replaceOrderToken: "o1",
      lines: [{ ticketTypeId: PASS, quantity: 2 }],
    });
    expect(second.body!.code).toBeUndefined();
    expect(second.body!.basketId).not.toBe(first.body!.basketId);
    expect(readBasket(eventId).code).toBeUndefined();
    expect(readBasket(eventId).lines).toEqual([{ ticketTypeId: PASS, quantity: 2 }]);
    expect($("[data-tp-step=details]").hidden).toBe(false);
    expect($("[data-tp-code-applied]").hidden).toBe(true);
    expect($("[data-tp-lines]").textContent).not.toContain("Discount");

    // A code that does not apply: one message, whatever the reason, at the field.
    const input = $<HTMLInputElement>("#tp-code");
    input.value = "nope";
    $<HTMLFormElement>("[data-tp-code-form]").requestSubmit();
    await settle(() => input.getAttribute("aria-invalid") === "true");
    expect($("#tp-code-error").textContent).toBe("This code is not valid.");
    expect(input.getAttribute("aria-describedby")).toContain("tp-code-error");
    // Too many checks: when to try again.
    input.value = "again";
    $<HTMLFormElement>("[data-tp-code-form]").requestSubmit();
    await settle(() => $("#tp-code-error")?.textContent?.includes("2 minutes") ?? false);
    // Nothing was held again for either.
    expect(calls.filter((c) => c.method === "POST" && c.path === "/orders")).toHaveLength(2);
  });
});
