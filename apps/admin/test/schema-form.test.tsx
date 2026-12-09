// The generated form: one widget per field kind, translatable fields per locale, values in the
// shapes the API takes.
import { msg } from "@openodeon/i18n";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { FieldDesc } from "../src/forms/describe.ts";
import {
  LocaleSwitcher,
  SchemaFormFields,
  useSchemaForm,
  type Values,
} from "../src/forms/schema-form.tsx";
import type { FormErrors } from "../src/forms/validate.ts";
import { mockFetch, renderInApp } from "./render.tsx";

const L = (text: string) => ({ text });
const f = (name: string, kind: FieldDesc["kind"], extra: Partial<FieldDesc> = {}): FieldDesc => ({
  name,
  kind,
  label: L(name),
  translatable: false,
  required: false,
  multiple: false,
  ...extra,
});

const FIELDS: FieldDesc[] = [
  f("title", "text", { translatable: true, required: true, maxBytes: 65536 }),
  f("body", "markdown", { translatable: true }),
  f("slug", "slug"),
  f("day", "date"),
  f("startsAt", "datetime"),
  f("dayStartsAt", "time"),
  f("timeZone", "timezone"),
  f("locale", "locale"),
  f("rank", "number", { integer: true, min: 1 }),
  f("pinned", "boolean"),
  f("color", "color"),
  f("kind", "enum", {
    required: true,
    options: [
      { value: "talk", label: msg("enum.SessionKind.talk", "Talk") },
      { value: "match", label: msg("enum.SessionKind.match", "Match") },
    ],
  }),
  f("placeId", "relation", { ref: "place" }),
  f("participantIds", "relation", { ref: "participant", multiple: true }),
  f("tagIds", "tags", { multiple: true }),
  f("imageId", "media", { ref: "media" }),
  f("links", "links", { translatable: true }),
  f("details", "details", { translatable: true }),
  f("aliases", "list", { multiple: true, item: f("alias", "text", { required: true }) }),
  f("locales", "object", { fields: [f("defaultLocale", "locale")] }),
  f("data", "json"),
];

const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const PLACE = "00000000-0000-4000-8000-0000000000b1";
const TAG = "00000000-0000-4000-8000-0000000000c1";
const MEDIA = "00000000-0000-4000-8000-0000000000d1";
const stamp = { updatedAt: "2027-01-01T00:00:00Z", createdAt: "2027-01-01T00:00:00Z" };

function Harness({
  initial = {},
  errors = {},
  onValues,
}: {
  initial?: Values;
  errors?: FormErrors;
  onValues: (v: Values) => void;
}) {
  const form = useSchemaForm(initial, (v) => onValues(v));
  const [locale, setLocale] = useState("en");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <LocaleSwitcher
        locales={["en", "fr"]}
        value={locale}
        onChange={setLocale}
        missing={() => 0}
      />
      <SchemaFormFields
        form={form}
        fields={FIELDS}
        errors={errors}
        locales={["en", "fr"]}
        locale={locale}
        canEdit={() => true}
      />
      <button type="submit">submit</button>
    </form>
  );
}

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "submit" }));
  });
}

