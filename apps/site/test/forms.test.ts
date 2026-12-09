// `safeNext`, `appendParam` and `withFragment`.
import { validateSubmission } from "@openodeon/core";
import { httpsUrl } from "@openodeon/renderer-web";
import { formFieldError } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  appendParam,
  fieldErrorsOf,
  outcomeLocation,
  safeNext,
  submissionOf,
  withFragment,
} from "../src/forms.ts";

describe("safeNext", () => {
  it("keeps paths of this site, with query and hash", () => {
    expect(safeNext("/")).toBe("/");
    expect(safeNext("/contact")).toBe("/contact");
    expect(safeNext("/fr/contact?x=1#form")).toBe("/fr/contact?x=1#form");
    expect(safeNext("/a?next=http://evil.example")).toBe("/a?next=http://evil.example");
  });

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

  it("falls back to / for non-strings and relative paths", () => {
    for (const bad of [null, undefined, 42, {}, "", "contact", "./contact", new File([], "f")]) {
      expect(safeNext(bad)).toBe("/");
    }
  });

  it("never lands on an internal path of the live site", () => {
    expect(safeNext("/_/preview/token/contact")).toBe("/");
    expect(safeNext("/_/forms/x")).toBe("/");
    expect(safeNext("/_")).toBe("/");
    expect(safeNext("/_a")).toBe("/_a");
  });

  it("stays under the preview base in a preview", () => {
    const base = "/_/preview/tok";
    expect(safeNext("/_/preview/tok/fr/contact?as=during", base)).toBe(
      "/_/preview/tok/fr/contact?as=during",
    );
    expect(safeNext("/_/preview/tok", base)).toBe("/_/preview/tok");
    expect(safeNext("/contact", base)).toBe("/_/preview/tok/");
    expect(safeNext("/_/preview/token2/contact", base)).toBe("/_/preview/tok/");
    expect(safeNext("https://evil.example", base)).toBe("/_/preview/tok/");
  });
});

describe("appendParam", () => {
  it("starts or extends the query and keeps the fragment last", () => {
    expect(appendParam("/info", "sent", "news")).toBe("/info?sent=news");
    expect(appendParam("/info?x=1", "sent", "news")).toBe("/info?x=1&sent=news");
    expect(appendParam("/info?x=1#top", "sent", "news")).toBe("/info?x=1&sent=news#top");
  });

  it("encodes the value", () => {
    expect(appendParam("/", "fields", "email:email,name:required")).toBe(
      "/?fields=email%3Aemail%2Cname%3Arequired",
    );
  });
});

describe("withFragment", () => {
  it("adds or replaces the fragment, keeping path and query", () => {
    expect(withFragment("/info", "form-a")).toBe("/info#form-a");
    expect(withFragment("/info?x=1#top", "form-a")).toBe("/info?x=1#form-a");
  });
});

describe("outcomeLocation", () => {
  it("success: ?sent={key} and the form in view", () => {
    expect(outcomeLocation("/contact", "contact", { state: "sent" })).toBe(
      "/contact?sent=contact#form-contact",
    );
    expect(outcomeLocation("/fr/contact?day=2027-07-10#top", "news", { state: "sent" })).toBe(
      "/fr/contact?day=2027-07-10&sent=news#form-news",
    );
  });

  it("failure: ?error={key} with a reason or the fields, on the error summary", () => {
    expect(outcomeLocation("/contact", "contact", { state: "error", reason: "verify" })).toBe(
      "/contact?error=contact&reason=verify#form-contact-error",
    );
    expect(
      outcomeLocation("/contact", "contact", {
        state: "error",
        fields: "email:email,name:required",
      }),
    ).toBe("/contact?error=contact&fields=email%3Aemail%2Cname%3Arequired#form-contact-error");
  });

  it("replaces the outcome of an earlier post", () => {
    expect(
      outcomeLocation("/contact?error=contact&reason=rate&x=1#form-contact-error", "contact", {
        state: "sent",
      }),
    ).toBe("/contact?x=1&sent=contact#form-contact");
    expect(
      outcomeLocation("/contact?sent=contact", "contact", { state: "error", reason: "server" }),
    ).toBe("/contact?error=contact&reason=server#form-contact-error");
    expect(outcomeLocation("/contact", "contact", { state: "error", reason: "closed" })).toBe(
      "/contact?error=contact&reason=closed#form-contact-error",
    );
  });
});

