/**
 * What the checkout, order and ticket pages' script shares: building elements, the page's notices
 * (a polite live region and an alert that takes the focus), its strings with `{name}`s filled in,
 * money and dates in the page's locale, and calls to the ticketing endpoints.
 */

type Attrs = Record<string, string | number | boolean | undefined | null>;
type Kid = Node | string | null | undefined | false;

/** An element with attributes (`false`, `null` and `undefined` left out) and children. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...kids: (Kid | Kid[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat())
    if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

/** `template` with each `{name}` replaced by its value. */
export function fill(template: string, values: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) =>
    name in values ? String(values[name]) : all,
  );
}

/** The page's data block, `script#odeon-{page}`. */
export function pageData<T>(doc: Document, page: string): T | null {
  const el = doc.getElementById(`odeon-${page}`);
  try {
    return el ? (JSON.parse(el.textContent ?? "null") as T) : null;
  } catch {
    return null;
  }
}

/** The page's live region and alert. */
export function notices(doc: Document) {
  const live = doc.querySelector<HTMLElement>("[data-tp-live]");
  const alert = doc.querySelector<HTMLElement>("[data-tp-alert]");
  return {
    /** Says something politely, without moving the focus. */
    say(text: string) {
      if (!live) return;
      live.textContent = "";
      // A new node, so the same sentence twice is read twice.
      setTimeout(() => (live.textContent = text), 50);
    },
    /** Shows an alert and moves the focus to it. */
    alert(...content: (Node | string)[]) {
      if (!alert) return;
      alert.replaceChildren(...content);
      alert.hidden = false;
      alert.focus();
    },
    clear() {
      if (!alert) return;
      alert.hidden = true;
      alert.replaceChildren();
    },
  };
}

/** Minor units as the page's locale writes them in `currency`. */
export function money(locale: string, amount: number, currency: string): string {
  try {
    const digits =
      new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
    const value = amount / 10 ** digits;
    // A whole amount shows no decimals, as the page's own prices: €55, not €55.00.
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: Number.isInteger(value) ? 0 : digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
}

/** A date and time in the event's time zone: a receipt's, a code's end. */
export function dateTime(locale: string, timeZone: string, iso: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "full",
      timeStyle: "short",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** An answer of the API that is not a success, or no answer (`status` 0). */
export class CallError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly details: Record<string, unknown>;
  readonly retryAfter: number | undefined;
  constructor(
    status: number,
    code: string | undefined,
    details: Record<string, unknown>,
    retryAfter: number | undefined,
  ) {
    super(code ?? String(status));
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

/** A call to the ticketing endpoints: the JSON answer, or a `CallError`. */
export async function call<T>(
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      credentials: "omit",
      cache: "no-store",
    });
  } catch {
    throw new CallError(0, undefined, {}, undefined);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const error = ((body as { error?: Record<string, unknown> } | null)?.error ?? {}) as Record<
      string,
      unknown
    >;
    const after = Number(res.headers.get("retry-after"));
    throw new CallError(
      res.status,
      typeof error.code === "string" ? error.code : undefined,
      error,
      Number.isFinite(after) && after > 0 ? after : undefined,
    );
  }
  return body as T;
}

/** Marks a button busy: `aria-disabled`, and the busy text in place of its own. */
export function busy(button: HTMLButtonElement | null, on: boolean, text?: string): void {
  if (!button) return;
  if (on) {
    button.dataset.tpLabel ??= button.textContent ?? "";
    button.setAttribute("aria-disabled", "true");
    if (text) button.textContent = text;
  } else {
    button.removeAttribute("aria-disabled");
    if (button.dataset.tpLabel !== undefined) button.textContent = button.dataset.tpLabel;
  }
}

/** Whether a button is busy. */
export const isBusy = (button: Element | null) => button?.getAttribute("aria-disabled") === "true";

/** Writes, or clears, the error of a form field: its message, `aria-invalid`, `aria-describedby`. */
export function fieldError(wrapper: Element | null, message: string | null): void {
  if (!wrapper) return;
  const control = wrapper.querySelector<HTMLElement>("input, select, textarea");
  const id = `${control?.id || wrapper.id || "field"}-error`;
  wrapper.querySelector(`#${CSS.escape(id)}`)?.remove();
  const controls = wrapper.querySelectorAll<HTMLElement>("input, select, textarea");
  for (const c of controls) {
    const ids = (c.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((x) => x && x !== id);
    if (message) {
      c.setAttribute("aria-invalid", "true");
      ids.push(id);
    } else c.removeAttribute("aria-invalid");
    if (ids.length) c.setAttribute("aria-describedby", ids.join(" "));
    else c.removeAttribute("aria-describedby");
  }
  if (message) wrapper.append(h("p", { class: "form-field-error", id }, message));
}
