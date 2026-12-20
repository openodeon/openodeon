// Where a form post may send the visitor back to (`safeNext`), and what of the server's refusal rides along.
import { describe, expect, it } from "vitest";
import { fieldErrorsOf, safeNext } from "../src/forms.ts";

describe("safeNext", () => {
  it("rejects absolute URLs and schemes", () => {
    for (const bad of [
      "https://evil.example/",
      "http://evil.example",
      "javascript:alert(1)",
      "/http://evil.example",
      "mailto:x@y.z",
    ]) {
      expect(safeNext(bad), bad).toBe("/");
    }
  });

  it("rejects protocol-relative and backslash forms", () => {
    for (const bad of ["//evil.example", "/\\evil.example", "\\\\evil.example", "/a\\b"]) {
      expect(safeNext(bad), bad).toBe("/");
    }
  });

  it("rejects header injection characters", () => {
    expect(safeNext("/a\r\nSet-Cookie: x=1")).toBe("/");
    expect(safeNext("/a\nb")).toBe("/");
    expect(safeNext("/a\u0000b")).toBe("/");
  });

  it("never lands on an internal path of the live site", () => {
    expect(safeNext("/_/preview/token/contact")).toBe("/");
    expect(safeNext("/_/forms/x")).toBe("/");
    expect(safeNext("/_")).toBe("/");
    expect(safeNext("/_a")).toBe("/_a");
  });
});

describe("fieldErrorsOf", () => {
  it("drops what is not a key and a code, so nothing typed can ride along", () => {
    expect(
      fieldErrorsOf([
        { key: "name", code: "what I typed" },
        { key: "name", code: "unknown_code" },
        { key: "My Name", code: "required" },
        { key: "a,b:c", code: "required" },
        null,
        "x",
      ]),
    ).toBe("");
    expect(fieldErrorsOf(undefined)).toBe("");
  });
});
