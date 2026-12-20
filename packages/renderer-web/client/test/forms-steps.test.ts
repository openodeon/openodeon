// @vitest-environment jsdom
// Steps, conditions and the runtime's own checks, over a form the renderer drew.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enhance } from "../forms.ts";
import { FORM_KEY_PREFIX } from "../hooks.ts";
import { renderFormPreview, type FormItem, type FormPreviewInput } from "../../src/index.ts";
import { fixtureData, fixtureSnapshot, NOW, translator, URLS } from "../../test/harness.ts";
import { $, click, freshVisitor, load } from "./page.ts";

const ID = "f0a00000-0000-4000-8000-0000000000aa";
const KEY = FORM_KEY_PREFIX + ID;

/** Three steps, the last one shown only to those who ask for it. */
const FORM: FormItem = {
  id: ID,
  key: "join",
  name: "Join",
  fields: [
    { key: "name", type: "text", label: "Name", required: true },
    { key: "email", type: "email", label: "Email", help: "We answer there." },
    { key: "phone", type: "phone", label: "Phone" },
    { key: "about", type: "step", label: "About you" },
    {
      key: "role",
      type: "select",
      display: "radio",
      label: "Role",
      required: true,
      options: [
        { value: "bar", label: "Bar" },
        { value: "stage", label: "Stage" },
      ],
    },
    {
      key: "hours",
      type: "number",
      label: "Hours",
      min: 2,
      max: 8,
      required: true,
      showIf: { field: "role", in: ["bar"] },
    },
    {
      key: "days",
      type: "multiselect",
      label: "Days",
      required: true,
      options: [
        { value: "fri", label: "Friday" },
        { value: "sat", label: "Saturday" },
      ],
    },
    { key: "since", type: "date", label: "Since" },
    {
      key: "size",
      type: "select",
      label: "Shirt",
      options: [
        { value: "s", label: "S" },
        { value: "m", label: "M" },
      ],
    },
    { key: "more", type: "checkbox", label: "I have more to say" },
    { key: "extra", type: "step", label: "More", showIf: { field: "more", in: ["yes"] } },
    { key: "note", type: "info", label: "Thanks", help: "Tell us." },
    { key: "message", type: "textarea", label: "Message", required: true },
  ],
  consentText: "I agree.",
  status: "published",
  schemaVersion: 1,
};

const document_ = (extra: Partial<FormPreviewInput> = {}) =>
  renderFormPreview({
    form: FORM,
    snapshot: fixtureSnapshot("en"),
    data: fixtureData("en"),
    now: NOW,
    urls: URLS,
    t: translator("en"),
    ...extra,
  }).html;

const form = () => $<HTMLFormElement>("form[data-odeon-form]");
const control = <E extends HTMLElement = HTMLInputElement>(name: string) =>
  $<E>(`[name="${name}"]`);
const wrapper = (key: string) => $(`[data-odeon-field="${key}"]`);
const steps = () => Array.from(document.querySelectorAll<HTMLElement>("[data-odeon-form-step]"));
const shownStep = () => steps().findIndex((s) => !s.hidden);
const progress = () => $("[data-odeon-form-progress-text]").textContent;
const bar = () =>
  Array.from($("[data-odeon-form-progress-bar]").children, (s) =>
    s.getAttribute("data-odeon-form-progress-step"),
  );
