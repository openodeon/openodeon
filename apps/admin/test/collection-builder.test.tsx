/** The collection editor's schema builder: roles and the schema's problems in words. */
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { SchemaBuilder } from "../src/collections/builder.tsx";
import { renderInApp } from "./render.tsx";

type Json = Record<string, unknown>;

function Harness({ initial, seen }: { initial: Json; seen: Json[] }) {
  const [value, setValue] = useState<Json>(initial);
  return (
    <SchemaBuilder
      value={value}
      disabled={false}
      otherCollections={[]}
      onChange={(v) => {
        seen.push(v);
        setValue(v);
      }}
    />
  );
}

const schema = (properties: Record<string, Json>) => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties,
  "x-odeon-order": Object.keys(properties),
  additionalProperties: false,
});

const options = (select: HTMLElement) =>
  [...(select as HTMLSelectElement).options].map((o) => o.textContent);

describe("the schema builder", () => {
  it("offers a role where the field's type takes it, each to one field", async () => {
    const seen: Json[] = [];
    renderInApp(
      <Harness
        seen={seen}
        initial={schema({
          name: { type: "string", title: "Name", "x-odeon-role": "title" },
          tagline: { type: "string", title: "Tagline" },
          logo: { type: "string", "x-odeon-ref": "media" },
          website: { type: "string", format: "uri" },
          booth: { type: "integer" },
        })}
      />,
    );
    const row = (name: string) => screen.getByRole("listitem", { name });
    const role = (name: string) =>
      within(row(name)).queryByRole("combobox", { name: "On the item's card" });
    expect(options(role("name")!)).toEqual([
      "One of the item's values",
      "Its name",
      "The line under its name",
      "Its description",
    ]);
    // The name is taken.
    expect(options(role("tagline")!)).toEqual([
      "One of the item's values",
      "The line under its name",
      "Its description",
    ]);
    expect(options(role("logo")!)).toEqual(["One of the item's values", "Its picture"]);
    expect(options(role("website")!)).toEqual(["One of the item's values", "Its link"]);
    expect(role("booth")).toBeNull();
    await userEvent.selectOptions(role("tagline")!, "The line under its name");
    const props = seen.at(-1)!.properties as Record<string, Json>;
    expect(props.tagline!["x-odeon-role"]).toBe("subtitle");
    // The label is the schema's `title`.
    await userEvent.type(within(row("logo")).getByRole("textbox", { name: "Label" }), "Logo");
    expect((seen.at(-1)!.properties as Record<string, Json>).logo!.title).toBe("Logo");
  });

  it("names the field and the problem of a role the schema check refuses", () => {
    renderInApp(
      <Harness
        seen={[]}
        initial={schema({
          name: { type: "string", title: "Name", "x-odeon-role": "title" },
          other: { type: "string", "x-odeon-role": "title" },
          site: { type: "string", title: "Site", "x-odeon-role": "link" },
        })}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(
      "other: another field is already shown this way. Each way is for one field.",
    );
    expect(alert.textContent).toContain(
      "Site: a picture must point to a media item, and a link must be a web address.",
    );
  });
});
