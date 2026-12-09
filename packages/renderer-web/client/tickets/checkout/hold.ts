/**
 * Holding: a proof of work, then `POST {api}/orders`, which takes stock and answers the held
 * order. A hold refused says why; a hold dropped goes back to picking, the choice kept.
 */
import {
  holdLeft,
  holdLines,
  newBasketId,
  readBasket,
  sameLines,
  setQuantity,
  type BasketLine,
} from "../basket.ts";
import { busy, CallError, fill, h, isBusy } from "../ui.ts";
import { postHold } from "./api.ts";
import { dropCode } from "./code-check.ts";
import { drawDetails } from "./details.ts";
import { drawPick, drawSessions, readAvailability } from "./pick.ts";
import { save, setHeld, typeName, type Checkout } from "./state.ts";
import { drawHeldBanner, focusHeading, show } from "./view.ts";

const BUSY_TRIES = 20;
const SHORT_PAUSE_MS = 1700;

export function dropHold(c: Checkout, message?: string) {
  c.held = null;
  c.basket = { ...readBasket(c.data.eventId) };
  delete c.basket.order;
  save(c);
  show(c, "pick");
  drawSessions(c);
  drawPick(c);
  drawHeldBanner(c);
  if (message) c.say.alert(message);
}

/**
 * Holds `asked` (the basket's lines by default) with the basket's code, in place of the held
 * order when there is one. `quiet` keeps the focus where it is and says `quiet` once held: a
 * code changed on a held order. Answers whether it held.
 */
export async function hold(c: Checkout, asked?: BasketLine[], quiet?: string): Promise<boolean> {
  const { s, say, holdButton } = c;
  if (isBusy(holdButton)) return false;
  say.clear();
  c.basket = readBasket(c.data.eventId);
  const lines = asked ?? holdLines(c.basket);
  if (!lines.length) {
    say.alert(s.chooseOne!);
    return false;
  }
  const code = c.basket.code;
  const left = holdLeft(c.basket);
  if (
    c.held &&
    c.basket.order &&
    left &&
    left > 0 &&
    sameLines(c.basket.order.lines, lines) &&
    c.basket.order.code === code
  ) {
    show(c, "details");
    drawDetails(c);
    focusHeading(c, "tp-order-title");
    return true;
  }
  const pending = c.basket.pending;
  const basketId =
    pending && sameLines(pending.lines, lines) && pending.code === code
      ? pending.basketId
      : newBasketId();
  c.basket = { ...c.basket, pending: { basketId, lines, ...(code ? { code } : {}) } };
  save(c);
  busy(holdButton, true, holdButton?.dataset.busyText);
  try {
    for (let attempt = 0; attempt < BUSY_TRIES; attempt++) {
      try {
        const answer = await postHold(c, basketId, lines, code);
        const missing = new Set((answer.missing ?? []).map((m) => m.index));
        const kept = lines.filter((_, i) => !missing.has(i));
        setHeld(c, answer, answer.token, kept, code);
        if (missing.size) {
          for (const i of missing) {
            const l = lines[i]!;
            c.basket = setQuantity(c.basket, l.ticketTypeId, l.sessionId, 0);
          }
          save(c);
        }
        show(c, "details");
        drawDetails(c);
        drawHeldBanner(c);
        if (!quiet) focusHeading(c, "tp-order-title");
        if (missing.size) {
          say.alert(
            fill(s.missing!, {
              lines: [...missing].map((i) => typeName(c, lines[i]!)).join(", "),
            }),
          );
        } else if (quiet) say.say(quiet);
        return true;
      } catch (e) {
        if (!(e instanceof CallError)) throw e;
        if (e.status === 0) {
          // The answer may come to nothing: the same basket id is sent next time.
          say.alert(s.offline!);
          return false;
        }
        if (e.code === "sales_busy") {
          say.say(s.busy!);
          await new Promise((r) => setTimeout(r, (e.retryAfter ?? 1) * 1000 + Math.random() * 500));
          // A destroyed checkout does not try again.
          if (c.signal.aborted) return false;
          continue;
        }
        if (e.code === "challenge_invalid" && attempt < 2) continue;
        c.basket = readBasket(c.data.eventId);
        delete c.basket.pending;
        save(c);
        holdRefused(c, e, lines);
        return false;
      }
    }
    say.alert(s.busy!);
    return false;
  } finally {
    busy(holdButton, false);
  }
}

