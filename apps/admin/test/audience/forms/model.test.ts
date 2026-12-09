/**
 * The form builder's changes to a list of elements: what a type keeps, keys made from labels,
 * copies, and the "show only when" rules, which never point at nothing, at a later element or at
 * a type without known answers after a delete, a move, a type change or a removed choice.
 */
import { Form, formFieldsSchema } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  changeType,
  conditionSources,
  dependentsOf,
  duplicate,
  issuesOf,
  keyFrom,
  missingTexts,
  newElement,
  normalize,
  onePerEmailNeeds,
  removeAt,
  renameKey,
  repairConditions,
  sampleErrors,
  setOptions,
  stepsOf,
  trackSources,
  undoChange,
  type FormElement,
} from "../../../src/audience/forms/model.ts";
import { translatorFor } from "../../../src/i18n/i18n.tsx";
import { buildTemplate, TEMPLATE_IDS, TEMPLATES } from "../../../src/audience/forms/templates.ts";

const en = await translatorFor("en");

const team: FormElement = {
  key: "team",
  type: "select",
  label: { en: "Team" },
  options: [
    { value: "bar", label: { en: "Bar" } },
    { value: "stage", label: { en: "Stage" } },
  ],
};
const which: FormElement = {
  key: "which",
  type: "text",
  label: { en: "Which stage?" },
  placeholder: { en: "Main" },
  required: true,
  showIf: { field: "team", in: ["stage"] },
};
const news: FormElement = { key: "news", type: "checkbox", label: { en: "Newsletter" } };
const list = [team, which, news];

describe("keys and new elements", () => {
  it("makes a key from a label, free among the others", () => {
    expect(keyFrom("Été préféré !", [])).toBe("ete_prefere");
    expect(keyFrom("Name", ["name", "name_2"])).toBe("name_3");
    expect(keyFrom("123", [])).toBe("field");
  });

  it("starts a choice with one choice and a layout element without `required`", () => {
    expect(newElement("select", list).options).toHaveLength(1);
    expect(newElement("step", list)).toEqual({ key: "step", type: "step", label: {} });
    expect(normalize({ key: "i", type: "info", label: { en: "Hi" }, required: true })).toEqual({
      key: "i",
      type: "info",
      label: { en: "Hi" },
    });
  });
});

describe("changing a type", () => {
  it("keeps what the new type takes and drops the rest", () => {
    const number: FormElement = {
      key: "n",
      type: "number",
      label: { en: "How many" },
      help: { en: "People" },
      placeholder: { en: "2" },
      required: true,
      min: 1,
      max: 9,
    };
    const asDate = changeType([number], 0, "date").fields[0]!;
    expect(asDate).toEqual({
      key: "n",
      type: "date",
      label: { en: "How many" },
      help: { en: "People" },
      required: true,
    });
    const asInfo = changeType([number], 0, "info").fields[0]!;
    expect(asInfo).toEqual({
      key: "n",
      type: "info",
      label: { en: "How many" },
      help: { en: "People" },
    });
    const radio = { ...team, display: "radio" as const };
    expect(changeType([radio], 0, "multiselect").fields[0]).toEqual({
      ...team,
      type: "multiselect",
    });
    expect(changeType([radio], 0, "text").fields[0]).toEqual({
      key: "team",
      type: "text",
      label: { en: "Team" },
    });
    expect(changeType([news], 0, "select").fields[0]!.options).toHaveLength(1);
  });

  it("takes away the rules that read an element whose new type has no known answers", () => {
    const out = changeType(list, 0, "text");
    expect(out.cleared).toEqual(["which"]);
    expect(out.fields[1]!.showIf).toBeUndefined();
    // A checkbox answers yes or no: a rule on a choice's values has nothing left to name.
    expect(changeType(list, 0, "checkbox").cleared).toEqual(["which"]);
    // The same answers under another choice type: the rule stays.
    expect(changeType(list, 0, "multiselect").cleared).toEqual([]);
  });
});

