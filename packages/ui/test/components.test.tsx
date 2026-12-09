import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import {
  Field,
  FileDrop,
  Input,
  SortableList,
  UiStringsProvider,
  type UiStrings,
} from "../src/index.ts";

afterEach(() => cleanup());

const strings: UiStrings = {
  close: "Close",
  loading: "Loading",
  noResults: "None",
  dragHandle: "Drag",
  moveUp: "Up",
  moveDown: "Down",
  dragInstructions: "Space to lift",
  dragStart: (p, t) => `lifted ${p} of ${t}`,
  dragOver: (p, t) => `over ${p} of ${t}`,
  dragEnd: (p, t) => `dropped ${p} of ${t}`,
  dragCancel: () => "cancelled",
};

describe("Field", () => {
  it("labels its control, describes it with help and error, and marks it invalid", () => {
    render(
      <Field
        label="Name"
        help="Shown on the site"
        error="Fill in this field."
        requiredLabel="required"
      >
        <Input />
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: /Name/ });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toBe("Fill in this field.");
  });
});

function List() {
  const [items, setItems] = useState(["a", "b", "c"]);
  return (
    <UiStringsProvider strings={strings}>
      <SortableList
        items={items}
        getId={(x) => x}
        itemLabel={(x) => x}
        onReorder={setItems}
        renderItem={({ item, handle, moveButtons }) => (
          <div data-testid="row">
            {handle}
            {item}
            {moveButtons}
          </div>
        )}
      />
    </UiStringsProvider>
  );
}

describe("SortableList", () => {
  it("moves items with the buttons, labelled with the app's strings", async () => {
    const user = userEvent.setup();
    render(<List />);
    expect(screen.getByRole("button", { name: "Up: a" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Down: a" }));
    expect(screen.getAllByTestId("row").map((r) => r.textContent)).toEqual(["b", "a", "c"]);
    expect(screen.getByRole("button", { name: "Drag: c" })).toBeTruthy();
  });
});

describe("FileDrop", () => {
  it("takes dropped files and picked files, the first only unless multiple", async () => {
    const got: string[][] = [];
    const { container } = render(
      <FileDrop onFiles={(f) => got.push(f.map((x) => x.name))} pickLabel="Choose">
        Drop here
      </FileDrop>,
    );
    const a = new File(["a"], "a.csv");
    const b = new File(["b"], "b.csv");
    const zone = container.firstElementChild as HTMLElement;
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.drop(zone, { dataTransfer: { files: [a, b] } });
    expect(got).toEqual([["a.csv"]]);
    await userEvent.upload(container.querySelector("input[type=file]") as HTMLInputElement, b);
    expect(got).toEqual([["a.csv"], ["b.csv"]]);
    expect(screen.getByRole("button", { name: "Choose" })).toBeTruthy();
  });
});
