/**
 * Forms.
 *
 * - The handler redirects back with `?error=` and nothing the visitor typed in the address. So the
 *   typed values are parked in `sessionStorage` on submit, with the step the visitor was on, and
 *   put back whenever the page shows the form again: back with an error, or loaded anew after a
 *   post that never answered (an app's web view retries by loading its first address). They are
 *   dropped once the page shows the form sent or closed.
 * - Every post carries a solved challenge in `_pow` (`pow.ts`). The challenge is fetched from the
 *   site on the first focus inside the form, so it is usually solved before the visitor sends.
 *   The submit waits for it otherwise.
 * - While a post is on its way the form is `aria-busy`, its submit and Back buttons are
 *   `aria-disabled`, and a second submit, Back and Continue do nothing. A post that leads nowhere
 *   (no answer, a `204`) gives the form back after `SEND_TIMEOUT_MS`, and so does coming back to
 *   the page through the back/forward cache.
 * - A form the visitor has changed, or that got parked values back, carries
 *   `data-odeon-form-dirty`: an app's sheet reads it before it closes. The sent and the closed
 *   outcome hold no form, so no such attribute.
 * - Back with an error, focus goes to the error summary, so a screen reader reads it and the
 *   links to the failing fields are the next stop. Back with a success, focus goes to the message
 *   that replaced the form, and the parked values are dropped.
 * - An element with a condition (`data-odeon-show-if`) shows while the answer it names matches:
 *   `formVisibleKeys`, the server's rule. A hidden element is `hidden` and its controls are
 *   `disabled`, so they are neither posted nor checked. It loses the error it held, and the
 *   error summary its line: the summary never links to what cannot be reached.
 * - A form with steps (`[data-odeon-form-step]`) shows one at a time under its progress line,
 *   with Back and Continue, and the submit button and the consent box on the last. A step its
 *   condition hides is skipped and not counted.
 * - Continue checks the answers of the step, and a submit every answer, with `formFieldError`,
 *   the server's rules: a refused field gets the server's message for the code
 *   (`data-odeon-form-messages`), the first one takes the focus, and its step opens.
 *
 * `data-odeon-form` is the form's id: the storage key is `odeon.form.{id}`, and the values under
 * it are keyed by the controls' `name`, which are the form's field keys.
 *
 * In a frame (the editor's preview) a form posts nothing and asks for no challenge. Steps,
 * conditions and checks work there as anywhere.
 */
import {
  formFieldError,
  formVisibleKeys,
  type FormRuleField,
} from "../../schema/src/form-rules.ts";
import { all, closest, documentOf, framed, once, type Root } from "./dom.ts";
import {
  FORM,
  FORM_ATTR,
  FORM_BACK,
  FORM_BUSY_TEXT_ATTR,
  FORM_CHALLENGE_ATTR,
  FORM_CLOSED,
  FORM_CLOSED_ATTR,
  FORM_CONTINUE,
  FORM_DIRTY_ATTR,
  FORM_ERROR,
  FORM_ERROR_TEXT_ATTR,
  FORM_FIELD,
  FORM_FIELD_ATTR,
  FORM_FIELD_ERROR_CLASS,
  FORM_FIELD_TYPE_ATTR,
  FORM_KEY_PREFIX,
  FORM_MAX_ATTR,
  FORM_MESSAGES_ATTR,
  FORM_MIN_ATTR,
  FORM_POW_FIELD,
  FORM_PROGRESS,
  FORM_PROGRESS_BAR,
  FORM_PROGRESS_STEP_ATTR,
  FORM_PROGRESS_TEXT_ATTR,
  FORM_RANGE_TEXT_ATTR,
  FORM_REQUIRED_ATTR,
  FORM_SENT,
  FORM_SENT_ATTR,
  FORM_SHOW_IF_ATTR,
  FORM_SHOW_IN_ATTR,
  FORM_STEP,
  FORM_STEP_ATTR,
  FORM_STEP_KEY,
  FORM_STEPPED_ATTR,
} from "./hooks.ts";
import { solveChallenge } from "./pow.ts";
import { read, remove, write } from "./storage.ts";