describe("show only when", () => {
  it("offers only earlier choices and checkboxes", () => {
    expect(conditionSources(list, 0)).toEqual([]);
    expect(conditionSources(list, 1).map((f) => f.key)).toEqual(["team"]);
    expect(conditionSources([...list, which], 3).map((f) => f.key)).toEqual(["team", "news"]);
    expect(dependentsOf(list, "team")).toEqual([1]);
  });

  it("drops a rule whose element is deleted or moved after it, and says which", () => {
    const removed = removeAt(list, 0);
    expect(removed.fields.map((f) => f.key)).toEqual(["which", "news"]);
    expect(removed.cleared).toEqual(["which"]);
    expect(removed.fields[0]!.showIf).toBeUndefined();
    const moved = repairConditions([which, team, news]);
    expect(moved.cleared).toEqual(["which"]);
    expect(formFieldsSchema.safeParse(moved.fields).success).toBe(true);
    expect(repairConditions(list)).toEqual({ fields: list, cleared: [] });
  });

  it("follows a renamed key and a renamed choice, and loses a removed choice", () => {
    expect(renameKey(list, 0, "crew")[1]!.showIf).toEqual({ field: "crew", in: ["stage"] });
    const renamed = setOptions(
      list,
      0,
      [team.options![0]!, { value: "scene", label: { en: "Stage" } }],
      1,
    );
    expect(renamed.fields[1]!.showIf).toEqual({ field: "team", in: ["scene"] });
    expect(renamed.cleared).toEqual([]);
    const gone = setOptions(list, 0, [team.options![0]!]);
    expect(gone.cleared).toEqual(["which"]);
    const both: FormElement = { ...which, showIf: { field: "team", in: ["bar", "stage"] } };
    const kept = setOptions([team, both], 0, [team.options![0]!]);
    expect(kept.cleared).toEqual([]);
    expect(kept.fields[1]!.showIf).toEqual({ field: "team", in: ["bar"] });
  });

  it("leaves every rule alone when the choices are put in another order", () => {
    const [bar, stage] = team.options!;
    const third = { value: "gate", label: { en: "Gate" } };
    const three: FormElement = { ...team, options: [bar!, stage!, third] };
    const fields = [three, which, news];
    for (const order of [
      [stage!, bar!, third],
      [bar!, third, stage!],
      [third, stage!, bar!],
    ]) {
      const moved = setOptions(fields, 0, order);
      expect(moved.fields[1]!.showIf).toEqual({ field: "team", in: ["stage"] });
      expect(moved.cleared).toEqual([]);
      expect(formFieldsSchema.safeParse(moved.fields).success).toBe(true);
    }
  });

  it("keeps a rule on its choice while the choice's stored value is typed again", () => {
    // Cleared, then typed a letter at a time: the rule follows the choice at each keystroke.
    let fields: FormElement[] = list;
    for (const value of ["stag", "", "m", "ma", "main"]) {
      const options = fields[0]!.options!.map((o, i) => (i === 1 ? { ...o, value } : o));
      const out = setOptions(fields, 0, options, 1);
      expect(out.cleared).toEqual([]);
      fields = out.fields;
    }
    expect(fields[1]!.showIf).toEqual({ field: "team", in: ["main"] });
    expect(formFieldsSchema.safeParse(fields).success).toBe(true);
  });

  it("keeps the rules of a field whose key is cleared and typed again", () => {
    const ids = ["a", "b", "c"];
    let fields: FormElement[] = list;
    let links = trackSources(fields, ids);
    expect([...links]).toEqual([["b", "a"]]);
    for (const key of ["tea", "", "c", "cr", "crew"]) {
      const readers = ids.flatMap((id, i) => (links.get(id) === "a" ? [i] : []));
      fields = renameKey(fields, 0, key, readers);
      links = trackSources(fields, ids, links);
      expect(fields[1]!.showIf!.field).toBe(key);
    }
    expect(fields[1]!.showIf).toEqual({ field: "crew", in: ["stage"] });
    expect(repairConditions(fields).cleared).toEqual([]);
    expect(formFieldsSchema.safeParse(fields).success).toBe(true);
  });

  it("does not merge the rules of two fields when a key is typed through the other's", () => {
    // "day" is typed into "days" while another field is called "day": each keeps its own readers.
    const day: FormElement = { key: "day", type: "checkbox", label: { en: "One day" } };
    const d: FormElement = { key: "d", type: "checkbox", label: { en: "Several" } };
    const onDay: FormElement = {
      key: "which_day",
      type: "text",
      label: { en: "Which day?" },
      showIf: { field: "day", in: ["yes"] },
    };
    const onD: FormElement = {
      key: "how_many",
      type: "text",
      label: { en: "How many?" },
      showIf: { field: "d", in: ["yes"] },
    };
    const ids = ["day", "d", "onDay", "onD"];
    let fields: FormElement[] = [day, d, onDay, onD];
    let links = trackSources(fields, ids);
    for (const key of ["da", "day", "days"]) {
      const readers = ids.flatMap((id, i) => (links.get(id) === "d" ? [i] : []));
      fields = renameKey(fields, 1, key, readers);
      links = trackSources(fields, ids, links);
    }
    expect(fields[2]!.showIf!.field).toBe("day");
    expect(fields[3]!.showIf!.field).toBe("days");
    expect([...links]).toEqual([
      ["onDay", "day"],
      ["onD", "d"],
    ]);
    expect(formFieldsSchema.safeParse(fields).success).toBe(true);
  });
});