describe("fieldErrorsOf", () => {
  it("is key:code per field, the first error of a field", () => {
    expect(
      fieldErrorsOf([
        { key: "email", code: "email" },
        { key: "name", code: "required" },
        { key: "email", code: "too_long" },
        { key: "_consent", code: "consent" },
      ]),
    ).toBe("email:email,name:required,_consent:consent");
  });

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

describe("httpsUrl", () => {
  it("is an absolute https address, and nothing else", () => {
    expect(httpsUrl("https://festival.example/thanks?a=1")).toBe(
      "https://festival.example/thanks?a=1",
    );
    for (const bad of [
      "http://festival.example",
      "/thanks",
      "//evil.example",
      "https://",
      "javascript:alert(1)",
      " https://festival.example",
      "",
      3,
      undefined,
    ]) {
      expect(httpsUrl(bad), String(bad)).toBeNull();
    }
  });
});

describe("submissionOf", () => {
  it("collects every value of a multiselect field, and the first of any other", () => {
    const form = new FormData();
    form.append("days", "fri");
    form.append("days", "sun");
    form.append("topic", "press");
    form.append("topic", "tickets");
    form.append("team", "bar");
    form.append("_pow", "a:1");
    form.append("days", new File(["x"], "x.txt"));
    expect(submissionOf(form, ["days", "team", "absent"]).data).toEqual({
      days: ["fri", "sun"],
      topic: "press",
      team: ["bar"],
    });
  });

  it("sends a line break as the control held it: one character, as the browser counted", () => {
    const typed = `${"a\n".repeat(2499)}b`;
    const form = new FormData();
    // What a browser posts for it.
    form.set("message", typed.replace(/\n/g, "\r\n"));
    form.append("days", "a\r\nb");
    const { data } = submissionOf(form, ["days"]);
    expect(data.message).toBe(typed);
    expect(data.message).toHaveLength(4999);
    expect(data.days).toEqual(["a\nb"]);
    // The browser's rule and the server's then agree on its length.
    const field = { key: "message", type: "textarea" } as const;
    expect(formFieldError(field, [typed])).toBeNull();
    expect(validateSubmission([field], data).errors).toEqual([]);
  });

  it("sends the form's own fields as typed, and reads the handler's inputs", () => {
    const form = new FormData();
    form.set("_next", "/contact");
    form.set("_hp", "");
    form.set("_pow", "challenge:42");
    form.set("_consent", "yes");
    form.set("_source", "link");
    form.set("name", "  Ada ");
    form.append("topic", "press");
    form.append("topic", "tickets");
    form.set("file", new File(["x"], "x.txt"));
    expect(submissionOf(form)).toEqual({
      data: { name: "  Ada ", topic: "press" },
      consent: true,
      pow: "challenge:42",
      source: "link",
    });
  });

  it("no consent and no challenge when the form sent none", () => {
    const form = new FormData();
    form.set("name", "Ada");
    form.set("_consent", "on");
    expect(submissionOf(form)).toEqual({ data: { name: "Ada" }, consent: false, source: "web" });
  });

  it("passes on link, app or web as the source, and anything else as web", () => {
    const sourceOf = (value?: string) => {
      const form = new FormData();
      if (value !== undefined) form.set("_source", value);
      return submissionOf(form).source;
    };
    expect(sourceOf("link")).toBe("link");
    expect(sourceOf("app")).toBe("app");
    expect(sourceOf("web")).toBe("web");
    for (const forged of ["App", "Link", "link,web", "", undefined]) {
      expect(sourceOf(forged), String(forged)).toBe("web");
    }
  });
});