/** Age past which a solved challenge is replaced on submit. The server accepts one for 20 minutes. */
const CHALLENGE_REFRESH_MS = 15 * 60_000;
/** How long a post may stay without an answer before the form can be sent again. */
export const SEND_TIMEOUT_MS = 30_000;
const SUBMITS = 'button[type="submit"],button:not([type]),input[type="submit"]';

/**
 * What is parked of a form, by control name: a text, a lone checkbox's state, the chosen value of
 * a radio group (empty for none), the chosen values of a group of checkboxes, and the step.
 */
type Stored = Record<string, string | boolean | string[] | number>;
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/**
 * Names worth keeping: the visitor's own fields, not the handler's (`_next`, `_hp`, `_pow`,
 * `_locale`), nor the consent box (`_consent`), which is ticked anew for each post.
 */
export function isRestorable(name: string): boolean {
  return name !== "" && !name.startsWith("_");
}

const checkable = (el: Field): el is HTMLInputElement =>
  el.type === "checkbox" || el.type === "radio";
/** Whether several controls of the form share `name`: a group of checkboxes. */
const shared = (form: HTMLFormElement, name: string): boolean =>
  typeof (form.elements.namedItem(name) as { length?: unknown } | null)?.length === "number";

/** What the visitor entered in `form`, by field name, and the step shown of a form with steps. */
export function collect(form: HTMLFormElement): Stored {
  const out: Stored = {};
  for (const el of Array.from(form.elements) as Field[]) {
    const name = el.name ?? "";
    if (!isRestorable(name) || ["hidden", "submit", "password", "file"].includes(el.type)) continue;
    if (!checkable(el)) out[name] = el.value;
    else if (el.type === "radio") {
      if (el.checked) out[name] = el.value;
      else out[name] ??= "";
    } else if (shared(form, name)) {
      const list = (out[name] ??= []) as string[];
      if (el.checked) list.push(el.value);
    } else out[name] = el.checked;
  }
  if (form.querySelector(FORM_STEP)) out[FORM_STEP_KEY] = stateOf(form).step;
  return out;
}

export function restore(form: HTMLFormElement, stored: Stored): void {
  for (const el of Array.from(form.elements) as Field[]) {
    if (!isRestorable(el.name ?? "") || el.type === "hidden") continue;
    const v = stored[el.name];
    if (!checkable(el)) {
      if (typeof v === "string") el.value = v;
    } else if (typeof v === "boolean") el.checked = v;
    else if (typeof v === "string") el.checked = el.value === v;
    else if (Array.isArray(v)) el.checked = v.includes(el.value);
  }
  const step = stored[FORM_STEP_KEY];
  if (typeof step === "number") stateOf(form).step = step;
}

/**
 * Where the form's challenge comes from: `data-odeon-form-challenge`, which the block writes
 * (`{action}/challenge`, so under the preview base in a preview), else the action with `/challenge`.
 */
export function challengeUrl(form: HTMLFormElement): string {
  const given = form.getAttribute(FORM_CHALLENGE_ATTR);
  if (given) return given;
  const action = new URL(form.getAttribute("action") ?? "", form.ownerDocument.location.href);
  return `${action.pathname.replace(/\/$/, "")}/challenge${action.search}`;
}

interface State {
  pending: Promise<string | null> | null;
  startedAt: number;
  sending: boolean;
  /** The timer that gives the form back when a post leads nowhere. */
  release: ReturnType<typeof setTimeout> | undefined;
  labels: Map<Element, string>;
  /** The step shown, among the form's steps in the document. */
  step: number;
  /** The step a preview asked to open, once it was opened. */
  opened: number;
}

const states = new WeakMap<HTMLFormElement, State>();

function stateOf(form: HTMLFormElement): State {
  let state = states.get(form);
  if (!state)
    states.set(
      form,
      (state = {
        pending: null,
        startedAt: 0,
        sending: false,
        release: undefined,
        labels: new Map(),
        step: 0,
        opened: -1,
      }),
    );
  return state;
}