describe("the way back", () => {
  const ids = ["a", "b", "c"];

  it("puts a deleted element and its rule back into the list as it is now", () => {
    const removed = removeAt(list, 0);
    // Since then: another element was renamed, and one was added at the end.
    const later: FormElement[] = [
      { ...removed.fields[0]!, label: { en: "Which one?" } },
      removed.fields[1]!,
      { key: "extra", type: "text", label: { en: "Extra" } },
    ];
    const back = undoChange(later, ["b", "c", "d"], {
      put: { id: "a", element: team, before: "b" },
      props: { b: { showIf: which.showIf } },
    });
    expect(back.ids).toEqual(["a", "b", "c", "d"]);
    expect(back.fields.map((f) => f.key)).toEqual(["team", "which", "news", "extra"]);
    expect(back.fields[1]).toEqual({ ...which, label: { en: "Which one?" } });
  });

  it("takes back a type change, keeping what was typed since", () => {
    const changed = changeType(list, 0, "text");
    expect(changed.dropped).toEqual(["options"]);
    const later = changed.fields.map((f, i) => (i === 0 ? { ...f, label: { en: "Crew" } } : f));
    const back = undoChange(later, ids, {
      props: { a: { type: "select", options: team.options }, b: { showIf: which.showIf } },
    });
    expect(back.fields[0]).toEqual({ ...team, label: { en: "Crew" } });
    expect(back.fields[1]).toEqual(which);
  });

  it("puts rows back in the order they had, and leaves out a rule that no longer holds", () => {
    const back = undoChange([which, team, news], ["b", "a", "c"], { order: ids });
    expect(back.ids).toEqual(ids);
    const gone = undoChange([news], ["c"], { props: { c: { showIf: which.showIf } } });
    expect(gone.fields[0]!.showIf).toBeUndefined();
  });

  it("names what a new type does not take", () => {
    const number: FormElement = {
      key: "n",
      type: "number",
      label: { en: "N" },
      placeholder: { en: "12" },
      min: 1,
      max: 9,
    };
    expect(changeType([number], 0, "date").dropped).toEqual(["placeholder", "bounds"]);
    expect(changeType([number], 0, "text").dropped).toEqual(["bounds"]);
    expect(changeType([team], 0, "multiselect").dropped).toEqual([]);
  });
});

describe("one submission per email address", () => {
  const email: FormElement = { key: "email", type: "email", label: { en: "Email" } };
  const step: FormElement = { key: "s", type: "step", label: { en: "More" } };

  it("says what the form misses for it, as the schema decides", () => {
    expect(onePerEmailNeeds([{ ...email, required: true }])).toEqual({ kind: "ok" });
    expect(onePerEmailNeeds([team, email])).toEqual({ kind: "make", index: 1 });
    expect(
      onePerEmailNeeds([
        team,
        { ...email, required: true, showIf: { field: "team", in: ["bar"] } },
      ]),
    ).toEqual({ kind: "make", index: 1 });
    // No email field, or only one in a step that does not always show: a new one, at the end of
    // the first step that does.
    expect(onePerEmailNeeds([team, news])).toEqual({ kind: "add", at: 2 });
    const hidden = { ...step, showIf: { field: "team", in: ["bar"] } };
    expect(onePerEmailNeeds([team, hidden, { ...email, required: true }])).toEqual({
      kind: "add",
      at: 1,
    });
    expect(onePerEmailNeeds([])).toEqual({ kind: "add", at: 0 });
  });
});

