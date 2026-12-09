/** The buyer's form: its conditional questions, its checks, and its answers. */
import { formFieldError, formVisibleKeys } from "../../../../schema/src/form-rules.ts";
import { prefill } from "../claim.ts";
import { fieldError } from "../ui.ts";
import type { Checkout } from "./state.ts";

/** An app's verified address and name where the form is empty, still editable. */
export function prefillBuyer(c: Checkout) {
  if (!c.fromApp) return;
  prefill(c.doc, c.data.eventId).forEach((v, i) => {
    const input = c.doc.getElementById(i ? "tp-name" : "tp-email") as HTMLInputElement | null;
    if (v && input && !input.value) input.value = v;
  });
}

export const questionWrapper = (c: Checkout, key: string) =>
  c.doc.getElementById(`tp-question-${key}`)?.closest<HTMLElement>("[data-odeon-field]") ?? null;

function valuesOf(c: Checkout, key: string): string[] {
  const wrapper = questionWrapper(c, key);
  if (!wrapper) return [];
  const out: string[] = [];
  for (const control of wrapper.querySelectorAll<HTMLInputElement>("input, select, textarea")) {
    if (control.type === "checkbox" || control.type === "radio") {
      if (control.checked) out.push(control.value);
    } else out.push(control.value);
  }
  return out;
}

export function applyConditions(c: Checkout) {
  const visible = formVisibleKeys(c.data.questions, (key) => valuesOf(c, key));
  for (const q of c.data.questions) {
    const wrapper = questionWrapper(c, q.key);
    if (!wrapper) continue;
    const shows = visible.has(q.key);
    wrapper.hidden = !shows;
    for (const control of wrapper.querySelectorAll<HTMLInputElement>("input, select, textarea")) {
      control.disabled = !shows;
    }
    if (!shows) fieldError(wrapper, null);
  }
  return visible;
}

export const wrapperOf = (c: Checkout, id: string) =>
  c.doc.getElementById(id)?.closest<HTMLElement>(".form-field") ?? null;

/** Checks the form: the first refused control, or null. */
export function checkForm(c: Checkout): HTMLElement | null {
  const { doc, data, s } = c;
  const refused: HTMLElement[] = [];
  const mark = (wrapper: HTMLElement | null, message: string | null) => {
    fieldError(wrapper, message);
    if (message && wrapper) {
      const control = wrapper.querySelector<HTMLElement>("input, select, textarea");
      if (control) refused.push(control);
    }
  };
  const email = doc.getElementById("tp-email") as HTMLInputElement | null;
  const code = formFieldError({ key: "email", type: "email", required: true }, [
    email?.value ?? "",
  ]);
  mark(wrapperOf(c, "tp-email"), code ? (data.fieldMessages[code] ?? s.invalidEmail!) : null);
  const name = doc.getElementById("tp-name") as HTMLInputElement | null;
  mark(wrapperOf(c, "tp-name"), name?.value.trim() ? null : s.required!);
  for (const input of doc.querySelectorAll<HTMLInputElement>("[data-tp-holder]")) {
    mark(input.closest(".form-field"), input.value.trim() ? null : s.required!);
  }
  const visible = applyConditions(c);
  for (const q of data.questions) {
    if (!visible.has(q.key)) continue;
    const wrapper = questionWrapper(c, q.key);
    const error = formFieldError(q, valuesOf(c, q.key));
    const message = error
      ? error === "range"
        ? (wrapper?.getAttribute("data-odeon-range-text") ?? data.fieldMessages.range!)
        : (data.fieldMessages[error] ?? s.required!)
      : null;
    mark(wrapper, message);
  }
  const accept = doc.getElementById("tp-accept") as HTMLInputElement | null;
  mark(wrapperOf(c, "tp-accept"), accept?.checked ? null : s.acceptRequired!);
  return refused[0] ?? null;
}

export function answers(c: Checkout, visible: Set<string>): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const q of c.data.questions) {
    if (!visible.has(q.key) || q.type === "info" || q.type === "step") continue;
    const values = valuesOf(c, q.key);
    if (q.type === "multiselect") out[q.key] = values;
    else if (values[0]) out[q.key] = values[0];
  }
  return out;
}
