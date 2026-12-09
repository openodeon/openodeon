/**
 * The controls banners brought: the placements editor (one row per slot, a weight, targets on a
 * detail slot only), a translatable media field whose locale without an image shows the default
 * one's, and a link field that falls back the same way, offers only its `linkKinds`, picks a form
 * and has no label when its schema refuses one.
 */
import { Promo, promoBlock } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { PlacementsWidget } from "../../../src/audience/promos/placements.tsx";
import { describeEntity, type FieldDesc } from "../../../src/forms/describe.ts";
import { widgetFor } from "../../../src/forms/widgets/index.ts";
import { FieldRow } from "../../../src/forms/schema-form.tsx";
import { edition, renderInApp } from "../../render.tsx";
import { serve } from "../../site/publish/serve.ts";

const stamp = { updatedAt: "2027-01-01T00:00:00Z", createdAt: "2027-01-01T00:00:00Z" };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function Placements({ initial, onValue }: { initial?: unknown; onValue: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <PlacementsWidget
      field={describeEntity(Promo.schema)[0]!}
      value={value}
      onChange={(v) => (setValue(v), onValue(v))}
      disabled={false}
      locale={null}
    />
  );
}

describe("the placements editor", () => {
  it("places a slot once, with its weight, in the order of the slots", async () => {
    serve();
    let value: unknown;
    const user = userEvent.setup();
    renderInApp(<Placements onValue={(v) => (value = v)} />);
    expect(screen.getByText(/placed nowhere does not show/)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "In the schedule" }));
    await user.click(screen.getByRole("checkbox", { name: "Where a block is placed" }));
    expect(value).toEqual([
      { slot: "block", weight: 1 },
      { slot: "schedule", weight: 1 },
    ]);
    const weight = screen.getByRole("spinbutton", { name: "Weight In the schedule" });
    await user.tripleClick(weight);
    await user.keyboard("4");
    expect(value).toEqual([
      { slot: "block", weight: 1 },
      { slot: "schedule", weight: 4 },
    ]);
    await user.click(screen.getByRole("checkbox", { name: "Where a block is placed" }));
    expect(value).toEqual([{ slot: "schedule", weight: 4 }]);
  });

  it("limits a detail slot to chosen items, and a list slot to none", async () => {
    const api = serve();
    api.on("GET", "/v1/participants", {
      items: [{ id: id(1), kind: "person", name: { en: "Alice" }, ...stamp }],
      nextCursor: null,
    });
    let value: unknown;
    const user = userEvent.setup();
    renderInApp(
      <Placements
        initial={[
          { slot: "lineup", weight: 1 },
          { slot: "participant", weight: 2 },
        ]}
        onValue={(v) => (value = v)}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    const lineup = rows.find((r) => within(r).queryByText("In the lineup"))!;
    expect(within(lineup).queryByText("Only on")).toBeNull();
    const participant = rows.find((r) => within(r).queryByText("On a participant"))!;
    expect(
      within(participant).getByText("Leave empty to show it on every participant."),
    ).toBeTruthy();
    await user.click(within(participant).getByRole("button", { name: /Add/ }));
    await user.click(await screen.findByRole("option", { name: /Alice/ }));
    expect(value).toEqual([
      { slot: "lineup", weight: 1 },
      { slot: "participant", weight: 2, targetIds: [id(1)] },
    ]);
  });
});

const fieldOf = (name: string): FieldDesc =>
  describeEntity(Promo.schema).find((f) => f.name === name)!;

function Row({ name, initial, locale }: { name: string; initial: unknown; locale: string }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <>
      <FieldRow
        field={fieldOf(name)}
        value={value}
        onChange={setValue}
        error={undefined}
        locales={["en", "fr"]}
        locale={locale}
        disabled={false}
      />
      <output data-testid="value">{JSON.stringify(value ?? null)}</output>
    </>
  );
}

const image = {
  id: id(9),
  contentType: "image/png",
  size: 2000,
  width: 1200,
  height: 360,
  alt: { en: "Brasserie du Coin" },
  ...stamp,
};

