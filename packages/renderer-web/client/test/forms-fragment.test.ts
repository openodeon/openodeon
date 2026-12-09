// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { enhance } from "../forms.ts";
import { load, stateDocument } from "./page.ts";

describe("form error summary", () => {
  it("is not focused again when the browser focused it as the fragment's target", () => {
    load(
      stateDocument("home-error"),
      "/?error=contact&fields=email:email,_consent:consent#form-contact-error",
    );
    document.getElementById("form-contact-error")!.focus();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    enhance(document);
    expect(focus).not.toHaveBeenCalled();
  });
});
