// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { enhance } from "../forms.ts";
import { load, stateDocument } from "./page.ts";

describe("form success message", () => {
  it("gets the focus where it replaced the form", () => {
    load(stateDocument("home-sent"), "/?sent=contact#form-contact");
    enhance(document);
    const message = document.querySelector("[data-odeon-form-sent]");
    expect(message?.getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(message);
  });
});
