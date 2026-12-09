// The rules of a form's answers, which the server and the browser both apply.
import { describe, expect, it } from "vitest";
import {
  decodeFieldErrors,
  encodeFieldErrors,
  FORM_ERROR_CODES,
  formFieldError,
  formVisibleKeys,
  type FormRuleField,
} from "../src/form-rules.ts";

const FIELDS: FormRuleField[] = [
  { key: "name", type: "text" },
  { key: "role", type: "select", options: ["bar", "stage"] },
  { key: "hours", type: "number", showIf: { field: "role", in: ["bar"] } },
  { key: "days", type: "multiselect", options: ["fri", "sat"] },
  { key: "late", type: "info", showIf: { field: "days", in: ["sat"] } },
  { key: "more", type: "checkbox" },
  { key: "none", type: "info", showIf: { field: "more", in: ["no"] } },
  { key: "extra", type: "step", showIf: { field: "more", in: ["yes"] } },
  { key: "message", type: "textarea" },
  { key: "deep", type: "text", showIf: { field: "hours", in: ["3"] } },
  { key: "last", type: "step" },
  { key: "end", type: "text", showIf: { field: "message", in: ["x"] } },
];

const visible = (answers: Record<string, string[]>) => [
  ...formVisibleKeys(FIELDS, (key) => answers[key] ?? []),
];

describe("formVisibleKeys", () => {
  it("shows what has no condition, and a checkbox's `no` when it is not ticked", () => {
    expect(visible({})).toEqual(["name", "role", "days", "more", "none", "last"]);
  });

  it("matches a choice, any of several choices, and a ticked checkbox", () => {
    expect(visible({ role: ["bar"] })).toContain("hours");
    expect(visible({ role: ["stage"] })).not.toContain("hours");
    expect(visible({ role: [" bar "] })).toContain("hours");
    expect(visible({ days: ["fri", "sat"] })).toContain("late");
    expect(visible({ days: ["fri"] })).not.toContain("late");
    expect(visible({ more: ["yes"] })).not.toContain("none");
    expect(visible({ more: ["on"] })).toContain("none");
  });

  it("hides a step's elements with it, and shows the next step whatever came before", () => {
    expect(visible({})).not.toContain("message");
    const shown = visible({ more: ["yes"] });
    expect(shown).toEqual(expect.arrayContaining(["extra", "message", "last"]));
  });

  it("never shows an element whose condition reads a hidden field or a type without choices", () => {
    // `hours` is hidden, so what was typed in it shows nothing.
    expect(visible({ more: ["yes"], hours: ["3"] })).not.toContain("deep");
    expect(visible({ more: ["yes"], role: ["bar"], hours: ["3"] })).not.toContain("deep");
    expect(visible({ more: ["yes"], message: ["x"] })).not.toContain("end");
  });
});

