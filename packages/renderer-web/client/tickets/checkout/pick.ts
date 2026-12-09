/**
 * Picking: the passes the page lists, the sessions in the basket and what the code unlocks, a
 * quantity each, with the availability of the moment and a total.
 */
import { ticketDay } from "../../../src/ticket-dates.ts";
import { nextQuantity } from "../../stepper.ts";
import { holdLines, quantityOf, readBasket, removeSession, setQuantity } from "../basket.ts";
import { estimateTotal } from "../code.ts";
import { fill, h } from "../ui.ts";
import { getAvailability } from "./api.ts";
import {
  $,
  amount,
  needsCode,
  priceOf,
  save,
  stateOf,
  typeName,
  typeOf,
  type Checkout,
} from "./state.ts";
import type { State } from "./types.ts";
import { priceNodes } from "./view.ts";

const STATES_SHOWN: readonly State[] = ["fewLeft", "inCheckout", "soldOut", "comingSoon", "ended"];
const CLOSED: readonly State[] = ["inCheckout", "soldOut", "comingSoon", "ended"];

/** The passes and day tickets the code unlocks or sells, which the page does not list. */
export function drawUnlocked(c: Checkout) {
  const box = $(c, "[data-tp-unlocked]");
  const list = $(c, "[data-tp-unlocked-list]");
  if (!box || !list) return;
  const listed = new Set(
    [...c.doc.querySelectorAll<HTMLElement>("[data-tp-step=pick] .tp-list > [data-tp-type]")]
      .filter((row) => !row.dataset.tpSession && !list.contains(row))
      .map((row) => row.dataset.tpType!),
  );
  const ids = (c.check?.prices ?? [])
    .filter((p) => !p.sessionId && !listed.has(p.ticketTypeId) && typeOf(c, p.ticketTypeId))
    .map((p) => p.ticketTypeId);
  const rows = [...new Set(ids)].map((id) => typeRow(c, id)).filter((r) => r !== null);
  list.replaceChildren(...rows);
  box.hidden = rows.length === 0;
}

function days(c: Checkout, list: readonly string[]) {
  try {
    return new Intl.ListFormat(c.data.locale, { type: "conjunction" }).format(
      list.map((d) => ticketDay(c.data.locale, c.data.timeZone, d)),
    );
  } catch {
    return list.join(", ");
  }
}

function typeRow(c: Checkout, typeId: string, sessionId?: string) {
  const { s } = c;
  const t = typeOf(c, typeId);
  if (!t || priceOf(c, typeId, sessionId) === undefined) return null;
  const id = `tp-q-${sessionId ? `${sessionId}-` : ""}${typeId}`;
  const session = sessionId ? c.data.sessions[sessionId] : undefined;
  return h(
    "li",
    { class: "tp-type", "data-tp-type": typeId, "data-tp-session": sessionId },
    h(
      "div",
      {},
      h("span", { class: "tp-type-name" }, t.name),
      t.days?.length
        ? h("p", { class: "tp-type-meta" }, fill(s.validOn!, { days: days(c, t.days) }))
        : null,
      h(
        "p",
        { class: "tp-type-meta tp-type-price", "data-tp-price": "" },
        priceNodes(c, typeId, sessionId),
      ),
    ),
    h(
      "p",
      { class: "tp-qty" },
      h(
        "label",
        { for: id, class: "visually-hidden" },
        `${t.name}${session ? `, ${session.title}` : ""}: ${s.quantity!}`,
      ),
      stepButton(c, id, -1, t.name),
      h("input", {
        type: "number",
        id,
        value: String(quantityOf(c.basket, typeId, sessionId)),
        min: "0",
        max: String(t.max ?? 10),
        step: "1",
        inputmode: "numeric",
        "data-tp-qty": typeId,
        "data-tp-session": sessionId,
        "aria-describedby": `${id}-state`,
      }),
      stepButton(c, id, 1, t.name),
    ),
    h("p", { class: "tp-type-state", id: `${id}-state`, "data-tp-state": "", hidden: true }),
  );
}

/** The − (`by` −1) or + of the quantity input `id`. */
function stepButton(c: Checkout, id: string, by: number, name: string) {
  return h(
    "button",
    {
      type: "button",
      class: "tp-step",
      "data-tp-by": String(by),
      "aria-controls": id,
      "aria-label": fill(by > 0 ? c.s.more! : c.s.less!, { type: name }),
    },
    h("span", { "aria-hidden": "true" }, by > 0 ? "+" : "−"),
  );
}

