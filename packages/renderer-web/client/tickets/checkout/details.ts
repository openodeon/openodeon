/** The details step: what is held, its total, and a name per ticket of a personalized line. */
import { fill, h, isBusy, money } from "../ui.ts";
import { applyConditions } from "./form.ts";
import { $, amount, holderKey, typeName, type Checkout } from "./state.ts";
import type { Held, Line } from "./types.ts";

/** The held lines in the order the page lists them: sessions as the basket has them, types as the catalog. */
function listed(c: Checkout, lines: Line[]): Line[] {
  const types = Object.keys(c.data.types);
  const rank = (l: Line) =>
    (l.sessionId ? c.basket.sessions.indexOf(l.sessionId) + 1 : 0) * 1000 +
    (types.includes(l.ticketTypeId) ? types.indexOf(l.ticketTypeId) : 999);
  return [...lines].sort((a, b) => rank(a) - rank(b));
}

export function drawDetails(c: Checkout) {
  const { held, payButton } = c;
  if (!held) return;
  // A free order is not paid for: its button says what it does.
  if (payButton && !isBusy(payButton)) {
    const label = (held.total === 0 ? payButton.dataset.freeText : payButton.dataset.payText) ?? "";
    if (label && payButton.textContent !== label) {
      payButton.textContent = label;
      delete payButton.dataset.tpLabel;
    }
  }
  drawLines(c, held);
  drawHolders(c, held);
  applyConditions(c);
}

/** The held lines as a table, with what a code took off, the total and the tax in it. */
function drawLines(c: Checkout, held: Held) {
  const { data, s } = c;
  const root = $(c, "[data-tp-lines]");
  const currency = held.currency;
  const rows = listed(c, held.lines).map((l) => {
    const session = l.sessionId ? data.sessions[l.sessionId] : undefined;
    return h(
      "tr",
      {},
      h(
        "th",
        { scope: "row" },
        fill(s.line!, { quantity: l.quantity, type: l.name }),
        session ? h("br") : null,
        session
          ? h(
              "span",
              { class: "tp-muted" },
              [session.title, session.when].filter(Boolean).join(", "),
            )
          : null,
        l.discount > 0 && l.discountCode ? " " : null,
        l.discount > 0 && l.discountCode
          ? h("span", { class: "tp-code-tag" }, fill(s.priceWithCode!, { code: l.discountCode }))
          : null,
      ),
      h(
        "td",
        {},
        l.discount > 0
          ? h(
              "del",
              { class: "tp-was" },
              h("span", { class: "visually-hidden" }, `${s.priceWas!} `),
              amount(c, l.listPrice * l.quantity, currency),
            )
          : null,
        l.discount > 0 ? h("br") : null,
        amount(c, l.total, currency),
      ),
    );
  });
  const tax = held.lines.reduce((n, l) => n + l.tax * l.quantity, 0);
  const off = held.lines.reduce((n, l) => n + l.discount * l.quantity, 0);
  root?.replaceChildren(
    h(
      "table",
      { class: "tp-lines" },
      h("tbody", {}, rows),
      h(
        "tfoot",
        {},
        off > 0 && held.discountCode
          ? h(
              "tr",
              {},
              h("th", { scope: "row" }, fill(s.discount!, { code: held.discountCode })),
              h("td", {}, `−${money(data.locale, off, currency)}`),
            )
          : null,
        h(
          "tr",
          {},
          h("th", { scope: "row" }, s.total!),
          h("td", {}, amount(c, held.total, currency)),
        ),
      ),
    ),
  );
  const total = $(c, "[data-tp-total]");
  if (total) total.textContent = amount(c, held.total, currency);
  const taxNote = $(c, "[data-tp-tax]");
  if (taxNote)
    taxNote.textContent =
      tax > 0 ? fill(s.taxIncluded!, { tax: money(data.locale, tax, currency) }) : "";
}

/** A name per ticket of a personalized line. */
function drawHolders(c: Checkout, held: Held) {
  const { s } = c;
  const holders = $(c, "[data-tp-holders]");
  const list = $(c, "[data-tp-holder-list]");
  const named = held.lines.filter((l) => l.personalized);
  // A type's names run on across its lines: a line some of whose tickets took the code is two.
  const used = new Map<string, number>();
  if (!holders || !list) return;
  holders.hidden = named.length === 0;
  // A group per type (and session) under its name; its fields say which ticket, and each
  // field's name carries the type too, hidden, so no two fields are named alike.
  const groups = new Map<string, { name: string; fields: HTMLElement[] }>();
  for (const l of named) {
    const key = holderKey(l);
    const group = groups.get(key) ?? { name: typeName(c, l), fields: [] };
    groups.set(key, group);
    for (let i = 0; i < l.quantity; i++) {
      const id = `tp-holder-${l.id}-${i}`;
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      const input = h("input", {
        type: "text",
        id,
        name: id,
        required: true,
        maxlength: "200",
        autocomplete: n === 0 && groups.size === 1 ? "name" : "off",
        "data-tp-holder": l.id,
        "data-tp-key": key,
        "data-tp-n": String(n),
        value: c.holderNames.get(key)?.[n] ?? "",
      });
      group.fields.push(
        h(
          "div",
          { class: "form-field", "data-tp-holder-field": l.id },
          h(
            "label",
            { for: id },
            h("span", { class: "visually-hidden" }, `${group.name} `),
            fill(s.holder!, { n: n + 1 }),
            h("span", { class: "form-required", "aria-hidden": "true" }, " *"),
          ),
          input,
        ),
      );
    }
  }
  list.replaceChildren(
    ...[...groups.values()].map((g) =>
      h(
        "fieldset",
        { class: "form-field form-group tp-holder-group" },
        h("legend", {}, g.name),
        h("div", { class: "form-fields" }, ...g.fields),
      ),
    ),
  );
}