describe("formFieldError", () => {
  const error = (field: Omit<FormRuleField, "key">, ...values: string[]) =>
    formFieldError({ key: "f", ...field }, values);

  it("asks for an answer only where one is required", () => {
    for (const type of ["text", "email", "textarea", "phone", "number", "date", "select"]) {
      expect(error({ type, required: true }), type).toBe("required");
      expect(error({ type, required: true }, "   "), type).toBe("required");
      expect(error({ type }), type).toBeNull();
    }
    expect(error({ type: "checkbox", required: true })).toBe("required");
    expect(error({ type: "checkbox", required: true }, "on")).toBe("required");
    expect(error({ type: "checkbox", required: true }, "yes")).toBeNull();
    expect(error({ type: "checkbox" })).toBeNull();
    expect(error({ type: "multiselect", required: true, options: ["a"] })).toBe("required");
    expect(error({ type: "multiselect", options: ["a"] })).toBeNull();
    expect(error({ type: "consent" })).toBe("consent");
    expect(error({ type: "consent" }, "yes")).toBeNull();
    for (const type of ["info", "step"]) expect(error({ type, required: true })).toBeNull();
  });

  it("checks each type's own format", () => {
    expect(error({ type: "text" }, "x".repeat(5001))).toBe("too_long");
    expect(error({ type: "text" }, "x".repeat(5000))).toBeNull();
    expect(error({ type: "email" }, "ada@example")).toBe("email");
    expect(error({ type: "email" }, " ada@example.org ")).toBeNull();
    expect(error({ type: "email" }, `${"a".repeat(250)}@b.co`)).toBe("email");
    expect(error({ type: "phone" }, "1234")).toBe("phone");
    expect(error({ type: "phone" }, "(.) -/")).toBe("phone");
    expect(error({ type: "phone" }, "+34 (600) 00.00-00/1")).toBeNull();
    expect(error({ type: "date" }, "2027-02-29")).toBe("date");
    expect(error({ type: "date" }, "10/07/2027")).toBe("date");
    expect(error({ type: "date" }, "2028-02-29")).toBeNull();
    expect(error({ type: "select", options: ["a", "b"] }, "c")).toBe("option");
    expect(error({ type: "select", options: ["a", "b"] }, "b")).toBeNull();
    expect(error({ type: "multiselect", options: ["a", "b"] }, "a", "c")).toBe("option");
    expect(error({ type: "multiselect", options: ["a", "b"] }, "b", "a")).toBeNull();
  });

  it("reads a number with a dot or a comma, and holds it to its bounds", () => {
    for (const bad of ["abc", "1.2.3", "1e3", "+1", ".5", "1.", "9".repeat(31)]) {
      expect(error({ type: "number" }, bad), bad).toBe("number");
    }
    for (const good of ["0", "-3", "12,5", "012.50"]) {
      expect(error({ type: "number" }, good), good).toBeNull();
    }
    const bounds = { type: "number", min: 1, max: 10 };
    expect(error(bounds, "0,99")).toBe("range");
    expect(error(bounds, "10.01")).toBe("range");
    expect(error(bounds, "1")).toBeNull();
    expect(error(bounds, "10,0")).toBeNull();
    expect(error({ type: "number", min: 0 }, "-1")).toBe("range");
    expect(error({ type: "number", max: 0 }, "1")).toBe("range");
  });
});

