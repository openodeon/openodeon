/**
 * The form builder on a form's screen: cards that open one at a time, the menu that adds each
 * type, a type change, a copy, the "show only when" editor and what happens to a rule whose
 * element goes or moves, steps as dividers, the two cards that end the list (the send button and
 * what shows after sending), what a translator may change, what a save sends (a rich form goes
 * back as it came, and a text edit changes that text alone), a new form from a template, and the
 * preview, which is given the draft and the open element and shows the sent state while the
 * ending is edited. Also what must never happen silently: a rule rewritten by reordering choices or orphaned by typing a key, later work
 * lost to an Undo, a type change that drops choices without a way back.
 */
import { FORM_FIELD_TYPES } from "@openodeon/schema";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FormScreen } from "../../../src/audience/forms/form.tsx";
import type { FormElement } from "../../../src/audience/forms/model.ts";
import { FormPreviewEngine } from "../../../src/audience/forms/preview.tsx";
import type { Engine } from "../../../src/editor/preview/context.tsx";
import type { FormRenderRequest } from "../../../src/editor/preview/engine.ts";
import { renderInApp } from "../../render.tsx";
import { serve, type Served } from "../../site/publish/serve.ts";

const fields: FormElement[] = [
  {
    key: "name",
    type: "text",
    label: { en: "Your name", fr: "Votre nom" },
    help: { en: "As on your ticket" },
    placeholder: { en: "Ada Lovelace" },
    required: true,
  },
  {
    key: "team",
    type: "select",
    display: "radio",
    label: { en: "Team" },
    options: [
      { value: "bar", label: { en: "Bar" } },
      { value: "stage", label: { en: "Stage" } },
    ],
  },
  { key: "more", type: "step", label: { en: "More about you" } },
  {
    key: "which",
    type: "text",
    label: { en: "Which stage?" },
    showIf: { field: "team", in: ["stage"] },
  },
  { key: "hours", type: "number", label: { en: "Hours a day" }, min: 1, max: 8 },
  { key: "news", type: "checkbox", label: { en: "Newsletter" } },
];
const ID = "00000000-0000-4000-8000-0000000000f1";
const form = {
  id: ID,
  eventId: "e",
  key: "volunteers",
  name: "Volunteers",
  status: "draft",
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
  fields,
  successMessage: { en: "**Thanks**" },
};

let api: Served;
beforeEach(() => {
  api = serve();
  api.on("GET", `/v1/forms/${ID}`, form);
  api.on("GET", `/v1/forms/${ID}/usage`, { items: [] });
  api.handle("PATCH", `/v1/forms/${ID}`, ({ body }) => ({
    ...form,
    ...(body as object),
    updatedAt: "2027-01-02T00:00:00Z",
  }));
});

const open = async (formId = ID, role = "owner") => {
  const r = renderInApp(<FormScreen formId={formId} />, { role, router: true });
  if (formId !== "new") await screen.findByTestId("form-fields");
  return r;
};
const cards = () => screen.getAllByTestId("form-field");
/** The button that opens the card named, and the card around it. */
const head = (name: string | RegExp) =>
  screen.getAllByRole("button", { name }).find((b) => b.id.endsWith("-head"))!;
const card = (name: string | RegExp) =>
  head(name).closest<HTMLElement>("[data-testid=form-field],[data-testid=form-step]")!;
const save = () => userEvent.click(screen.getByRole("button", { name: "Save" }));
const tab = (name: "Build" | "Settings") =>
  userEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
const isOn = (name: "Build" | "Settings") =>
  screen.getByRole("tab", { name: new RegExp(`^${name}`) }).getAttribute("aria-selected") ===
  "true";
/** The button of a card that ends the list: the send button, or what shows after sending. */
const endCard = (which: "send" | "after") =>
  within(screen.getByTestId(`form-end-${which}`)).getAllByRole("button")[0]!;
const patched = () =>
  api.calls.find((c) => c.method === "PATCH")?.body as { fields: FormElement[] };

