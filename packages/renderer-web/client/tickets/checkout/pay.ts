/** Paying the held order: the form checked, then the provider's page or, free, the order's. */
import { emptyBasket, writeBasket } from "../basket.ts";
import { busy, CallError, fieldError, fill, isBusy } from "../ui.ts";
import { postPay } from "./api.ts";
import { answers, applyConditions, checkForm, questionWrapper, wrapperOf } from "./form.ts";
import { dropHold } from "./hold.ts";
import type { Checkout } from "./state.ts";
import type { Held } from "./types.ts";

export async function pay(c: Checkout, ev: Event) {
  const { doc, data, s, say, payButton, held } = c;
  ev.preventDefault();
  if (isBusy(payButton) || !held || !c.basket.order) return;
  say.clear();
  const first = checkForm(c);
  if (first) {
    say.say(s.checkFields!);
    first.focus();
    return;
  }
  const token = c.basket.order.token;
  const holders = held.lines
    .filter((l) => l.personalized)
    .map((l) => ({
      lineId: l.id,
      names: [...doc.querySelectorAll<HTMLInputElement>(`[data-tp-holder="${l.id}"]`)].map((i) =>
        i.value.trim(),
      ),
    }));
  busy(payButton, true, s.paying);
  try {
    const done = await postPay(c, token, {
      email: (doc.getElementById("tp-email") as HTMLInputElement).value.trim(),
      name: (doc.getElementById("tp-name") as HTMLInputElement).value.trim(),
      answers: answers(c, applyConditions(c)),
      ...(holders.length ? { holders } : {}),
    });
    if (done.url) {
      doc.location.assign(done.url);
      return;
    }
    // Free, or paid already: the order's page shows the tickets.
    writeBasket(data.eventId, emptyBasket());
    doc.location.assign(`${data.orderBase}/${token}${c.appQuery}`);
    return;
  } catch (e) {
    if (!(e instanceof CallError)) throw e;
    payRefused(c, e, held);
  } finally {
    busy(payButton, false);
  }
}

function payRefused(c: Checkout, e: CallError, held: Held) {
  const { s, say } = c;
  if (e.code === "invalid_details") {
    markRefused(c, e, held);
  } else if (e.code === "hold_expired" || e.code === "order_not_held") {
    dropHold(c, s.holdLost);
  } else if (e.code === "payment_attempts_exhausted") {
    dropHold(c, s.attemptsExhausted);
  } else if (e.status === 502 && typeof e.details.providerMessage === "string") {
    // A test order: staff see why the provider refused.
    say.alert(fill(s.paymentRefusedTest!, { message: e.details.providerMessage }));
  } else if (
    e.status === 502 ||
    e.code === "payment_starting" ||
    e.code === "payment_account_not_connected"
  ) {
    say.alert(s.paymentUnavailable!);
  } else if (e.status === 0) {
    say.alert(s.offline!);
  } else say.alert(s.failed!);
}

/** `invalid_details`: each refused field says why, and the first takes the focus. */
function markRefused(c: Checkout, e: CallError, held: Held) {
  const { doc, data, s } = c;
  const fields = (Array.isArray(e.details.fields) ? e.details.fields : []) as {
    key: string;
    code: string;
  }[];
  let firstRefused: HTMLElement | null = null;
  for (const f of fields) {
    const message = data.fieldMessages[f.code] ?? s.required!;
    const holder = held.lines.some((l) => l.id === f.key)
      ? ([...doc.querySelectorAll<HTMLInputElement>(`[data-tp-holder="${f.key}"]`)].find(
          (i) => !i.value.trim(),
        ) ?? doc.querySelector<HTMLInputElement>(`[data-tp-holder="${f.key}"]`))
      : null;
    const wrapper = holder
      ? holder.closest<HTMLElement>(".form-field")
      : f.key === "email" || f.key === "name"
        ? wrapperOf(c, `tp-${f.key}`)
        : questionWrapper(c, f.key);
    fieldError(wrapper, message);
    firstRefused ??= wrapper?.querySelector<HTMLElement>("input, select, textarea") ?? null;
  }
  c.say.say(s.checkFields!);
  firstRefused?.focus();
}
