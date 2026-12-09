// @vitest-environment jsdom
// Steps, conditions and the runtime's own checks, over a form the renderer drew.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collect, enhance, restore } from "../forms.ts";
import { FORM_KEY_PREFIX } from "../hooks.ts";
import { renderFormPreview, type FormItem, type FormPreviewInput } from "../../src/index.ts";
import { fixtureData, fixtureSnapshot, NOW, translator, URLS } from "../../test/harness.ts";
import { $, click, denyStorage, freshVisitor, load } from "./page.ts";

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

  it("shows every step at once, and the submit button, without the runtime", () => {
    load(document_(), "/form/join");
    expect(steps().map((s) => s.hidden)).toEqual([false, false, false]);
    expect($("[data-odeon-form-progress]").hidden).toBe(true);
    expect($("button[data-odeon-form-continue]").hidden).toBe(true);
    expect($("button[type=submit]").hidden).toBe(false);
  });

  it("shows the first step under the progress line, with Continue alone", () => {
    start();
    expect(form().noValidate).toBe(true);
    expect(form().hasAttribute("data-odeon-form-stepped")).toBe(true);
    expect(steps().map((s) => s.hidden)).toEqual([false, true, true]);
    // The last step counts only once it is asked for.
    expect($("[data-odeon-form-progress]").hidden).toBe(false);
    expect(progress()).toBe("Step 1 of 2");
    expect(bar()).toEqual(["current", "todo"]);
    expect($("button[data-odeon-form-back]").hidden).toBe(true);
    expect($("button[data-odeon-form-continue]").hidden).toBe(false);
    expect($("button[type=submit]").hidden).toBe(true);
    expect(wrapper("_consent").hidden).toBe(true);
    // What another step holds is still part of the post.
    expect(control("days").disabled).toBe(false);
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

  it("moves to the next step and back, with the focus on the step's title", () => {
    start();
    type("name", "Ada");
    next();
    expect(shownStep()).toBe(1);
    expect(progress()).toBe("Step 2 of 2");
    expect(bar()).toEqual(["done", "current"]);
    expect(document.activeElement).toBe($("#form-join-about-title"));
    expect($("#form-join-about-title").getAttribute("aria-describedby")).toBe("form-join-progress");
    expect($("button[data-odeon-form-back]").hidden).toBe(false);
    expect($("button[data-odeon-form-continue]").hidden).toBe(true);
    expect($("button[type=submit]").hidden).toBe(false);
    expect(wrapper("_consent").hidden).toBe(false);
    back();
    expect(shownStep()).toBe(0);
    // The first step has no title: the progress line takes the focus.
    expect(document.activeElement).toBe($("[data-odeon-form-progress-text]"));
    expect(control("name").value).toBe("Ada");
  });

  it("continues on Enter in a field of an earlier step, and posts nothing", () => {
    start();
    expect(submit()).toBe(false);
    expect(shownStep()).toBe(0);
    expect(errorOf("form-join-name")).toBe("This field is required.");
    type("name", "Ada");
    expect(submit()).toBe(false);
    expect(shownStep()).toBe(1);
    expect(posted).toBe(0);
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

  it("opens the step of the first refusal when everything is checked on submit", async () => {
    start();
    fillTwoSteps();
    tick("#form-join-consent");
    control("name").value = "";
    expect(submit()).toBe(false);
    expect(shownStep()).toBe(0);
    expect(document.activeElement).toBe(control("name"));
    expect(posted).toBe(0);
    type("name", "Ada");
    next();
    submit();
    await vi.waitFor(() => expect(posted).toBe(1));
  });

  it("parks every kind of control and the step, and puts them back", () => {
    start();
    fillTwoSteps();
    tick("#form-join-days-1");
    type("since", "2027-07-01");
    control<HTMLSelectElement>("size").value = "m";
    const stored = collect(form());
    expect(stored).toEqual({
      name: "Ada",
      email: "",
      phone: "",
      role: "stage",
      hours: "",
      days: ["fri", "sat"],
      since: "2027-07-01",
      size: "m",
      more: false,
      message: "",
      _step: 1,
    });
    load(document_(), "/form/join");
    restore(form(), stored);
    expect(collect(form())).toEqual(stored);
    expect($<HTMLInputElement>("#form-join-role-0").checked).toBe(false);
    expect($<HTMLInputElement>("#form-join-role-1").checked).toBe(true);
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

  it("comes back on the step and with the answers after a reload of its first address", () => {
    start();
    fillTwoSteps();
    tick("#form-join-consent");
    submit();
    // The post never answered, and the page is loaded anew without an outcome.
    for (const _ of [1, 2]) {
      start(document_(), "/form/join?source=app");
      expect(shownStep()).toBe(1);
      expect(control("name").value).toBe("Ada");
      expect($<HTMLInputElement>("#form-join-role-1").checked).toBe(true);
      expect(form().hasAttribute("data-odeon-form-dirty")).toBe(true);
    }
    // Sent: nothing is kept, and nothing is dirty.
    start(document_({ state: "sent" }), "/form/join?sent=join");
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(document.querySelector("[data-odeon-form-dirty]")).toBeNull();
  });

  it("ignores Back and Continue while the post is on its way", async () => {
    start();
    fillTwoSteps();
    tick("#form-join-consent");
    expect(submit()).toBe(false);
    expect(form().getAttribute("aria-busy")).toBe("true");
    expect($("button[data-odeon-form-back]").getAttribute("aria-disabled")).toBe("true");
    back();
    expect(shownStep()).toBe(1);
    await vi.waitFor(() => expect(posted).toBe(1));
    back();
    expect(shownStep()).toBe(1);
  });

  it("forgets the error of a field that hides, and drops its line from the summary", () => {
    start();
    fillTwoSteps();
    tick("#form-join-role-0");
    tick("#form-join-consent");
    submit();
    expect(errorOf("form-join-hours")).toBe("This field is required.");
    tick("#form-join-role-1");
    expect(wrapper("hours").hidden).toBe(true);
    expect(errorOf("form-join-hours")).toBeNull();
    expect(control("hours").hasAttribute("aria-invalid")).toBe(false);
    // Back, it is a field nobody refused yet.
    tick("#form-join-role-0");
    expect(wrapper("hours").hidden).toBe(false);
    expect(errorOf("form-join-hours")).toBeNull();
    expect(control("hours").hasAttribute("aria-invalid")).toBe(false);
  });

  it("lists no refused field that cannot be reached, and stops no click it cannot serve", () => {
    // Nothing was parked (another browser, storage off): the conditional step does not count.
    const errors = [
      { key: "name", code: "required" },
      { key: "hours", code: "required" },
      { key: "message", code: "required" },
    ] as const;
    start(document_({ state: "errors", errors }), "/form/join?error=join&fields=x");
    const links = () =>
      Array.from(document.querySelectorAll(".form-error a"), (a) => a.getAttribute("href"));
    expect(links()).toEqual(["#form-join-name"]);
    expect(shownStep()).toBe(0);
    expect(control<HTMLTextAreaElement>("message").hasAttribute("aria-invalid")).toBe(false);
    expect(errorOf("form-join-message")).toBeNull();
    expect(click($(".form-error a")).defaultPrevented).toBe(false);

    // Every field the server named is out of reach: the summary says so in general.
    start(
      document_({ state: "errors", errors: errors.slice(1) }),
      "/form/join?error=join&fields=x",
    );
    expect(links()).toEqual([]);
    expect($(".form-error").querySelector("ul")).toBeNull();
    expect($(".form-error p").textContent).toBe(
      "The form could not be sent. Please check your answers and try again.",
    );
    expect(shownStep()).toBe(0);
  });

  it("opens the first step that holds a field the server refused, and follows the summary's links", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ name: "Ada", role: "bar", _step: 0 }));
    const errors = [
      { key: "hours", code: "range" },
      { key: "days", code: "required" },
    ] as const;
    start(document_({ state: "errors", errors }), "/form/join?error=join&fields=x");
    expect(shownStep()).toBe(1);
    expect(wrapper("hours").hidden).toBe(false);
    expect(errorOf("form-join-hours")).toBe("Enter a number between 2 and 8.");
    // A link of the summary to a group leads to its first input.
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".form-error a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#form-join-hours",
      "#form-join-days-0",
    ]);
    back();
    expect(shownStep()).toBe(0);
    expect(click(links[1]!).defaultPrevented).toBe(true);
    expect(shownStep()).toBe(1);
    expect(document.activeElement).toBe($("#form-join-days-0"));
  });

  it("opens the step a preview names, and another when it names another", () => {
    start(document_({ open: "days" }));
    expect(shownStep()).toBe(1);
    back();
    enhance(document);
    expect(shownStep()).toBe(0);
    for (const step of steps()) step.setAttribute("data-odeon-form-step", "");
    steps()[1]!.setAttribute("data-odeon-form-step", "open");
    enhance(document);
    expect(shownStep()).toBe(0);
    steps()[1]!.setAttribute("data-odeon-form-step", "");
    enhance(document);
    steps()[1]!.setAttribute("data-odeon-form-step", "open");
    enhance(document);
    expect(shownStep()).toBe(1);
  });

  it("works in a sandboxed frame, where nothing is stored, fetched or posted", () => {
    const allow = denyStorage();
    const parent = Object.getOwnPropertyDescriptor(window, "parent");
    Object.defineProperty(window, "parent", { value: {}, configurable: true });
    try {
      start();
      next();
      expect(errorOf("form-join-name")).toBe("This field is required.");
      fillTwoSteps();
      expect(shownStep()).toBe(1);
      tick("#form-join-role-0");
      expect(wrapper("hours").hidden).toBe(false);
      type("hours", "4");
      tick("#form-join-consent");
      expect(submit()).toBe(false);
      expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
      expect(posted).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      allow();
      if (parent) Object.defineProperty(window, "parent", parent);
    }
  });

  it("drops the parked answers where the closed notice stands", () => {
    sessionStorage.setItem(KEY, JSON.stringify({ name: "Ada" }));
    start(document_({ state: "closed" }), "/form/join");
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe("a form without steps", () => {
  it("has no progress line, shows its submit button and is checked on submit", () => {
    freshVisitor();
    const fields = FORM.fields.filter((f) => f.type !== "step");
    start(document_({ form: { ...FORM, fields } }));
    expect(document.querySelector("[data-odeon-form-progress]")).toBeNull();
    expect(form().hasAttribute("data-odeon-form-stepped")).toBe(false);
    expect($("button[type=submit]").hidden).toBe(false);
    expect(wrapper("_consent").hidden).toBe(false);
    expect(collect(form())).not.toHaveProperty("_step");
    // Conditions hold as in any form.
    expect(wrapper("hours").hidden).toBe(true);
    expect(submit()).toBe(false);
    expect(errorOf("form-join-name")).toBe("This field is required.");
    expect(document.activeElement).toBe(control("name"));
  });
});