describe("the cards", () => {
  it("closes each element to a line and opens one at a time, on its first input", async () => {
    await open();
    expect(cards()).toHaveLength(5);
    const name = head(/Your name/);
    expect(name.textContent).toContain("Short text");
    expect(name.textContent).toContain("Required");
    expect(name.getAttribute("aria-expanded")).toBe("false");
    expect(within(card(/Which stage/)).getByTestId("form-field-conditional")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();

    await userEvent.click(name);
    expect(name.getAttribute("aria-expanded")).toBe("true");
    const question = screen.getByRole("textbox", { name: "Question" }) as HTMLInputElement;
    expect(question.value).toBe("Your name");
    await waitFor(() => expect(document.activeElement).toBe(question));
    expect((screen.getByRole("textbox", { name: "Help text" }) as HTMLTextAreaElement).value).toBe(
      "As on your ticket",
    );
    expect((screen.getByRole("textbox", { name: "Placeholder" }) as HTMLInputElement).value).toBe(
      "Ada Lovelace",
    );

    await userEvent.click(head(/Team/));
    expect(screen.getAllByRole("textbox", { name: "Question" })).toHaveLength(1);
    expect(name.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("radio", { name: "List" }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(head(/Team/));
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
  });

  it("shows a step as a divider, and names the first step when the form has steps", async () => {
    await open();
    const steps = screen.getAllByTestId("form-step");
    expect(steps.map((s) => s.textContent)).toEqual([
      expect.stringMatching(/^Step 1/),
      expect.stringMatching(/^Step 2More about you/),
    ]);
    await userEvent.click(within(steps[0]!).getByRole("button", { name: "Add a title" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Step title" }), "You");
    expect(screen.getAllByTestId("form-step").map((s) => s.textContent?.slice(0, 9))).toEqual([
      "Step 1You",
      "Step 2Mor",
    ]);
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(patched().fields[0]).toEqual({ key: "you", type: "step", label: { en: "You" } });
  });

  it("adds each type from the menu, opened, with a key made from its label", async () => {
    await open();
    for (const type of ["Long text", "Email address", "Phone number", "Date"]) {
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(`^${type}`) }));
    }
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(FORM_FIELD_TYPES.length);
    expect(
      within(menu)
        .getAllByRole("group")
        .map((g) => g.getAttribute("aria-label")),
    ).toEqual(["Text", "Choices", "Layout"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: /^Several choices/ }));
    const question = screen.getByRole("textbox", { name: "Question" });
    await waitFor(() => expect(document.activeElement).toBe(question));
    await userEvent.type(question, "Favourite days");
    await userEvent.type(screen.getByRole("textbox", { name: "Label of choice 1" }), "Friday");
    await userEvent.click(screen.getByRole("button", { name: "Add a choice" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Label of choice 2" }), "Saturday");
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(
      (screen.getByRole("textbox", { name: "Name in exports" }) as HTMLInputElement).value,
    ).toBe("favourite_days");
    expect(screen.getByText("11 of 40 fields")).toBeTruthy();
    // The four before it have no label yet: the save says so and opens the first of them.
    await save();
    expect((await screen.findByTestId("form-fields-summary")).textContent).toMatch(/^4 fields/);
    expect(await screen.findByText(/Give it a text in English/)).toBeTruthy();
    expect(within(card(/Untitled/)).getByTestId("form-field-issue")).toBeTruthy();
    expect(patched()).toBeUndefined();
  });

  it("drops what a new type does not take, and copies an element under a key of its own", async () => {
    await open();
    await userEvent.click(head(/Hours a day/));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Type" }), "date");
    expect(screen.queryByRole("spinbutton", { name: "Smallest number" })).toBeNull();
    await userEvent.click(head(/Your name/));
    await userEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(cards()).toHaveLength(6);
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    const sent = patched().fields;
    expect(sent.map((f) => f.key)).toEqual([
      "name",
      "name_2",
      "team",
      "more",
      "which",
      "hours",
      "news",
    ]);
    expect(sent[1]).toEqual({ ...fields[0], key: "name_2" });
    expect(sent[5]).toEqual({ key: "hours", type: "date", label: { en: "Hours a day" } });
  });
});

describe("show only when", () => {
  it("offers the earlier choices and checkboxes, and their answers", async () => {
    await open();
    await userEvent.click(head(/Your name/));
    expect(screen.getByTestId("show-if-none").textContent).toMatch(
      /put a choice or a checkbox above/,
    );
    await userEvent.click(head(/Newsletter/));
    const rule = screen.getByRole("combobox", { name: "Show only when" });
    expect(
      within(rule)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Always shown", "Team"]);
    await userEvent.selectOptions(rule, "team");
    const answers = within(screen.getByTestId("show-if"));
    expect((answers.getByRole("checkbox", { name: "Bar" }) as HTMLInputElement).checked).toBe(true);
    await userEvent.click(answers.getByRole("checkbox", { name: "Stage" }));
    await userEvent.click(answers.getByRole("checkbox", { name: "Bar" }));
    await userEvent.click(answers.getByRole("checkbox", { name: "Bar" }));
    // A checkbox is read as ticked or not.
    await userEvent.click(head(/Hours a day/));
    await userEvent.click(screen.getByRole("button", { name: "Move down: Hours a day" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Show only when" }), "news");
    await userEvent.click(
      within(screen.getByTestId("show-if")).getByRole("checkbox", { name: "Not ticked" }),
    );
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    const sent = patched().fields;
    expect(sent[4]).toMatchObject({ key: "news", showIf: { field: "team", in: ["bar", "stage"] } });
    expect(sent[5]).toMatchObject({ key: "hours", showIf: { field: "news", in: ["yes", "no"] } });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Show only when" }), "");
    expect(screen.queryByTestId("show-if")?.textContent).not.toMatch(/Ticked/);
  });

  it("asks before deleting what a rule reads, then lets the rule go, with a way back", async () => {
    await open();
    await userEvent.click(head(/Team/));
    await userEvent.click(within(card(/Team/)).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/1 other field shows only for some of its answers/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(cards()).toHaveLength(4);
    expect(within(card(/Which stage/)).queryByTestId("form-field-conditional")).toBeNull();
    // The focus goes to the card that took its place.
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/More about you/));
    const told = await screen.findByText("“Team” deleted.");
    await userEvent.click(within(told.closest("li")!).getByRole("button", { name: "Undo" }));
    expect(cards()).toHaveLength(5);
    expect(within(card(/Which stage/)).getByTestId("form-field-conditional")).toBeTruthy();
  });

  it("lets go of a rule when what it reads moves below, or stops having answers", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Move down: Team" }));
    await userEvent.click(screen.getByRole("button", { name: "Move down: Team" }));
    expect(within(card(/Which stage/)).queryByTestId("form-field-conditional")).toBeNull();
    const told = await screen.findByText(/“Which stage\?” now always shows/);
    await userEvent.click(within(told.closest("li")!).getByRole("button", { name: "Undo" }));
    expect(within(card(/Which stage/)).getByTestId("form-field-conditional")).toBeTruthy();
    await userEvent.click(head(/Team/));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Type" }), "text");
    expect(within(card(/Which stage/)).queryByTestId("form-field-conditional")).toBeNull();
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(patched().fields.some((f) => f.showIf)).toBe(false);
  });
});

describe("what must not happen silently", () => {
  const toastOf = (text: string | RegExp) =>
    screen.findByText(text).then((el) => within(el.closest("li")!));

  it("leaves a rule on its answer when the choices are reordered", async () => {
    await open();
    await userEvent.click(head(/Team/));
    await userEvent.click(screen.getByRole("button", { name: "Move choice 1 down" }));
    expect(
      (screen.getByRole("textbox", { name: "Label of choice 1" }) as HTMLInputElement).value,
    ).toBe("Stage");
    expect(screen.queryByText(/now always shows/)).toBeNull();
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(patched().fields[1]!.options!.map((o) => o.value)).toEqual(["stage", "bar"]);
    expect(patched().fields[3]!.showIf).toEqual({ field: "team", in: ["stage"] });
  });

  it("keeps a rule on its field while the field's key is cleared and typed again", async () => {
    await open();
    await userEvent.click(head(/Team/));
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    const key = screen.getByRole("textbox", { name: "Name in exports" });
    await userEvent.clear(key);
    await userEvent.type(key, "crew");
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(patched().fields[1]!.key).toBe("crew");
    expect(patched().fields[3]!.showIf).toEqual({ field: "crew", in: ["stage"] });
  });

  it("says when a rule reads nothing any more, and offers to remove it", async () => {
    await open();
    await userEvent.click(head(/Team/));
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    await userEvent.clear(screen.getByRole("textbox", { name: "Name in exports" }));
    // The field has no name for now: the card of what reads it says so, with a way out.
    await userEvent.click(head(/Which stage/));
    const orphan = screen.getByTestId("show-if-orphan");
    expect(orphan.textContent).toMatch(/no longer above this one, or has no name in exports/);
    await userEvent.click(within(orphan).getByRole("button", { name: "Remove the rule" }));
    expect(screen.queryByTestId("show-if-orphan")).toBeNull();
    expect(within(card(/Which stage/)).queryByTestId("form-field-conditional")).toBeNull();
  });

  it("undoes the one change of its toast, and keeps what was done since", async () => {
    await open();
    await userEvent.click(head(/Hours a day/));
    await userEvent.click(within(card(/Hours a day/)).getByRole("button", { name: "Delete" }));
    expect(cards()).toHaveLength(4);
    // Since the deletion: another element is renamed, and one is added.
    await userEvent.click(head(/Your name/));
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), {
      target: { value: "Full name" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Date/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), {
      target: { value: "Arrival" },
    });
    await userEvent.click((await toastOf("“Hours a day” deleted.")).getByText("Undo"));
    expect(cards()).toHaveLength(6);
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(patched().fields.map((f) => f.key)).toEqual([
      "name",
      "team",
      "more",
      "which",
      "hours",
      "news",
      "arrival",
    ]);
    expect(patched().fields[0]!.label).toEqual({ en: "Full name", fr: "Votre nom" });
    expect(patched().fields[4]).toEqual(fields[4]);
  });

  it("says what a type change dropped, with a way back", async () => {
    await open();
    await userEvent.click(head(/Hours a day/));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Type" }), "date");
    const hours = await toastOf(
      "“Hours a day” changed type and lost: its smallest and largest number.",
    );
    await userEvent.click(hours.getByText("Undo"));
    expect(
      (screen.getByRole("spinbutton", { name: "Smallest number" }) as HTMLInputElement).value,
    ).toBe("1");
    // Choices, and the rule that read them: one notice, one way back for both.
    await userEvent.click(head(/Team/));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Type" }), "text");
    const team = await toastOf("“Team” changed type and lost: its choices.");
    expect(team.getByText(/“Which stage\?” now always shows/)).toBeTruthy();
    await userEvent.click(team.getByText("Undo"));
    expect(
      (screen.getByRole("textbox", { name: "Label of choice 2" }) as HTMLInputElement).value,
    ).toBe("Stage");
    expect(within(card(/Which stage/)).getByTestId("form-field-conditional")).toBeTruthy();
    // A change that drops nothing says nothing.
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Type" }), "multiselect");
    expect(screen.queryByText(/“Team” changed type/)).toBeNull();
  });

  it("puts the focus in a new choice, and adds the next one with Enter", async () => {
    await open();
    await userEvent.click(head(/Team/));
    await userEvent.click(screen.getByRole("button", { name: "Add a choice" }));
    const third = await screen.findByRole("textbox", { name: "Label of choice 3" });
    await waitFor(() => expect(document.activeElement).toBe(third));
    await userEvent.type(third, "Gate{Enter}");
    const fourth = await screen.findByRole("textbox", { name: "Label of choice 4" });
    await waitFor(() => expect(document.activeElement).toBe(fourth));
    // Enter saved nothing, and an empty choice goes with Backspace.
    expect(patched()).toBeUndefined();
    await userEvent.keyboard("{Backspace}");
    expect(screen.queryByRole("textbox", { name: "Label of choice 4" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(third));
  });
});

describe("the cards that end the list", () => {
  it("says the send button's label and the thank-you message on a line each, and opens one at a time", async () => {
    await open();
    expect(endCard("send").textContent).toBe("Send buttonStandard text");
    // The message as plain words, without its marks.
    expect(endCard("after").textContent).toBe("Thank-you messageThanks");
    expect(screen.queryByRole("textbox", { name: /Button label/ })).toBeNull();

    await userEvent.click(endCard("send"));
    await userEvent.type(screen.getByRole("textbox", { name: /Button label/ }), "Sign up");
    expect(endCard("send").textContent).toBe("Send buttonSign up");
    // An element opens: the card closes. The other card opens: the element closes.
    await userEvent.click(head(/Team/));
    expect(endCard("send").getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(endCard("after"));
    expect(head(/Team/).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("textbox", { name: /Message after sending/ })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Label" })).toBeTruthy();
    // They are not elements: nothing moves or deletes them.
    const end = screen.getByTestId("form-end");
    expect(within(end).queryByRole("button", { name: /Move|Delete|Duplicate/ })).toBeNull();
    expect(cards()).toHaveLength(5);

    await userEvent.type(
      screen.getByRole("textbox", { name: /Or go to another page instead/ }),
      "https://tickets.example.org/thanks",
    );
    expect(endCard("after").textContent).toBe("Goes to tickets.example.org");
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(api.calls.find((c) => c.method === "PATCH")!.body).toEqual({
      submitLabel: { en: "Sign up" },
      redirectUrl: "https://tickets.example.org/thanks",
    });
  });

  it("opens the ending on what a refused save found wrong in it", async () => {
    await open();
    await userEvent.click(endCard("after"));
    await userEvent.type(screen.getByRole("textbox", { name: "Label" }), "Tickets");
    await userEvent.click(endCard("after"));
    await tab("Settings");
    await save();
    // A label without an address: the screen is back in Build, the card open on it.
    await waitFor(() => expect(isOn("Build")).toBe(true));
    const address = await screen.findByRole("textbox", { name: "Address" });
    expect(address.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect(patched()).toBeUndefined();
  });
});

describe("saving", () => {
  it("changes one text and nothing else of a form the builder did not make", async () => {
    // Stored values the builder itself would not write: valid, and to be sent back as they are.
    const stored = [
      { key: "name", type: "text", required: false, label: { en: "Your name" } },
      {
        type: "select",
        key: "team",
        display: "dropdown",
        required: false,
        options: [{ label: { en: "Bar" }, value: "bar" }],
        label: { en: "Team" },
        help: { en: "Pick one" },
      },
    ];
    api.on("GET", `/v1/forms/${ID}`, { ...form, fields: stored });
    await open(ID, "translator");
    await userEvent.click(head(/Team/));
    await userEvent.type(screen.getByRole("textbox", { name: "Help text" }), "Un seul");
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    const sent = api.calls.find((c) => c.method === "PATCH")!.body as { fields: unknown[] };
    expect(Object.keys(sent)).toEqual(["fields"]);
    expect(JSON.stringify(sent.fields[0])).toBe(JSON.stringify(stored[0]));
    const { help, ...rest } = sent.fields[1] as Record<string, unknown>;
    const { help: _was, ...before } = stored[1]!;
    expect(help).toEqual({ en: "Pick one", fr: "Un seul" });
    expect(JSON.stringify(rest)).toBe(JSON.stringify(before));
  });

  it("sends a rich form back as it came, with the one change made", async () => {
    await open();
    await userEvent.click(head(/Newsletter/));
    await userEvent.click(screen.getByRole("checkbox", { name: /^Required/ }));
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(api.calls.find((c) => c.method === "PATCH")!.body).toEqual({
      fields: [...fields.slice(0, 5), { ...fields[5], required: true }],
    });
  });

  it("lets a translator change the texts outside the default language, and nothing else", async () => {
    await open(ID, "translator");
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Move down/ })).toBeNull();
    // A translator starts in the first language besides the default one.
    await userEvent.click(head(/Team/));
    expect(screen.getByText("English: Team")).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Type" }) as HTMLSelectElement).disabled).toBe(
      true,
    );
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), "Équipe");
    await userEvent.type(screen.getByRole("textbox", { name: "Label of choice 1" }), "Buvette");
    await userEvent.click(screen.getByRole("radio", { name: /English/ }));
    expect((screen.getByRole("textbox", { name: "Question" }) as HTMLInputElement).disabled).toBe(
      true,
    );
    await save();
    await waitFor(() => expect(patched()).toBeTruthy());
    expect(patched().fields[1]).toEqual({
      ...fields[1],
      label: { en: "Team", fr: "Équipe" },
      options: [{ value: "bar", label: { en: "Bar", fr: "Buvette" } }, fields[1]!.options![1]],
    });
    expect(patched().fields[0]).toEqual(fields[0]);
  });

  it("shows a viewer the form with nothing to change", async () => {
    await open(ID, "viewer");
    await userEvent.click(head(/Team/));
    expect((screen.getByRole("textbox", { name: "Question" }) as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("one submission per email address", () => {
  it("says what one submission per address needs, and gives it", async () => {
    await open(ID, "editor");
    await tab("Settings");
    expect(screen.queryByTestId("form-email-needed")).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: /One submission per email address/ }));
    const needed = screen.getByTestId("form-email-needed");
    expect(needed.textContent).toMatch(/needs an email field that is required and always shown/);
    await userEvent.click(within(needed).getByRole("button", { name: "Add an email field" }));
    await waitFor(() => expect(screen.queryByTestId("form-email-needed")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = api.calls.find((c) => c.method === "PATCH")!.body as {
      onePerEmail: boolean;
      fields: Record<string, unknown>[];
    };
    expect(sent.onePerEmail).toBe(true);
    // At the end of the first step, which always shows.
    expect(sent.fields.map((f) => f.key)).toEqual([
      "name",
      "team",
      "email",
      "more",
      "which",
      "hours",
      "news",
    ]);
    expect(sent.fields[2]).toEqual({
      key: "email",
      type: "email",
      label: { en: "Email address" },
      required: true,
    });
  });

  it("offers to make an email field required and always shown, and refuses no save for it", async () => {
    const withMail = [
      ...fields,
      {
        key: "mail",
        type: "email",
        label: { en: "Your email" },
        showIf: { field: "news", in: ["yes"] },
      },
    ];
    api.on("GET", `/v1/forms/${ID}`, { ...form, fields: withMail });
    await open(ID, "editor");
    await tab("Settings");
    await userEvent.click(screen.getByRole("switch", { name: /One submission per email address/ }));
    const needed = screen.getByTestId("form-email-needed");
    expect(needed.textContent).toMatch(/“Your email” must be required and always shown/);
    // Saved as it is, the checks stop it here: nothing reaches the server to be refused.
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Some fields need attention before saving.")).toBeTruthy();
    expect(api.calls.some((c) => c.method === "PATCH")).toBe(false);
    await userEvent.click(
      within(needed).getByRole("button", { name: "Make it required and always shown" }),
    );
    expect(screen.queryByTestId("form-email-needed")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = api.calls.find((c) => c.method === "PATCH")!.body as {
      fields: Record<string, unknown>[];
    };
    expect(sent.fields.at(-1)).toEqual({
      key: "mail",
      type: "email",
      label: { en: "Your email" },
      required: true,
    });
  });
});

describe("a new form", () => {
  it("starts from a template and exists once saved", async () => {
    api.handle("POST", "/v1/forms", ({ body }) => ({
      ...form,
      ...(body as object),
      id: "00000000-0000-4000-8000-0000000000f2",
    }));
    await open("new");
    const templates = await screen.findByTestId("form-templates");
    expect(
      within(templates)
        .getAllByRole("button")
        .map((b) => b.textContent?.split(/(?=[A-Z])/)[0]),
    ).toHaveLength(7);
    await userEvent.click(screen.getByTestId("form-template-contest"));
    await screen.findByTestId("form-fields");
    expect(api.calls.some((c) => c.method === "POST")).toBe(false);
    // A new form opens on Build; its name, from the template, is in Settings.
    expect(isOn("Build")).toBe(true);
    expect(cards()).toHaveLength(4);
    await tab("Settings");
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).value).toBe(
      "Contest entry",
    );
    expect(screen.getByText(/A contest usually ends on a date/)).toBeTruthy();
    expect(
      screen
        .getByRole("switch", { name: /One submission per email address/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "POST")).toBe(true));
    const sent = api.calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ name: "Contest entry", key: "contest", onePerEmail: true });
    expect((sent.fields as FormElement[]).map((f) => f.key)).toEqual([
      "name",
      "email",
      "answer",
      "rules",
    ]);
    expect((sent.fields as FormElement[])[0]!.label).toEqual({ en: "Your name" });
  });

  it("goes back to the templates, asking first when the form was changed", async () => {
    await open("new");
    await userEvent.click(await screen.findByTestId("form-template-contact"));
    await screen.findByTestId("form-fields");
    // Untouched: straight back.
    await userEvent.click(screen.getByRole("button", { name: "Choose another template" }));
    await userEvent.click(await screen.findByTestId("form-template-contest"));
    await screen.findByTestId("form-fields");
    await tab("Settings");
    const name = (await screen.findByRole("textbox", { name: /^Name/ })) as HTMLInputElement;
    expect(name.value).toBe("Contest entry");
    await userEvent.type(name, " 2027");
    await userEvent.click(screen.getByRole("button", { name: "Choose another template" }));
    const ask = await screen.findByRole("alertdialog", { name: "Choose another template?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).value).toBe(
      "Contest entry 2027",
    );
    await userEvent.click(screen.getByRole("button", { name: "Choose another template" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Choose another template",
      }),
    );
    expect(await screen.findByTestId("form-templates")).toBeTruthy();
  });

  it("stops saying the key is missing once the name gives it one", async () => {
    await open("new");
    await userEvent.click(await screen.findByTestId("form-template-blank"));
    await screen.findByTestId("form-fields");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Short text/ }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Question" }), "What?");
    // Saved from Build without a name: the screen goes to Settings, on the name.
    expect(isOn("Build")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(isOn("Settings")).toBe(true));
    const about = screen.getByTestId("form-section-about");
    await waitFor(() => expect(within(about).getAllByText("Fill in this field.")).toHaveLength(2));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /^Name/ })),
    );
    await userEvent.type(screen.getByRole("textbox", { name: /^Name/ }), "Lost");
    expect((screen.getByRole("textbox", { name: /^Key/ }) as HTMLInputElement).value).toBe("lost");
    expect(within(about).queryByText("Fill in this field.")).toBeNull();
  });

  it("says a form without a field cannot be saved", async () => {
    await open("new");
    await userEvent.click(await screen.findByTestId("form-template-blank"));
    await screen.findByTestId("form-fields");
    await tab("Settings");
    await userEvent.type(await screen.findByRole("textbox", { name: /^Name/ }), "Empty");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    // What is wrong is in Build: the screen goes back there.
    await waitFor(() => expect(isOn("Build")).toBe(true));
    expect(await screen.findByText("Add at least one field before saving.")).toBeTruthy();
  });
});

describe("the preview", () => {
  /** A wide window, the look of an event without a website, and an engine that draws with `renderForm`. */
  const stage = (renderForm: Engine["renderForm"]) => {
    const wide = vi
      .spyOn(window, "matchMedia")
      .mockImplementation(
        (q) =>
          ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} }) as never,
      );
    api.handle("GET", "/v1/snapshots/current", ({ url }) =>
      url.searchParams.get("surface") === "web"
        ? { status: 404, code: "site_not_published" }
        : { name: "snap-app" },
    );
    api.on("GET", "/v1/snapshots/snap-app", { locale: "en", event: {}, screens: [] });
    const engine: Engine = {
      feeds: {
        onChange: () => () => {},
        catchUp: async () => {},
        catchUpAll: async () => {},
        revision: 0,
      },
      render: async () => {
        throw new Error("unused");
      },
      renderSnapshot: async () => {
        throw new Error("unused");
      },
      renderForm,
      dispose() {},
    };
    renderInApp(
      <FormPreviewEngine.Provider value={async () => engine}>
        <FormScreen formId={ID} />
      </FormPreviewEngine.Provider>,
      { role: "owner", router: true },
    );
    return wide;
  };
  const ready = async () => {
    const frame = (await screen.findByTitle("Preview of the form")) as HTMLIFrameElement;
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "odeon:ready" }, source: frame.contentWindow }),
      );
    });
  };

  it("says that it could not be drawn, and keeps why for the console", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const wide = stage(async () => {
      throw new Error("unreachable: wasm trap at 0x1f");
    });
    await ready();
    const failure = await screen.findByTestId("form-preview-failure");
    expect(failure.textContent).toBe("The preview could not be drawn.");
    expect(screen.queryByText(/wasm trap/)).toBeNull();
    expect(logged.mock.calls.some((c) => String(c[1]).includes("wasm trap"))).toBe(true);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    logged.mockRestore();
    wide.mockRestore();
  });

  it("opens larger from the pane", async () => {
    const wide = stage(async () => ({ html: "<html><head></head><body></body></html>" }));
    await ready();
    expect(screen.getAllByTitle("Preview of the form")).toHaveLength(1);
    await userEvent.click(screen.getByTestId("form-preview-enlarge"));
    const dialog = await screen.findByRole("dialog", { name: "Preview" });
    expect(within(dialog).getByTitle("Preview of the form")).toBeTruthy();
    // The large one has no way to open a larger one.
    expect(within(dialog).queryByTestId("form-preview-enlarge")).toBeNull();
    wide.mockRestore();
  });

  it("is given the draft, the language and the open element, and draws again on a change", async () => {
    const requests: FormRenderRequest[] = [];
    const wide = stage(async (req) => {
      requests.push(req);
      return { html: "<html><head></head><body></body></html>" };
    });
    await ready();
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    // The event has no published site: the look is the app's.
    expect(requests[0]!.snapshot).toMatchObject({ locale: "en" });
    expect(requests[0]).toMatchObject({ locale: "en", surface: "page", state: "filling" });
    expect((requests[0]!.form.fields as FormElement[]).map((f) => f.key)).toEqual(
      fields.map((f) => f.key),
    );
    expect(requests[0]!.open).toBeUndefined();

    await userEvent.click(head(/Team/));
    await waitFor(() => expect(requests.at(-1)!.open).toBe("team"));
    fireEvent.change(screen.getByRole("textbox", { name: "Question" }), {
      target: { value: "Crew" },
    });
    await waitFor(() =>
      expect((requests.at(-1)!.form.fields as FormElement[])[1]!.label).toEqual({ en: "Crew" }),
    );
    await userEvent.click(screen.getByRole("radio", { name: "Errors" }));
    await waitFor(() => expect(requests.at(-1)!.state).toBe("errors"));
    expect(requests.at(-1)!.errors).toEqual([{ key: "name", code: "required" }]);
    await userEvent.click(screen.getByRole("radio", { name: "In a page" }));
    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ surface: "block", scheme: "dark" }),
    );
    expect(screen.getByText(/Nothing is sent from here/)).toBeTruthy();
    wide.mockRestore();
  });

  it("shows the sent state while the ending is open, and goes back when it closes", async () => {
    const requests: FormRenderRequest[] = [];
    const wide = stage(async (req) => {
      requests.push(req);
      return { html: "<html><head></head><body></body></html>" };
    });
    await ready();
    const state = (name: string) =>
      screen.getByRole("radio", { name }).getAttribute("aria-checked") === "true";
    await waitFor(() => expect(requests.at(-1)?.state).toBe("filling"));
    await userEvent.click(endCard("after"));
    expect(state("Sent")).toBe(true);
    await waitFor(() => expect(requests.at(-1)!.state).toBe("sent"));
    await userEvent.click(endCard("after"));
    expect(state("Filling in")).toBe(true);
    await waitFor(() => expect(requests.at(-1)!.state).toBe("filling"));

    // It goes back to the state it left, whichever it was.
    await userEvent.click(screen.getByRole("radio", { name: "Errors" }));
    await userEvent.click(endCard("after"));
    expect(state("Sent")).toBe(true);
    await userEvent.click(endCard("after"));
    expect(state("Errors")).toBe(true);

    // An element opened from the sent or the closed state shows the form being filled in.
    await userEvent.click(endCard("after"));
    await userEvent.click(head(/Team/));
    expect(endCard("after").getAttribute("aria-expanded")).toBe("false");
    expect(state("Filling in")).toBe(true);
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ state: "filling", open: "team" }));
    await userEvent.click(screen.getByRole("radio", { name: "Closed" }));
    await userEvent.click(head(/Hours a day/));
    expect(state("Filling in")).toBe(true);
    wide.mockRestore();
  });

  it("is one press away from the groups of the settings that show in it", async () => {
    const requests: FormRenderRequest[] = [];
    const wide = stage(async (req) => {
      requests.push(req);
      return { html: "<html><head></head><body></body></html>" };
    });
    await ready();
    await tab("Settings");
    // No preview beside the settings.
    expect(screen.getByTitle("Preview of the form").closest("[hidden]")).not.toBeNull();
    await userEvent.click(
      within(screen.getByRole("region", { name: "Closing" })).getByRole("button", {
        name: "See it in the preview",
      }),
    );
    await waitFor(() => expect(isOn("Build")).toBe(true));
    expect(screen.getByRole("radio", { name: "Closed" }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(requests.at(-1)!.state).toBe("closed"));
    await userEvent.click(screen.getByRole("radio", { name: "In a page" }));
    await tab("Settings");
    await userEvent.click(
      within(screen.getByRole("region", { name: /Its own page/ })).getByRole("button", {
        name: "See it in the preview",
      }),
    );
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ state: "filling", surface: "page" }),
    );
    wide.mockRestore();
  });
});