/** A solved `_pow` value, or null when no challenge could be fetched or solved. */
async function fetchSolution(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) return null;
    const { challenge, bits } = (await res.json()) as {
      challenge?: unknown;
      bits?: unknown;
    };
    if (typeof challenge !== "string" || typeof bits !== "number") return null;
    return await solveChallenge(challenge, bits);
  } catch {
    return null;
  }
}

function solve(form: HTMLFormElement): Promise<string | null> {
  const state = stateOf(form);
  if (!state.pending || Date.now() - state.startedAt > CHALLENGE_REFRESH_MS) {
    state.startedAt = Date.now();
    // A failed attempt is not kept: the submit tries again.
    const attempt = fetchSolution(challengeUrl(form)).then((solution) => {
      if (!solution && state.pending === attempt) state.pending = null;
      return solution;
    });
    state.pending = attempt;
  }
  return state.pending;
}

function setBusy(form: HTMLFormElement, busy: boolean): void {
  const state = stateOf(form);
  state.sending = busy;
  clearTimeout(state.release);
  if (busy) form.setAttribute("aria-busy", "true");
  else form.removeAttribute("aria-busy");
  for (const button of all(form, `${SUBMITS},${FORM_BACK}`)) {
    if (busy) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
    const text = button.getAttribute(FORM_BUSY_TEXT_ATTR);
    if (text === null || button instanceof HTMLInputElement) continue;
    if (busy) {
      state.labels.set(button, button.textContent ?? "");
      button.textContent = text;
    } else if (state.labels.has(button)) button.textContent = state.labels.get(button) ?? "";
  }
  if (!busy) state.labels.clear();
}

const powField = (form: HTMLFormElement): HTMLInputElement | null => {
  const field = form.elements.namedItem(FORM_POW_FIELD);
  return field instanceof HTMLInputElement ? field : null;
};

/** An element of the form as its wrapper describes it, with its controls. */
interface Part extends FormRuleField {
  el: HTMLElement;
  controls: Field[];
}

function elementsOf(form: HTMLFormElement): Part[] {
  return all(form, FORM_FIELD).map((el) => {
    const type = el.getAttribute(FORM_FIELD_TYPE_ATTR) ?? "";
    const number = (attr: string) =>
      el.hasAttribute(attr) ? Number(el.getAttribute(attr)) : undefined;
    const controls = type === "step" ? [] : all<Field>(el, "input,select,textarea");
    const showIf = el.getAttribute(FORM_SHOW_IF_ATTR);
    let within: string[] = [];
    try {
      within = JSON.parse(el.getAttribute(FORM_SHOW_IN_ATTR) ?? "[]") as string[];
    } catch {
      // No answer matches.
    }
    return {
      el,
      controls,
      key: el.getAttribute(FORM_FIELD_ATTR) ?? "",
      type,
      required: el.hasAttribute(FORM_REQUIRED_ATTR),
      options: controls.flatMap((c) =>
        c instanceof HTMLSelectElement ? Array.from(c.options, (o) => o.value) : [c.value],
      ),
      min: number(FORM_MIN_ATTR),
      max: number(FORM_MAX_ATTR),
      showIf: showIf ? { field: showIf, in: within } : undefined,
    };
  });
}

/** What a post would hold under the element's key. */
const valuesOf = (element: Part | undefined): string[] =>
  (element?.controls ?? []).filter((c) => !checkable(c) || c.checked).map((c) => c.value);

const stepsOf = (form: HTMLFormElement) => all(form, FORM_STEP);

/**
 * Applies the conditions and shows the current step: what is hidden, what is disabled, the
 * progress line and the buttons. Returns the steps that count, in order.
 */
