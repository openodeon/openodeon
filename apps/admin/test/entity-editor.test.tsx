// The item editor's feedback: what a failed check shows, and when it goes away; and the last
// resort for an error nothing reported.
import { Edition, Event, Partner } from "@openodeon/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UnhandledErrors } from "../src/app.tsx";
import { EntityEditor, type EntityEditorProps } from "../src/content/editor.tsx";
import { describeEntity } from "../src/forms/describe.ts";
import { renderInApp } from "./render.tsx";

const FIX = "Some fields need attention before saving.";

function editor(props: Partial<EntityEditorProps> & Pick<EntityEditorProps, "entityName">) {
  const entity = { Event, Edition, Partner }[props.entityName as "Event" | "Edition" | "Partner"];
  return renderInApp(
    <EntityEditor
      schemaVersion={entity.schemaVersion}
      schema={entity.schema}
      fields={describeEntity(entity.schema)}
      locales={["en"]}
      defaultLocale="en"
      canWrite
      update={vi.fn()}
      reload={vi.fn()}
      {...props}
    />,
    { router: true },
  );
}

const eventBase = {
  orgId: "org1",
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en"] },
};

const editionBase = {
  eventId: "00000000-0000-4000-8000-000000000001",
  name: { en: "2027" },
  startsOn: "2027-07-09",
  endsOn: "2027-07-11",
  timeZone: "Europe/Paris",
};

describe("EntityEditor", () => {
  it("clears a field's error when the field is edited", async () => {
    editor({ entityName: "Event", base: eventBase, create: vi.fn() });
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    const slug = await screen.findByRole("textbox", { name: /Slug/ });
    await waitFor(() => expect(slug.getAttribute("aria-invalid")).toBe("true"));
    fireEvent.change(slug, { target: { value: "summer" } });
    await waitFor(() => expect(slug.getAttribute("aria-invalid")).toBeNull());
  });

  it("makes a new event's slug from its name until one is typed", async () => {
    editor({ entityName: "Event", base: eventBase, create: vi.fn() });
    const name = await screen.findByRole("textbox", { name: /Name/ });
    const slug = screen.getByRole<HTMLInputElement>("textbox", { name: /Slug/ });
    fireEvent.change(name, { target: { value: "Été à la Plage" } });
    await waitFor(() => expect(slug.value).toBe("ete-a-la-plage"));
    fireEvent.change(slug, { target: { value: "plage" } });
    fireEvent.change(name, { target: { value: "Été à la Plage 2027" } });
    await waitFor(() => expect(name).toHaveProperty("value", "Été à la Plage 2027"));
    expect(slug.value).toBe("plage");
  });

  it("leaves the slug of a stored event as it is when its name changes", async () => {
    editor({
      entityName: "Event",
      resource: {
        ...eventBase,
        id: "00000000-0000-4000-8000-000000000001",
        name: { en: "Summer" },
        slug: "summer",
        schemaVersion: 1,
        createdAt: "2027-01-01T00:00:00Z",
        updatedAt: "2027-01-01T00:00:00Z",
      } as never,
    });
    const name = await screen.findByRole("textbox", { name: /Name/ });
    fireEvent.change(name, { target: { value: "Winter" } });
    await waitFor(() => expect(name).toHaveProperty("value", "Winter"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /Slug/ }).value).toBe("summer");
  });

  it("clears a cross-field error when the other field changes", async () => {
    editor({
      entityName: "Edition",
      base: { ...editionBase, startsOn: "2027-07-12" },
      create: vi.fn(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    const rule = "Give both the first and the last day, the last not before the first.";
    await screen.findByText(rule);
    fireEvent.change(screen.getByLabelText(/First day/), { target: { value: "2027-07-10" } });
    await waitFor(() => expect(screen.queryByText(rule)).toBeNull());
  });

  it("takes the 'fix these fields' toast away when the form is sent again", async () => {
    const create = vi.fn(async (body) => ({
      ...body,
      id: "00000000-0000-4000-8000-000000000009",
      updatedAt: "2027-01-01T00:00:00Z",
      createdAt: "2027-01-01T00:00:00Z",
    }));
    editor({ entityName: "Event", base: eventBase, create: create as never });
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    await screen.findByText(FIX);
    fireEvent.change(screen.getByRole("textbox", { name: /Slug/ }), {
      target: { value: "summer" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Summer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText("Created.");
    expect(create).toHaveBeenCalledOnce();
    expect(screen.queryByText(FIX)).toBeNull();
  });

  const URL_ERROR = "Enter an address starting with http:// or https://.";
  const emptyLink = async (locales: string[]) => {
    editor({ entityName: "Partner", base: { name: { en: "Acme" } }, create: vi.fn(), locales });
    fireEvent.click(await screen.findByRole("button", { name: "Add a link" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
  };

  it("names the language of a problem, in the admin's language", async () => {
    await emptyLink(["en", "fr"]);
    expect((await screen.findByText(`${URL_ERROR} (English)`)).getAttribute("role")).toBe("alert");
  });

  it("does not name the language of an event that has one", async () => {
    await emptyLink(["en"]);
    await screen.findByText(URL_ERROR);
  });

  it("marks only the address of a link without one", async () => {
    await emptyLink(["en"]);
    await screen.findByText(URL_ERROR);
    expect(screen.getByRole("textbox", { name: "Address" }).getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(screen.getByRole("combobox", { name: "Kind" }).getAttribute("aria-invalid")).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Label (optional)" }).getAttribute("aria-invalid"),
    ).toBeNull();
  });

  it("tells a translator which language is read-only by its name", async () => {
    editor({
      entityName: "Edition",
      resource: {
        ...editionBase,
        id: "00000000-0000-4000-8000-000000000002",
        schemaVersion: Edition.schemaVersion,
        updatedAt: "2027-01-01T00:00:00Z",
        createdAt: "2027-01-01T00:00:00Z",
      } as never,
      locales: ["en", "fr"],
      canWrite: false,
      canTranslate: true,
    });
    await screen.findByText("Your role can only translate: fields in English are read-only.");
  });
});

describe("UnhandledErrors", () => {
  const reject = (reason: unknown) =>
    act(() => {
      window.dispatchEvent(Object.assign(new window.Event("unhandledrejection"), { reason }));
    });

  it("says that something went wrong when nothing else did", async () => {
    renderInApp(<UnhandledErrors />);
    reject(new TypeError("crypto.randomUUID is not a function"));
    expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong.");
  });

  it("keeps quiet about a request that was given up on", () => {
    renderInApp(<UnhandledErrors />);
    reject(new DOMException("The user aborted a request.", "AbortError"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