describe("the list", () => {
  it("copies an element after itself under a key of its own", () => {
    const out = duplicate(list, 1);
    expect(out.map((f) => f.key)).toEqual(["team", "which", "which_2", "news"]);
    expect(out[2]).toEqual({ ...which, key: "which_2" });
    expect(formFieldsSchema.safeParse(out).success).toBe(true);
  });

  it("numbers the steps, the elements before the first step being step 1", () => {
    const step: FormElement = { key: "s", type: "step", label: { en: "More" } };
    expect(stepsOf(list)).toEqual({ stepped: false, step: [1, 1, 1] });
    expect(stepsOf([team, step, news]).step).toEqual([1, 2, 2]);
    expect(stepsOf([step, team, { ...step, key: "s2" }, news]).step).toEqual([1, 1, 2, 2]);
  });

  it("says what the server would refuse, with the schema's own rules", () => {
    const wrong: FormElement[] = [
      { key: "Bad Key", type: "text", label: { en: "A" } },
      { key: "a", type: "text", label: { fr: "Seulement" } },
      { key: "a", type: "select", label: { en: "B" }, options: [] },
      {
        key: "c",
        type: "select",
        label: { en: "C" },
        options: [
          { value: "x", label: { en: "X" } },
          { value: "x", label: {} },
        ],
      },
      { key: "n", type: "number", label: { en: "N" }, min: 5, max: 1 },
      { key: "d", type: "text", label: { en: "D" }, showIf: { field: "zzz", in: ["x"] } },
      { key: "e", type: "text", label: { en: "E" }, showIf: { field: "c", in: [] } },
    ];
    expect(issuesOf(wrong, "en")).toEqual({
      0: ["key"],
      1: ["label"],
      2: ["options", "duplicate"],
      3: ["optionLabels", "optionValues"],
      4: ["range"],
      5: ["conditionSource"],
      6: ["condition"],
    });
    expect(issuesOf(list, "en")).toEqual({});
    // An answer the field read no longer has, which the schema refuses for the whole list.
    const stale = [team, { ...which, showIf: { field: "team", in: ["stage", "gate"] } }];
    expect(formFieldsSchema.safeParse(stale).success).toBe(false);
    expect(issuesOf(stale, "en")).toEqual({ 1: ["conditionAnswers"] });
  });

  it("counts the texts a language misses, and draws sample errors on what shows", () => {
    const fr = [{ ...team, label: { en: "Team", fr: "Équipe" } }, which, news];
    expect(missingTexts(fr, "en", "en")).toBe(0);
    // Two choices, a label, a placeholder and a label.
    expect(missingTexts(fr, "fr", "en")).toBe(5);
    const email: FormElement = { key: "email", type: "email", label: { en: "Email" } };
    expect(sampleErrors([{ ...team, required: true }, which, email])).toEqual([
      { key: "team", code: "required" },
      { key: "email", code: "email" },
    ]);
  });
});

describe("the templates", () => {
  it("has the seven, each a form the schema accepts", () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([...TEMPLATE_IDS]);
    for (const template of TEMPLATES) {
      const values = buildTemplate(template, en, "en");
      const doc = {
        id: "00000000-0000-4000-8000-000000000001",
        schemaVersion: 1,
        status: "draft",
        position: 0,
        key: "blank",
        name: "Blank",
        fields: [],
        ...values,
      };
      const parsed = Form.schema.safeParse(doc);
      expect(parsed.success, `${template.id}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      const fields = (values.fields ?? []) as FormElement[];
      expect(issuesOf(fields, "en"), template.id).toEqual({});
      expect(repairConditions(fields).cleared, template.id).toEqual([]);
      for (const f of fields) expect(f.key, template.id).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it("writes the texts in the language asked, with keys that stay", () => {
    const contest = TEMPLATES.find((t) => t.id === "contest")!;
    const values = buildTemplate(contest, en, "fr");
    expect(values.onePerEmail).toBe(true);
    expect(values.key).toBe("contest");
    expect((values.fields as FormElement[])[1]).toMatchObject({
      key: "email",
      type: "email",
      label: { fr: "Email address" },
      required: true,
    });
    expect(TEMPLATES.find((t) => t.id === "newsletter")!.consentText).toBeTruthy();
    expect(buildTemplate(TEMPLATES.at(-1)!, en, "en")).toEqual({});
  });
});