function refresh(form: HTMLFormElement): HTMLElement[] {
  if (!form.hasAttribute(FORM_MESSAGES_ATTR)) return [];
  // The runtime checks the answers itself: a browser would stop on a control of a hidden step.
  form.noValidate = true;
  const state = stateOf(form);
  const elements = elementsOf(form);
  const byKey = new Map(elements.map((e) => [e.key, e]));
  const visible = formVisibleKeys(
    elements.filter((e) => e.type !== "consent"),
    (key) => valuesOf(byKey.get(key)),
  );
  for (const e of elements) {
    const off = e.type !== "consent" && !visible.has(e.key);
    // What no longer shows was not refused: it comes back without its error.
    if (off && e.controls.some((c) => c.hasAttribute("aria-invalid"))) mark(e, null);
    if (e.type !== "step") e.el.hidden = off;
    for (const control of e.controls) control.disabled = off;
  }
  prune(form);
  const steps = stepsOf(form);
  const on = steps.filter(
    (s) => !s.hasAttribute(FORM_FIELD_ATTR) || visible.has(s.getAttribute(FORM_FIELD_ATTR) ?? ""),
  );
  // A step that no longer counts gives way to the one before it.
  const current =
    on.find((s) => s === steps[state.step]) ??
    on.findLast((s) => steps.indexOf(s) < state.step) ??
    on[0];
  if (!current) return on;
  form.setAttribute(FORM_STEPPED_ATTR, "");
  state.step = steps.indexOf(current);
  const at = on.indexOf(current);
  const last = at === on.length - 1;
  for (const step of steps) step.hidden = step !== current;
  const progress = form.querySelector<HTMLElement>(FORM_PROGRESS);
  const text = form.querySelector(`[${FORM_PROGRESS_TEXT_ATTR}]`);
  if (progress) progress.hidden = on.length < 2;
  if (text)
    text.textContent = (text.getAttribute(FORM_PROGRESS_TEXT_ATTR) ?? "")
      .replace("{step}", String(at + 1))
      .replace("{total}", String(on.length));
  form.querySelector(FORM_PROGRESS_BAR)?.replaceChildren(
    ...on.map((_, i) => {
      const segment = form.ownerDocument.createElement("span");
      segment.setAttribute(
        FORM_PROGRESS_STEP_ATTR,
        i < at ? "done" : i === at ? "current" : "todo",
      );
      return segment;
    }),
  );
  const show = (selector: string, shown: boolean) => {
    for (const el of all(form, selector)) el.hidden = !shown;
  };
  show(FORM_BACK, at > 0);
  show(FORM_CONTINUE, !last);
  show(SUBMITS, last);
  show(`[${FORM_FIELD_TYPE_ATTR}="consent"]`, last);
  return on;
}

/**
 * Drops from the error summary over `form` the lines of the fields that do not show. A summary
 * left without a line says its general sentence.
 */
function prune(form: HTMLFormElement): void {
  const summary = form.parentElement?.querySelector<HTMLElement>(FORM_ERROR);
  const list = summary?.querySelector("ul");
  if (!summary || !list) return;
  for (const link of all<HTMLAnchorElement>(list, 'a[href^="#"]')) {
    const target = form.ownerDocument.getElementById(link.hash.slice(1));
    if (target && form.contains(target) && (target as Field).disabled)
      closest(link, "li")?.remove();
  }
  if (list.children.length) return;
  list.remove();
  const text = summary.getAttribute(FORM_ERROR_TEXT_ATTR);
  const note = summary.querySelector("p");
  if (text && note) note.textContent = text;
}

/** Shows a step and, with `focus`, moves there: to its title, else to the progress line. */
function go(form: HTMLFormElement, step: HTMLElement | undefined, focus = true): void {
  if (!step) return;
  stateOf(form).step = stepsOf(form).indexOf(step);
  refresh(form);
  if (!focus) return;
  const target =
    step.querySelector<HTMLElement>(":scope > [tabindex]") ??
    form.querySelector<HTMLElement>(`[${FORM_PROGRESS_TEXT_ATTR}]`);
  target?.focus({ preventScroll: true });
  // The top of the step in view, when the last one left the page scrolled past it.
  const top = form.querySelector(FORM_PROGRESS) ?? form;
  const { top: y } = top.getBoundingClientRect();
  if (y < 0 || y > (form.ownerDocument.defaultView?.innerHeight ?? 0)) top.scrollIntoView?.();
}