/** The lines of a refused hold that are short, as `stock_short` and `sold_out` name them. */
function shortageOf(e: CallError, lines: BasketLine[]) {
  // Only the lines that are short: one with enough left is not news.
  return (
    (Array.isArray(e.details.lines) ? e.details.lines : []) as {
      index: number;
      available: number;
    }[]
  ).filter(
    (x) => e.code !== "stock_short" || !lines[x.index] || x.available < lines[x.index]!.quantity,
  );
}

/** `stock_short`: asks the buyer before holding what is left. */
function askShort(c: Checkout, lines: BasketLine[], shortage: ReturnType<typeof shortageOf>) {
  const { s, say, signal } = c;
  const keep = h("button", { type: "button", class: "tp-ghost" }, s.stockShortKeep!);
  const confirm = h("button", { type: "button", class: "cta" }, s.stockShortConfirm!);
  const refusedAt = Date.now();
  confirm.addEventListener(
    "click",
    async () => {
      if (isBusy(confirm)) return;
      for (const x of shortage) {
        const l = lines[x.index];
        if (l) c.basket = setQuantity(c.basket, l.ticketTypeId, l.sessionId, x.available);
      }
      save(c);
      drawPick(c);
      // The server answers a pool it just found short as sold out for 1.5 s
      // (`SOLD_OUT_TTL_MS`): the hold of what is left waits that out.
      const wait = SHORT_PAUSE_MS - (Date.now() - refusedAt);
      if (wait > 0) {
        busy(confirm, true);
        await new Promise((r) => setTimeout(r, wait));
      }
      void hold(c, holdLines(c.basket));
    },
    { signal },
  );
  keep.addEventListener(
    "click",
    () => {
      say.clear();
      c.doc.querySelector<HTMLInputElement>("[data-tp-step=pick] [data-tp-qty]")?.focus();
    },
    { signal },
  );
  say.alert(
    s.stockShort!,
    h(
      "ul",
      {},
      shortage
        .filter((x) => lines[x.index])
        .map((x) =>
          h(
            "li",
            {},
            fill(s.stockShortLine!, {
              type: typeName(c, lines[x.index]!),
              available: x.available,
            }),
          ),
        ),
    ),
    h("p", { class: "tp-actions" }, confirm, keep),
  );
  void readAvailability(c);
}

function holdRefused(c: Checkout, e: CallError, lines: BasketLine[]) {
  const { s, say } = c;
  const shortage = shortageOf(e, lines);
  const index = typeof e.details.index === "number" ? e.details.index : undefined;
  const line = index !== undefined ? lines[index] : undefined;
  const type = line ? typeName(c, line) : "";
  switch (e.code) {
    case "stock_short":
      askShort(c, lines, shortage);
      return;
    case "sold_out":
      say.alert(
        fill(s.soldOutLines!, {
          lines: shortage
            .flatMap((x) => (lines[x.index] ? [typeName(c, lines[x.index]!)] : []))
            .join(", "),
        }),
      );
      void readAvailability(c);
      return;
    case "rate_limited":
      say.alert(
        fill(s.rateLimited!, { minutes: Math.max(1, Math.ceil((e.retryAfter ?? 60) / 60)) }),
      );
      return;
    case "too_many_held":
      say.alert(s.tooManyHeld!);
      return;
    case "sales_closed":
    case "product_disabled":
      say.alert(s.salesClosed!);
      return;
    case "total_below_minimum":
      say.alert(c.basket.code ? s.belowMinimumCode! : s.belowMinimum!);
      return;
    case "code_invalid":
      // The code no longer applies (its last use went, or its dates): it leaves the basket,
      // with what it alone sold.
      dropCode(c);
      say.alert(s.codeLost!);
      return;
    case "code_required":
      say.alert(fill(s.codeLine!, { type }));
      return;
    case "code_limit":
      say.alert(fill(s.codeLimit!, { type, available: Number(e.details.available ?? 0) }));
      return;
    case "test_mode_unavailable":
      say.alert(s.testUnavailable!);
      return;
    case "quantity_below_minimum":
      say.alert(fill(s.lineMin!, { type, count: Number(e.details.min ?? 1) }));
      return;
    case "quantity_above_maximum":
      say.alert(fill(s.lineMax!, { type, count: Number(e.details.max ?? 1) }));
      return;
    case "not_on_sale":
      say.alert(fill(s.lineNotOnSale!, { type }));
      return;
    case "sale_ended":
      say.alert(fill(s.lineEnded!, { type }));
      return;
    case "session_cancelled":
      say.alert(fill(s.lineCancelled!, { type }));
      return;
    case "ticket_type_unavailable":
      say.alert(fill(s.lineUnavailable!, { type }));
      return;
    default:
      say.alert(s.failed!);
  }
}
