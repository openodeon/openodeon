// @vitest-environment jsdom
// The outcome of a form is focused once per page load, so each case has a file's fresh runtime.
// The page is the fixture site's home page as the renderer writes it after a refused post.
import { describe, expect, it } from "vitest";
import { enhance } from "../forms.ts";
import { load, stateDocument } from "./page.ts";

describe("form error summary", () => {
  it("gets the focus after an error, and not again when the page is enhanced once more", () => {
    load(stateDocument("home-error"), "/?error=contact&fields=email:email,_consent:consent");
    enhance(document);
    const summary = document.getElementById("form-contact-error");
    expect(summary?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(summary);
    (document.querySelector("#form-contact-email") as HTMLElement).focus();
    enhance(document);
    expect(document.activeElement).not.toBe(summary);
  });
});
