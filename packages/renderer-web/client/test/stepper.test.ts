// @vitest-environment jsdom
/**
 * The `sale` style's quantity steppers on the website (`stepper.ts`), on the block the renderer
 * writes: − and + step the number input, which stays the GET form's control.
 */
import type { TicketCatalog } from "../../src/index.ts";
import type { TicketTypeItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/blocks/index.tsx";
import { fixtureContext, fixtureFeeds, NOW, resolver } from "../../test/harness.ts";
import { memoryData } from "../../test/memory-data.ts";
import { enhance } from "../enhance.ts";
import { forget } from "../storage.ts";
import { emptyBasket, readBasket, setQuantity, writeBasket } from "../tickets/basket.ts";
import { load } from "./page.ts";

const PASS = "7e000000-0000-4000-8000-000000000001";
const GROUP = "7e000000-0000-4000-8000-000000000002";

function block(): string {
  const ctx = fixtureContext("en");
  const types = [
    { id: PASS, name: "Festival pass", price: 12050, maxPerOrder: 2 },
    { id: GROUP, name: "Group pass", price: 30000, minPerOrder: 3 },
  ].map(
    (t, i) =>
      ({
        kind: "admission",
        scope: "edition",
        position: i,
        status: "published",
        ...t,
      }) as TicketTypeItem,
  );
  ctx.data = memoryData({
    feeds: { ...fixtureFeeds("en"), "ticket-types": types },
    resolve: resolver(NOW),
  });
  ctx.tickets = {
    eventId: ctx.event.id,
    editionId: ctx.event.editionId,
    open: true,
    locale: "en",
    currency: "EUR",
    questions: [],
    sessions: {},
  } as TicketCatalog;
  return renderBlock(ctx, {
    id: "sale",
    type: "tickets@1",
    variant: "sale",
    props: { heading: "Passes", items: [] },
  });
}

describe("the sale style's steppers", () => {
  it("step the form's number input, from the fewest per order up to the most, and say it", () => {
    load(`<html class="js"><body><main>${block()}</main></body></html>`);
    enhance(document);
    const input = (id: string) => document.querySelector<HTMLInputElement>(`input[name="${id}"]`)!;
    const button = (id: string, by: number) =>
      document.querySelector<HTMLButtonElement>(
        `button[aria-controls="${input(id).id}"][data-odeon-step="${by}"]`,
      )!;
    expect(button(PASS, 1).getAttribute("aria-label")).toBe("One more: Festival pass");
    expect(button(PASS, -1).disabled).toBe(true);
    button(GROUP, 1).click();
    expect(input(GROUP).value).toBe("3");
    expect(document.querySelector("[data-odeon-stepper-status]")!.textContent).toBe(
      "Group pass: Quantity 3",
    );
    button(GROUP, -1).click();
    expect(input(GROUP).value).toBe("0");
    button(PASS, 1).click();
    button(PASS, 1).click();
    expect(input(PASS).value).toBe("2");
    expect(button(PASS, 1).disabled).toBe(true);
    // The form sends what the inputs hold, as without a script.
    const form = new FormData(document.querySelector("form")!);
    expect(form.get(PASS)).toBe("2");
    expect(form.get(GROUP)).toBe("0");
  });

  it("follow the stored basket both ways, show the total, and Clear sets them back to 0", () => {
    localStorage.clear();
    forget();
    const html = block();
    const eventId = /data-odeon-sale="([^"]+)"/.exec(html)![1]!;
    writeBasket(eventId, setQuantity(emptyBasket(), PASS, undefined, 1));
    load(`<html class="js" data-odeon-locale="en"><body><main>${html}</main></body></html>`);
    enhance(document);
    const input = (id: string) => document.querySelector<HTMLInputElement>(`input[name="${id}"]`)!;
    const sum = document.querySelector<HTMLElement>("[data-odeon-sale-sum]")!;
    // The basket's quantity shows, its row marked, the total said.
    expect(input(PASS).value).toBe("1");
    expect(input(PASS).closest("li")!.hasAttribute("data-chosen")).toBe(true);
    expect(sum.hidden).toBe(false);
    expect(sum.textContent).toContain("€120.50");
    document
      .querySelector<HTMLButtonElement>(
        `[aria-controls="${input(GROUP).id}"][data-odeon-step="1"]`,
      )!
      .click();
    expect(readBasket(eventId).lines).toEqual([
      { ticketTypeId: PASS, quantity: 1 },
      { ticketTypeId: GROUP, quantity: 3 },
    ]);
    expect(sum.textContent).toContain("€1,020.50");
    document.querySelector<HTMLButtonElement>("[data-odeon-sale-clear]")!.click();
    expect(input(PASS).value).toBe("0");
    expect(input(GROUP).value).toBe("0");
    expect(readBasket(eventId).lines).toEqual([]);
    expect(sum.hidden).toBe(true);
    expect(document.querySelector("[data-odeon-stepper-status]")!.textContent).toBe(
      "Quantities cleared.",
    );
  });
});