describe("a translatable media field", () => {
  it("shows the default language's image where a language has none, and takes one of its own", async () => {
    const api = serve();
    api.on("GET", "/v1/media", { items: [image], nextCursor: null });
    renderInApp(<Row name="imageId" initial={{ en: id(9) }} locale="fr" />);
    expect(await screen.findByText("Brasserie du Coin")).toBeTruthy();
    expect(screen.getByTestId("media-fallback").textContent).toBe(
      "No image of its own in this language: the English one shows.",
    );
    expect(screen.getByRole("button", { name: /Image/ }).textContent).toBe(
      "Choose one for this language",
    );
    expect(screen.queryByRole("button", { name: /Use the English one/ })).toBeNull();
  });

  it("goes back to the default language's image", async () => {
    const api = serve();
    api.on("GET", "/v1/media", { items: [image], nextCursor: null });
    const user = userEvent.setup();
    renderInApp(<Row name="imageId" initial={{ en: id(9), fr: id(9) }} locale="fr" />);
    await user.click(await screen.findByRole("button", { name: "Use the English one" }));
    expect(screen.getByTestId("value").textContent).toBe(JSON.stringify({ en: id(9) }));
    expect(screen.getByTestId("media-fallback")).toBeTruthy();
  });
});

describe("a promo's link", () => {
  it("offers its kinds only, picks a form, and has no label", async () => {
    const api = serve();
    api.on("GET", "/v1/forms", {
      items: [
        { id: id(5), key: "contest", name: "Contest", status: "draft", fields: [], ...stamp },
      ],
      nextCursor: null,
    });
    const user = userEvent.setup();
    renderInApp(<Row name="link" initial={undefined} locale="en" />);
    await user.click(screen.getByRole("button", { name: /Choose a link/ }));
    const dialog = await screen.findByRole("dialog", { name: "Choose a link" });
    expect(
      within(dialog)
        .getAllByRole("tab")
        .map((o) => o.textContent),
    ).toEqual(["Form", "Participant", "Activity", "Session", "Place", "Article", "Web address"]);
    await user.click(within(dialog).getByRole("tab", { name: "Form" }));
    const contest = await within(dialog).findByRole("option", { name: /Contest/ });
    expect(contest.textContent).toContain("Not published");
    await user.click(contest);
    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe(
        JSON.stringify({ en: { kind: "form", formId: id(5) } }),
      ),
    );
    expect(screen.getByText(/This form is not published/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Label/ })).toBeNull();
  });

  it("says a language without its own link opens the default one's", () => {
    serve();
    renderInApp(
      <Row
        name="link"
        initial={{ en: { kind: "url", url: "https://brasserie.example" } }}
        locale="fr"
      />,
    );
    expect(screen.getByTestId("link-fallback").textContent).toBe(
      "No link of its own in this language: it opens what the English one opens.",
    );
    expect(screen.getByRole("button", { name: /As in English.*Change/ })).toBeTruthy();
  });
});

describe("the banners of a Banner block", () => {
  it("offers those placed where a block is placed in the edition, and marks one chosen that is not", async () => {
    const api = serve();
    const promo = (n: number, name: string) => ({
      id: id(n),
      eventId: "e",
      name,
      imageId: { en: id(90) },
      schemaVersion: 1,
      ...stamp,
    });
    api.on("GET", "/v1/promos", {
      items: [promo(1, "Brewery"), promo(2, "Cider"), promo(3, "Radio")],
      nextCursor: null,
    });
    const entry = (n: number, slot: string) => ({
      id: id(10 + n),
      editionId: edition.id,
      promoId: id(n),
      placements: [{ slot, weight: 1 }],
      status: "published",
      schemaVersion: 1,
      ...stamp,
    });
    // Brewery runs in blocks, Cider through the lineup only, Radio not in this edition.
    api.on("GET", "/v1/promo-entries", {
      items: [entry(1, "block"), entry(2, "lineup")],
      nextCursor: null,
    });
    const field = describeEntity(promoBlock.props).find((f) => f.name === "promoIds")!;
    const Widget = widgetFor(field);
    function Choice() {
      const [value, setValue] = useState<unknown>([id(2)]);
      return (
        <Widget field={field} value={value} onChange={setValue} disabled={false} locale={null} />
      );
    }
    const user = userEvent.setup();
    renderInApp(<Choice />);
    expect(await screen.findByText(/Not placed where a block is placed in 2027/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add…" }));
    expect(await screen.findByRole("option", { name: /Brewery/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Radio/ })).toBeNull();
    await user.click(screen.getByRole("option", { name: /Brewery/ }));
    expect(screen.getAllByText(/Not placed where a block is placed/)).toHaveLength(1);
  });
});