describe("a whole form, post by post", () => {
  const FIELDS: FormRuleField[] = [
    { key: "name", type: "text", required: true },
    { key: "email", type: "email", required: true },
    { key: "phone", type: "phone" },
    { key: "about", type: "step" },
    {
      key: "role",
      type: "select",
      required: true,
      options: ["bar", "stage"],
    },
    { key: "hours", type: "number", min: 2, max: 8, showIf: { field: "role", in: ["bar"] } },
    { key: "amount", type: "number" },
    {
      key: "days",
      type: "multiselect",
      required: true,
      options: ["fri", "sat", "sun"],
    },
    { key: "late", type: "info", showIf: { field: "days", in: ["sat", "sun"] } },
    { key: "since", type: "date", showIf: { field: "days", in: ["fri"] } },
    { key: "more", type: "checkbox" },
    { key: "terms", type: "checkbox", required: true },
    { key: "quiet", type: "text", required: true, showIf: { field: "more", in: ["no"] } },
    { key: "extra", type: "step", showIf: { field: "more", in: ["yes"] } },
    { key: "message", type: "textarea", required: true },
    { key: "deep", type: "text", required: true, showIf: { field: "hours", in: ["3"] } },
    { key: "nested", type: "date", required: true, showIf: { field: "since", in: ["x"] } },
    { key: "last", type: "step" },
    { key: "end", type: "text", showIf: { field: "terms", in: ["yes"] } },
  ];

  /** Posts as a browser sends them: repeated entries, and nothing for an unticked box. */
  const POSTS: [string, string][][] = [
    [],
    [
      ["name", "Ada"],
      ["email", "ada@example.org"],
      ["role", "bar"],
      ["hours", "3"],
      ["days", "fri"],
      ["terms", "yes"],
      ["quiet", "x"],
    ],
    [
      ["name", "  "],
      ["email", "ada@example"],
      ["phone", "12"],
      ["role", "cook"],
      ["hours", "3"],
      ["days", "fri"],
      ["days", "mon"],
    ],
    [
      ["name", "x".repeat(5001)],
      ["email", `${"a".repeat(250)}@b.co`],
      ["phone", "+34 (600) 00.00-00/1"],
      ["role", " bar "],
      ["hours", "8,01"],
      ["amount", "1.2.3"],
      ["days", " sat "],
      ["more", "yes"],
      ["terms", "on"],
    ],
    [
      ["role", "bar"],
      ["hours", "012,50"],
      ["amount", "-0"],
      ["days", "sun"],
      ["days", "fri"],
      ["since", "2027-02-29"],
      ["more", "yes"],
      ["message", "Hello"],
      ["deep", ""],
    ],
    [
      ["role", "bar"],
      ["hours", "1"],
      ["amount", "9".repeat(31)],
      ["days", ""],
      ["since", "2028-02-29"],
      ["more", "no"],
      ["terms", "yes"],
      ["end", "x".repeat(6000)],
    ],
    [
      ["role", "stage"],
      ["hours", "3"],
      ["days", "fri"],
      ["since", "x"],
      ["more", "yes"],
      ["message", "   "],
      ["deep", "x"],
      ["nested", "2027-13-01"],
    ],
    [
      ["role", "bar"],
      ["hours", "abc"],
      ["amount", "12,5"],
      ["days", "fri"],
      ["since", "10/07/2027"],
      ["quiet", ""],
    ],
  ];

  /** What each post of `POSTS` shows, and the fields it fails on with their codes. */
  const EXPECTED: { visible: string[]; errors: [string, string][] }[] = [
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "amount",
        "days",
        "more",
        "terms",
        "quiet",
        "last",
      ],
      errors: [
        ["name", "required"],
        ["email", "required"],
        ["role", "required"],
        ["days", "required"],
        ["terms", "required"],
        ["quiet", "required"],
        ["_consent", "consent"],
      ],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "hours",
        "amount",
        "days",
        "since",
        "more",
        "terms",
        "quiet",
        "last",
        "end",
      ],
      errors: [["_consent", "consent"]],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "amount",
        "days",
        "since",
        "more",
        "terms",
        "quiet",
        "last",
      ],
      errors: [
        ["name", "required"],
        ["email", "email"],
        ["phone", "phone"],
        ["role", "option"],
        ["days", "option"],
        ["terms", "required"],
        ["quiet", "required"],
        ["_consent", "consent"],
      ],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "hours",
        "amount",
        "days",
        "late",
        "more",
        "terms",
        "extra",
        "message",
        "last",
      ],
      errors: [
        ["name", "too_long"],
        ["email", "email"],
        ["hours", "range"],
        ["amount", "number"],
        ["terms", "required"],
        ["message", "required"],
        ["_consent", "consent"],
      ],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "hours",
        "amount",
        "days",
        "late",
        "since",
        "more",
        "terms",
        "extra",
        "message",
        "last",
      ],
      errors: [
        ["name", "required"],
        ["email", "required"],
        ["hours", "range"],
        ["since", "date"],
        ["terms", "required"],
        ["_consent", "consent"],
      ],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "hours",
        "amount",
        "days",
        "more",
        "terms",
        "quiet",
        "last",
        "end",
      ],
      errors: [
        ["name", "required"],
        ["email", "required"],
        ["hours", "range"],
        ["amount", "number"],
        ["days", "required"],
        ["quiet", "required"],
        ["end", "too_long"],
        ["_consent", "consent"],
      ],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "amount",
        "days",
        "since",
        "more",
        "terms",
        "extra",
        "message",
        "last",
      ],
      errors: [
        ["name", "required"],
        ["email", "required"],
        ["since", "date"],
        ["terms", "required"],
        ["message", "required"],
        ["_consent", "consent"],
      ],
    },
    {
      visible: [
        "name",
        "email",
        "phone",
        "about",
        "role",
        "hours",
        "amount",
        "days",
        "since",
        "more",
        "terms",
        "quiet",
        "last",
      ],
      errors: [
        ["name", "required"],
        ["email", "required"],
        ["hours", "number"],
        ["since", "date"],
        ["terms", "required"],
        ["quiet", "required"],
        ["_consent", "consent"],
      ],
    },
  ];

  const valuesOf = (entries: [string, string][]) => (key: string) =>
    entries.filter(([k]) => k === key).map(([, value]) => value);

  it("shows the elements each post calls for", () => {
    POSTS.forEach((entries, i) => {
      expect([...formVisibleKeys(FIELDS, valuesOf(entries))], JSON.stringify(entries)).toEqual(
        EXPECTED[i]!.visible,
      );
    });
  });

  it("refuses the answers of the fields that show, and a consent not given", () => {
    const codes = new Set<string>();
    POSTS.forEach((entries, i) => {
      const values = valuesOf(entries);
      const visible = formVisibleKeys(FIELDS, values);
      const errors = [...FIELDS, { key: "_consent", type: "consent" }].flatMap((f) => {
        if (f.type !== "consent" && !visible.has(f.key)) return [];
        const code = formFieldError(f, values(f.key));
        if (code) codes.add(code);
        return code ? [[f.key, code]] : [];
      });
      expect(errors, JSON.stringify(entries)).toEqual(EXPECTED[i]!.errors);
    });
    // The table reaches every code the rules can find.
    expect([...codes].sort()).toEqual(
      FORM_ERROR_CODES.filter((code) => code !== "duplicate").toSorted(),
    );
  });

  it("takes for an email address one rule, in any script", () => {
    const field = { key: "email", type: "email" } as const;
    const taken = [
      "ada@example.org",
      "jörg@müller.de",
      "用户@例子.广告",
      "a@b.c",
      "a..b@x.com",
      "o'neil@example.ie",
      "first.last+tag@sub.example.co.uk",
      `${"a".repeat(249)}@b.de`,
    ];
    const refused = [
      "ada",
      "ada@example",
      "@example.org",
      "ada@@example.org",
      "ada @example.org",
      "ada@.example.org",
      "ada@example..org",
      "ada@example.org.",
      "a,b@example.org",
      "ada@example.org,bob@example.org",
      "<ada@example.org>",
      '"ada"@example.org',
      "ada;x@example.org",
      "mailto:ada@example.org",
      "ada@[127.0.0.1]",
      "ada\\@example.org",
      `${"a".repeat(250)}@b.de`,
    ];
    for (const [value, ok] of [
      ...taken.map((v) => [v, true] as const),
      ...refused.map((v) => [v, false] as const),
    ]) {
      expect(formFieldError(field, [value]), value).toBe(ok ? null : "email");
      // Space around an address is not part of it.
      expect(formFieldError(field, [` ${value} `]), value).toBe(ok ? null : "email");
    }
  });
});