describe("generated form", () => {
  it("renders every kind with its label and returns values in the API's shapes", async () => {
    mockFetch({
      "/v1/places": {
        items: [{ id: PLACE, name: { en: "Main stage" }, kind: "stage", ...stamp }],
        nextCursor: null,
      },
      "/v1/participants": {
        items: [
          { id: P1, name: { en: "Alice" }, kind: "person", ...stamp },
          { id: P2, name: { en: "Bob" }, kind: "group", ...stamp },
        ],
        nextCursor: null,
      },
      "/v1/tags": {
        items: [{ id: TAG, kind: "genre", name: { en: "Jazz" }, ...stamp }],
        nextCursor: null,
      },
      "/v1/media": {
        items: [
          {
            id: MEDIA,
            fileId: MEDIA,
            contentType: "image/png",
            size: 10,
            alt: { en: "Poster" },
            ...stamp,
          },
        ],
        nextCursor: null,
      },
    });
    let out: Values = {};
    const user = userEvent.setup();
    renderInApp(<Harness onValues={(v) => (out = v)} />);

    for (const field of FIELDS)
      expect(screen.getAllByText(field.name).length, field.name).toBeGreaterThan(0);

    // Translatable text, per locale.
    await user.type(screen.getByLabelText(/^title/), "Opening");
    await user.click(screen.getByRole("radio", { name: /French/ }));
    await user.type(screen.getByLabelText(/^title/), "Ouverture");
    await user.click(screen.getByRole("radio", { name: /English/ }));
    expect(screen.getByLabelText(/^title/)).toHaveProperty("value", "Opening");
    await user.type(screen.getByRole("textbox", { name: "body" }), "**Hi**");

    await user.type(screen.getByLabelText("slug"), "Main Stage");
    fireEvent.change(screen.getByLabelText("day"), { target: { value: "2027-07-10" } });
    // 21:00 in Paris in July is 19:00 UTC.
    fireEvent.change(screen.getByLabelText("startsAt"), { target: { value: "2027-07-10T21:00" } });
    fireEvent.change(screen.getByLabelText("dayStartsAt"), { target: { value: "06:00" } });
    // A language is picked by name; the value is its tag.
    await user.click(screen.getByLabelText("locale"));
    await user.type(screen.getByRole("combobox", { name: "Search by name or code…" }), "brazil");
    await user.click(await screen.findByRole("option", { name: /Brazilian Portuguese/ }));
    await user.type(screen.getByLabelText("rank"), "2");
    await user.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByLabelText("color"), { target: { value: "#aabbcc" } });
    await user.selectOptions(screen.getByLabelText(/^kind/), "match");

    // Single relation.
    await user.click(screen.getByLabelText("placeId"));
    await user.click(await screen.findByRole("option", { name: /Main stage/ }));
    // Ordered relations: Bob, then Alice, then move Alice up.
    for (const name of ["Bob", "Alice"]) {
      await user.click(screen.getByRole("button", { name: "Add…" }));
      await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
    }
    await user.click(screen.getByRole("button", { name: "Move up: Alice" }));
    // Tags by kind.
    await user.click(await screen.findByRole("checkbox", { name: "Jazz" }));
    // Media picker.
    await user.click(screen.getByLabelText("imageId"));
    await user.click(await screen.findByRole("button", { name: /Poster/ }));
    // Links and details of the current locale.
    await user.click(screen.getByRole("button", { name: "Add a link" }));
    await user.type(screen.getByRole("textbox", { name: "Address" }), "https://example.org");
    await user.click(screen.getByRole("button", { name: "Add a detail" }));
    await user.type(screen.getByRole("textbox", { name: "Label" }), "Origin");
    await user.type(screen.getByRole("textbox", { name: "Value" }), "Lyon");
    // A list of values, a nested object and JSON.
    await user.click(screen.getByRole("button", { name: "Add an item" }));
    await user.type(screen.getByRole("textbox", { name: "Item 1" }), "AB");
    // A language found by its code: the exact code comes first, so Enter picks it.
    await user.click(screen.getByLabelText("defaultLocale"));
    await user.type(screen.getByRole("combobox", { name: "Search by name or code…" }), "fr{Enter}");
    fireEvent.change(screen.getByLabelText("data"), { target: { value: '{"a":1}' } });

    await submit();
    await waitFor(() => expect(out.title).toBeDefined());
    expect(out).toMatchObject({
      title: { en: "Opening", fr: "Ouverture" },
      body: { en: "**Hi**" },
      slug: "main-stage",
      day: "2027-07-10",
      startsAt: "2027-07-10T19:00:00Z",
      dayStartsAt: "06:00",
      locale: "pt-BR",
      rank: 2,
      pinned: true,
      color: "#AABBCC",
      kind: "match",
      placeId: PLACE,
      participantIds: [P1, P2],
      tagIds: [TAG],
      imageId: MEDIA,
      links: { en: [{ kind: "website", url: "https://example.org" }] },
      details: { en: [{ label: "Origin", value: "Lyon" }] },
      aliases: ["AB"],
      locales: { defaultLocale: "fr" },
      data: { a: 1 },
    });
  });

  it("marks which locales are filled and shows errors with their locale", () => {
    mockFetch({});
    renderInApp(
      <Harness
        initial={{ title: { fr: "Bonjour" } }}
        errors={{
          slug: {
            message: msg(
              "admin.form.error.slug",
              "Use lowercase letters, digits and dashes, like summer-2027.",
            ),
          },
          title: {
            message: msg(
              "admin.form.error.text_too_long",
              "Too long: at most 64 KB of text per language.",
            ),
            locale: "fr",
          },
        }}
        onValues={() => {}}
      />,
    );
    expect(screen.getAllByText(/Filled in: French/)[0]).toBeTruthy();
    expect(
      screen.getByText("Use lowercase letters, digits and dashes, like summer-2027."),
    ).toBeTruthy();
    expect(screen.getByText("Too long: at most 64 KB of text per language. (French)")).toBeTruthy();
    expect(screen.getByLabelText("slug").getAttribute("aria-invalid")).toBe("true");
  });

  it("shows the byte counter of a long translatable text before saving", async () => {
    mockFetch({});
    renderInApp(<Harness initial={{ title: { en: "é".repeat(20_000) } }} onValues={() => {}} />);
    const row = screen.getByLabelText(/^title/).closest("div.flex-col") as HTMLElement;
    expect(within(row).getByText(/of 64 kB/)).toBeTruthy();
  });
});