/** Writes or removes the message of a refused element, as the server renders one. */
function mark(element: Part, message: string | null): void {
  const { el, controls } = element;
  const first = controls[0];
  if (!first) return;
  const id = `${el.id || first.id}-error`;
  const doc = el.ownerDocument;
  let note = doc.getElementById(id);
  if (message === null) note?.remove();
  else {
    if (!note) {
      note = doc.createElement("p");
      note.id = id;
      note.className = FORM_FIELD_ERROR_CLASS;
      el.append(note);
    }
    note.textContent = message;
  }
  // A group is described on its `fieldset`, a lone control on itself.
  const described = el.tagName === "FIELDSET" ? el : first;
  const ids = (described.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((t) => t && t !== id);
  if (message !== null) ids.push(id);
  if (ids.length) described.setAttribute("aria-describedby", ids.join(" "));
  else described.removeAttribute("aria-describedby");
  for (const control of controls) {
    if (message === null) control.removeAttribute("aria-invalid");
    else control.setAttribute("aria-invalid", "true");
  }
}

/**
 * Checks the answers of the elements that show, those of `scope` (a step) or all. A refused one
 * gets its message; the first takes the focus, in its step. True when nothing is refused.
 */
function check(form: HTMLFormElement, scope?: Element): boolean {
  let messages: Record<string, string> = {};
  try {
    messages = JSON.parse(form.getAttribute(FORM_MESSAGES_ATTR) ?? "{}") as typeof messages;
  } catch {
    // The marks stand without a text.
  }
  let first: Part | undefined;
  for (const element of elementsOf(form)) {
    if (element.el.hidden || (scope && !scope.contains(element.el))) continue;
    const code = formFieldError(element, valuesOf(element));
    const text =
      (code === "range" && element.el.getAttribute(FORM_RANGE_TEXT_ATTR)) ||
      (code && messages[code]) ||
      "";
    mark(element, code ? text : null);
    if (code) first ??= element;
  }
  if (!first) return true;
  const step = closest<HTMLElement>(first.el, FORM_STEP);
  if (step?.hidden) go(form, step, false);
  first.controls[0]?.focus();
  return false;
}

/** The step after (`1`) or before (`-1`) the one shown, among those that count. */
function neighbour(form: HTMLFormElement, by: 1 | -1): HTMLElement | undefined {
  const on = refresh(form);
  return on[on.indexOf(stepsOf(form)[stateOf(form).step]!) + by];
}

function onSubmit(e: Event): void {
  const form = closest<HTMLFormElement>(e.target, FORM);
  if (!form || e.defaultPrevented) return;
  if (form.hasAttribute(FORM_MESSAGES_ATTR)) {
    // Enter in a field of an earlier step continues.
    const next = neighbour(form, 1);
    if (next) {
      e.preventDefault();
      if (check(form, stepsOf(form)[stateOf(form).step])) go(form, next);
      return;
    }
    if (!check(form)) return e.preventDefault();
  }
  if (framed(form.ownerDocument)) return e.preventDefault();
  write("session", FORM_KEY_PREFIX + form.getAttribute(FORM_ATTR), JSON.stringify(collect(form)));
  const field = powField(form);
  if (!field) return;
  // The post goes out below through the prototype's `submit` (a field named `submit` would shadow
  // the form's own), which fires no second submit event.
  e.preventDefault();
  if (stateOf(form).sending) return;
  setBusy(form, true);
  void solve(form).then((solution) => {
    // Without a solution the post still goes out: the handler answers `reason=verify` and the
    // typed values come back from sessionStorage.
    field.value = solution ?? "";
    const state = stateOf(form);
    state.pending = null;
    HTMLFormElement.prototype.submit.call(form);
    // The answer is another page. Without one, the form is the visitor's again.
    state.release = setTimeout(() => setBusy(form, false), SEND_TIMEOUT_MS);
  });
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  const win = doc.defaultView;
  // A success message or the closed notice stands where its form was: what the visitor typed
  // there is not needed.
  const done = new Set(
    all(doc, `${FORM_SENT},${FORM_CLOSED}`).map(
      (el) =>
        FORM_KEY_PREFIX + (el.getAttribute(FORM_SENT_ATTR) ?? el.getAttribute(FORM_CLOSED_ATTR)),
    ),
  );
  for (const key of done) remove("session", key);
  // A page may show one form in two blocks. They share a key, and both get the values back.
  for (const form of all<HTMLFormElement>(doc, FORM)) {
    if (!once("form", form)) continue;
    const key = FORM_KEY_PREFIX + form.getAttribute(FORM_ATTR);
    const raw = done.has(key) ? null : read("session", key);
    if (raw) {
      try {
        restore(form, JSON.parse(raw) as Stored);
        form.setAttribute(FORM_DIRTY_ATTR, "");
      } catch {
        // A malformed entry: nothing to put back.
      }
    }
    // The step of the first field the server refused that shows with these answers, whatever
    // step the visitor sent from.
    refresh(form);
    const refused = closest<HTMLElement>(form.querySelector('[aria-invalid="true"]'), FORM_STEP);
    if (refused) stateOf(form).step = stepsOf(form).indexOf(refused);
  }
  for (const form of all<HTMLFormElement>(doc, FORM)) {
    // A preview names the step to open; it is opened once, and again when it names another.
    const state = stateOf(form);
    const open = stepsOf(form).findIndex((s) => s.getAttribute(FORM_STEP_ATTR) === "open");
    if (open !== state.opened) {
      state.opened = open;
      if (open >= 0) state.step = open;
    }
    refresh(form);
  }
  if (!once("forms", doc)) return;
  doc.addEventListener("submit", onSubmit);
  const onInput = (e: Event) => {
    const form = closest<HTMLFormElement>(e.target, FORM);
    const el = closest(e.target, FORM_FIELD);
    form?.setAttribute(FORM_DIRTY_ATTR, "");
    if (!form || !el) return;
    // An answer being changed is no longer the one that was refused.
    const element = elementsOf(form).find((x) => x.el === el);
    if (element?.controls.some((c) => c.hasAttribute("aria-invalid"))) mark(element, null);
    refresh(form);
  };
  doc.addEventListener("input", onInput);
  doc.addEventListener("change", onInput);
  doc.addEventListener("click", (e) => {
    const button = closest(e.target, `${FORM_BACK},${FORM_CONTINUE}`);
    const form = closest<HTMLFormElement>(button, FORM);
    if (button && form) {
      // Not while the post is on its way.
      if (stateOf(form).sending) return;
      if (button.matches(FORM_BACK)) go(form, neighbour(form, -1));
      else if (check(form, stepsOf(form)[stateOf(form).step])) go(form, neighbour(form, 1));
      return;
    }
    // A link of the error summary to a field of another step opens that step first.
    const link = closest<HTMLAnchorElement>(e.target, `${FORM_ERROR} a[href^="#"]`);
    const target = link && doc.getElementById(link.hash.slice(1));
    const step = closest<HTMLElement>(target, FORM_STEP);
    if (!target || !step?.hidden || (target as Field).disabled) return;
    e.preventDefault();
    go(closest<HTMLFormElement>(step, FORM)!, step, false);
    target.focus();
  });
  doc.addEventListener("focusin", (e) => {
    const form = closest<HTMLFormElement>(e.target, FORM);
    if (form && powField(form) && !framed(doc)) void solve(form);
  });
  // Back from the next page through the back/forward cache: the forms are usable again.
  win?.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    for (const form of all<HTMLFormElement>(doc, FORM)) if (states.has(form)) setBusy(form, false);
  });
  // The handler's redirect targets the summary, and some browsers focus a focusable fragment
  // target by themselves. Where that did not happen, the focus is set on load, and once more
  // after the next frame: Chromium applies the fragment in a frame after load, and a fragment
  // that is not focusable (`#form-{key}` after `?sent=`) clears the focus there.
  const params = new URLSearchParams(doc.location.search);
  const selector = params.has("error") ? FORM_ERROR : params.has("sent") ? FORM_SENT : null;
  const outcome = selector ? doc.querySelector<HTMLElement>(selector) : null;
  if (!outcome) return;
  const focus = () => {
    if (doc.activeElement !== outcome) outcome.focus();
  };
  const settle = () => {
    focus();
    win?.requestAnimationFrame?.(() => win.setTimeout(focus, 0));
  };
  if (doc.readyState === "complete") settle();
  else win?.addEventListener("load", settle, { once: true });
}