/** A step of a quantity's − or +: the basket, the input, and the new quantity said. */
export function step(c: Checkout, button: HTMLButtonElement) {
  const input = c.doc.getElementById(button.getAttribute("aria-controls") ?? "");
  if (!(input instanceof HTMLInputElement) || input.disabled) return;
  const typeId = input.dataset.tpQty!;
  const sessionId = input.dataset.tpSession || undefined;
  const t = typeOf(c, typeId);
  const next = nextQuantity(
    quantityOf(c.basket, typeId, sessionId),
    Number(button.dataset.tpBy),
    t?.min ?? 1,
    Number(input.max) || t?.max || 10,
  );
  c.basket = setQuantity(readBasket(c.data.eventId), typeId, sessionId, next);
  save(c);
  input.value = String(next);
  drawPick(c);
  c.say.say(
    fill(c.s.line!, { quantity: next, type: typeName(c, { ticketTypeId: typeId, sessionId }) }),
  );
}

function sessionSection(
  c: Checkout,
  sid: string,
  session: Checkout["data"]["sessions"][string],
): HTMLElement {
  const { s } = c;
  const hid = `tp-s-${sid}`;
  return h(
    "section",
    { class: "tp-session", "aria-labelledby": hid },
    h(
      "div",
      { class: "tp-session-head" },
      h("h3", { id: hid }, session.title),
      h(
        "button",
        {
          type: "button",
          class: "tp-quiet",
          "data-tp-remove": sid,
          "aria-label": fill(s.removeSession!, { session: session.title }),
        },
        s.remove!,
      ),
      session.when || session.place
        ? h(
            "p",
            { class: "tp-session-when" },
            [session.when, session.place].filter(Boolean).join(" · "),
          )
        : null,
    ),
    h(
      "ul",
      { class: "tp-list" },
      [
        ...session.types.map((t) => t.ticketTypeId),
        // What the code unlocks for the session, or sells only with it.
        ...(c.check?.prices ?? [])
          .filter(
            (p) =>
              p.sessionId === sid && !session.types.some((t) => t.ticketTypeId === p.ticketTypeId),
          )
          .map((p) => p.ticketTypeId),
      ].map((typeId) => typeRow(c, typeId, sid)),
    ),
  );
}

export function drawSessions(c: Checkout) {
  const root = $(c, "[data-tp-sessions]");
  if (!root) return;
  let gone = false;
  const sections: HTMLElement[] = [];
  for (const sid of c.basket.sessions) {
    const session = c.data.sessions[sid];
    if (!session) {
      gone = true;
      c.basket = removeSession(c.basket, sid);
      continue;
    }
    sections.push(sessionSection(c, sid, session));
  }
  root.replaceChildren(...sections);
  if (gone) {
    save(c);
    c.say.say(c.s.sessionGone!);
  }
}

/** The states, the inputs a closed type keeps empty, the total and the empty note. */
export function drawPick(c: Checkout) {
  for (const row of c.doc.querySelectorAll<HTMLElement>("[data-tp-step=pick] [data-tp-type]")) {
    const typeId = row.dataset.tpType!;
    const sessionId = row.dataset.tpSession || undefined;
    const state = stateOf(c, typeId, sessionId);
    const note = row.querySelector<HTMLElement>("[data-tp-state]");
    const input = row.querySelector<HTMLInputElement>("[data-tp-qty]");
    const q = quantityOf(c.basket, typeId, sessionId);
    if (input && c.doc.activeElement !== input) input.value = String(q);
    if (note) {
      const shown = state && STATES_SHOWN.includes(state);
      note.hidden = !shown;
      note.textContent = shown ? c.s[state]! : "";
      if (state) note.dataset.state = state;
    }
    const closed = Boolean(state && CLOSED.includes(state) && q === 0);
    if (input) input.disabled = closed;
    for (const b of row.querySelectorAll<HTMLButtonElement>("[data-tp-by]")) {
      const up = Number(b.dataset.tpBy) > 0;
      b.disabled = closed || (up ? q >= (Number(input?.max) || 10) : q <= 0);
    }
    row.toggleAttribute("data-tp-chosen", q > 0);
    row.querySelector("[data-tp-price]")?.replaceChildren(...priceNodes(c, typeId, sessionId));
  }
  const lines = holdLines(c.basket);
  const { total } = estimateTotal(
    lines,
    (typeId, sessionId) => priceOf(c, typeId, sessionId),
    c.check,
    (id) => needsCode(c, id),
  );
  const estimate = $(c, "[data-tp-estimate]");
  const shown = $(c, "[data-tp-estimate-amount]");
  if (estimate && shown) {
    estimate.hidden = lines.length === 0;
    shown.textContent = amount(c, total);
  }
  const empty = $(c, "[data-tp-empty]");
  const something = lines.length > 0 || c.basket.sessions.length > 0;
  if (empty) empty.hidden = something;
  const emptying = $(c, "[data-tp-empty-basket]");
  if (emptying) emptying.hidden = !something;
}

export async function readAvailability(c: Checkout) {
  try {
    c.availability = await getAvailability(c);
    drawPick(c);
  } catch {
    // The states are a help: picking goes on without them.
  }
}