const errorOf = (id: string) => document.getElementById(`${id}-error`)?.textContent ?? null;
const type = (name: string, value: string) => {
  const el = control<HTMLInputElement>(name);
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const tick = (selector: string, on = true) => {
  const el = $<HTMLInputElement>(selector);
  el.checked = on;
  el.dispatchEvent(new Event("change", { bubbles: true }));
};
const next = () => click($("button[data-odeon-form-continue]"));
const back = () => click($("button[data-odeon-form-back]"));
const submit = () => form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

function start(html = document_(), path = "/form/join") {
  load(html, path);
  enhance(document);
}

/** Fills the first two steps with answers the server takes. */
function fillTwoSteps() {
  type("name", "Ada");
  next();
  tick("#form-join-role-1");
  tick("#form-join-days-0");
}

describe("a form with steps", () => {
  let posted: number;

  beforeEach(() => {
    freshVisitor();
    posted = 0;
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {
      posted++;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 503 })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("checks the step on Continue with the server's messages, and focuses the first refusal", () => {
    start();
    type("email", "ada@");
    next();
    expect(shownStep()).toBe(0);
    expect(errorOf("form-join-name")).toBe("This field is required.");
    expect(errorOf("form-join-email")).toBe("Enter a valid email address.");
    const name = control("name");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe("form-join-name-error");
    // The help text stays in the description, before the error.
    expect(control("email").getAttribute("aria-describedby")).toBe(
      "form-join-email-help form-join-email-error",
    );
    expect(document.activeElement).toBe(name);
    // Nothing of a later step was checked.
    expect(errorOf("form-join-role")).toBeNull();
    // An answer being changed is no longer refused.
    type("name", "Ada");
    expect(errorOf("form-join-name")).toBeNull();
    expect(name.hasAttribute("aria-invalid")).toBe(false);
    expect(name.hasAttribute("aria-describedby")).toBe(false);
    type("email", "");
    expect(control("email").getAttribute("aria-describedby")).toBe("form-join-email-help");
  });

  it("applies a condition live: hidden means disabled, not checked and not posted", () => {
    start();
    type("name", "Ada");
    next();
    expect(wrapper("hours").hidden).toBe(true);
    expect(control("hours").disabled).toBe(true);
    tick("#form-join-role-0");
    expect(wrapper("hours").hidden).toBe(false);
    expect(control("hours").disabled).toBe(false);
    type("hours", "5");
    expect(new FormData(form()).get("hours")).toBe("5");
    tick("#form-join-role-1");
    expect(wrapper("hours").hidden).toBe(true);
    expect(new FormData(form()).has("hours")).toBe(false);
    // Required, but hidden: the form goes out without it.
    tick("#form-join-days-0");
    tick("#form-join-consent");
    submit();
    expect(errorOf("form-join-hours")).toBeNull();
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it("counts a conditional step only while its condition holds, and skips it otherwise", () => {
    start();
    fillTwoSteps();
    expect(progress()).toBe("Step 2 of 2");
    expect($("button[type=submit]").hidden).toBe(false);
    expect(control<HTMLTextAreaElement>("message").disabled).toBe(true);
    tick('[name="more"]');
    expect(progress()).toBe("Step 2 of 3");
    expect(bar()).toEqual(["done", "current", "todo"]);
    expect($("button[type=submit]").hidden).toBe(true);
    expect($("button[data-odeon-form-continue]").hidden).toBe(false);
    expect(control<HTMLTextAreaElement>("message").disabled).toBe(false);
    next();
    expect(shownStep()).toBe(2);
    expect(progress()).toBe("Step 3 of 3");
    expect(document.activeElement).toBe($("#form-join-extra-title"));
    // Back, and the answer that showed the step is taken away: two steps again.
    back();
    tick('[name="more"]', false);
    expect(progress()).toBe("Step 2 of 2");
    expect($("button[type=submit]").hidden).toBe(false);
  });

  it("refuses each type as the server does", () => {
    start();
    type("name", "Ada");
    type("phone", "12");
    next();
    expect(errorOf("form-join-phone")).toBe("Enter a valid phone number.");
    type("phone", "+34 600 000 000");
    next();
    next();
    // A group is described on its fieldset, and each of its inputs is marked.
    expect(errorOf("form-join-role")).toBe("This field is required.");
    expect(wrapper("role").getAttribute("aria-describedby")).toBe("form-join-role-error");
    expect($("#form-join-role-1").getAttribute("aria-invalid")).toBe("true");
    expect(errorOf("form-join-days")).toBe("This field is required.");
    expect(document.activeElement).toBe($("#form-join-role-0"));
    tick("#form-join-role-0");
    expect(errorOf("form-join-role")).toBeNull();
    expect(wrapper("role").hasAttribute("aria-describedby")).toBe(false);
    tick("#form-join-days-1");
    const hours = (value: string) => {
      type("hours", value);
      submit();
      return errorOf("form-join-hours");
    };
    expect(hours("")).toBe("This field is required.");
    expect(hours("many")).toBe("Enter a number.");
    expect(hours("9")).toBe("Enter a number between 2 and 8.");
    expect(hours("1,5")).toBe("Enter a number between 2 and 8.");
    expect(hours("2,5")).toBeNull();
    // The consent box is the last thing asked.
    expect(errorOf("form-join-consent")).toBe("Your agreement is needed to send this form.");
    expect(document.activeElement).toBe($("#form-join-consent"));
    expect(posted).toBe(0);
  });

  it("comes back from a refused post on the step it was sent from, with the answers", () => {
    start();
    fillTwoSteps();
    tick("#form-join-consent");
    submit();
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toMatchObject({ role: "stage", _step: 1 });
    start(document_({ state: "errors" }), "/form/join?error=join&reason=verify");
    expect(shownStep()).toBe(1);
    expect($<HTMLInputElement>("#form-join-role-1").checked).toBe(true);
    expect($<HTMLInputElement>("#form-join-days-0").checked).toBe(true);
    expect(form().hasAttribute("data-odeon-form-dirty")).toBe(true);
  });
});