describe("the error codes", () => {
  it("are the ones the contract names, and all travel in a URL", () => {
    expect(FORM_ERROR_CODES).toEqual([
      "required",
      "email",
      "option",
      "too_long",
      "consent",
      "phone",
      "number",
      "range",
      "date",
      "duplicate",
    ]);
    const errors = FORM_ERROR_CODES.map((code, i) => ({ key: `f${i}`, code }));
    const decoded = decodeFieldErrors(
      encodeFieldErrors(errors),
      errors.map((e) => e.key),
    );
    expect([...decoded].map(([key, code]) => ({ key, code }))).toEqual(errors);
  });
});

describe("the fields parameter", () => {
  it("encodes one entry per field, the first error of each", () => {
    expect(
      encodeFieldErrors([
        { key: "email", code: "email" },
        { key: "name", code: "required" },
        { key: "email", code: "too_long" },
        { key: "_consent", code: "consent" },
      ]),
    ).toBe("email:email,name:required,_consent:consent");
    expect(encodeFieldErrors([])).toBe("");
  });

  it("decodes only the form's keys and the validator's codes", () => {
    const keys = ["name", "email"];
    expect([...decodeFieldErrors("email:email,name:required,_consent:consent", keys)]).toEqual([
      ["email", "email"],
      ["name", "required"],
      ["_consent", "consent"],
    ]);
    // Unknown keys, unknown codes, markup and repeats are dropped.
    expect([
      ...decodeFieldErrors("phone:required,name:<b>,name:too_long,name:email,email,:,", keys),
    ]).toEqual([["name", "too_long"]]);
    expect(decodeFieldErrors(null, keys).size).toBe(0);
    expect(decodeFieldErrors("", keys).size).toBe(0);
  });

  it("round-trips", () => {
    const errors = [
      { key: "name", code: "required" },
      { key: "topic", code: "option" },
    ] as const;
    expect([...decodeFieldErrors(encodeFieldErrors(errors), ["name", "topic"])]).toEqual([
      ["name", "required"],
      ["topic", "option"],
    ]);
  });
});
