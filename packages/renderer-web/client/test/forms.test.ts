// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  challengeUrl,
  collect,
  enhance,
  isRestorable,
  restore,
  SEND_TIMEOUT_MS,
} from "../forms.ts";
import { FORM_KEY_PREFIX } from "../hooks.ts";
import { sha256Hex, solveChallenge } from "../pow.ts";
import { $, denyStorage, freshVisitor, load } from "./page.ts";

const CHALLENGE = "f0a00000-0000-4000-8000-000000000001.1800000000000.bm9uY2U.12.c2ln";
const nodeHash = (text: string) => createHash("sha256").update(text).digest("hex");

describe("proof of work", () => {
  it("hashes as SHA-256 does, across block boundaries", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    for (const length of [1, 54, 55, 56, 63, 64, 65, 119, 120, 128, 200]) {
      const text = "é".padEnd(length, "x");
      expect(sha256Hex(text)).toBe(nodeHash(text));
    }
  });

  it("solves a known challenge with the smallest answer", async () => {
    // Found with node:crypto: the first n whose hash starts with 12, and with 16, zero bits.
    expect(await solveChallenge(CHALLENGE, 12)).toBe(`${CHALLENGE}:5704`);
    expect(nodeHash(`${CHALLENGE}:5704`)).toBe(
      "00051f7a3eab5073b5dbe447360230d276be748bf10d3bf10a7b6d3d435204e4",
    );
    expect(await solveChallenge(CHALLENGE, 16)).toBe(`${CHALLENGE}:82107`);
    expect(nodeHash(`${CHALLENGE}:82107`).startsWith("0000")).toBe(true);
  });

  it("solves short and long challenges, checked against node:crypto", async () => {
    for (const challenge of ["c", "x".repeat(63), "y".repeat(64), "z".repeat(150)]) {
      const solution = await solveChallenge(challenge, 10);
      expect(solution?.startsWith(`${challenge}:`)).toBe(true);
      expect(Number.parseInt(nodeHash(solution!).slice(0, 3), 16) >> 2).toBe(0);
    }
  });

  it("yields between slices, gives up past the limit and refuses odd sizes", async () => {
    let pauses = 0;
    const pause = () => {
      pauses++;
      return Promise.resolve();
    };
    const now = vi.spyOn(performance, "now");
    let clock = 0;
    now.mockImplementation(() => (clock += 20));
    expect(await solveChallenge(CHALLENGE, 16, { pause })).toBe(`${CHALLENGE}:82107`);
    expect(pauses).toBe(Math.floor(82107 / 1024));
    now.mockRestore();
    expect(await solveChallenge(CHALLENGE, 16, { maxTries: 1000 })).toBeNull();
    expect(await solveChallenge(CHALLENGE, 0)).toBe(`${CHALLENGE}:0`);
    expect(await solveChallenge(CHALLENGE, 1.5)).toBeNull();
    expect(await solveChallenge(CHALLENGE, -1)).toBeNull();
  });
});

const FORM_ID = "f0a00000-0000-4000-8000-000000000001";
const formPage = (extra = "") =>
  "<body><main>" +
  '<div id="form-contact-error" data-odeon-form-error tabindex="-1" hidden></div>' +
  `<form method="post" action="/_/forms/${FORM_ID}" data-odeon-form="contact" ${extra}>` +
  '<input type="hidden" name="_next" value="/contact"><input type="hidden" name="_pow" value="">' +
  '<input type="text" name="_hp" tabindex="-1" autocomplete="off">' +
  '<input type="text" name="name"><input type="email" name="email"><textarea name="message"></textarea>' +
  '<select name="topic"><option value="">-</option><option value="press">Press</option></select>' +
  '<input type="checkbox" name="updates" value="yes">' +
  '<input type="radio" name="size" value="s"><input type="radio" name="size" value="m">' +
  '<button type="submit" data-odeon-busy-text="Sending…">Send</button></form></main></body>';

const form = () => $<HTMLFormElement>("form[data-odeon-form]");
const field = <E extends HTMLElement = HTMLInputElement>(name: string) =>
  form().elements.namedItem(name) as unknown as E;
const submit = () => form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const settle = () => new Promise((r) => setTimeout(r, 30));

function fill() {
  field("name").value = "Ada";
  field("email").value = "ada@example.org";
  field<HTMLTextAreaElement>("message").value = "Hello\nthere";
  field<HTMLSelectElement>("topic").value = "press";
  field("updates").checked = true;
  (form().querySelector('input[name="size"][value="m"]') as HTMLInputElement).checked = true;
  field("_hp").value = "bot";
}

describe("forms", () => {
  let posted: string[];
  let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;

  beforeEach(() => {
    freshVisitor();
    posted = [];
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (
      this: HTMLFormElement,
    ) {
      posted.push((this.elements.namedItem("_pow") as HTMLInputElement).value);
    });
    fetchMock = vi.fn(async () => Response.json({ challenge: CHALLENGE, bits: 12 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("names the challenge after the form's action, or takes the address the markup gives", () => {
    load(formPage(), "/contact");
    expect(challengeUrl(form())).toBe(`/_/forms/${FORM_ID}/challenge`);
    load(formPage('data-odeon-form-challenge="/_/preview/tok/_/forms/x/challenge"'), "/contact");
    expect(challengeUrl(form())).toBe("/_/preview/tok/_/forms/x/challenge");
  });

  it("keeps the visitor's fields and none of the handler's", () => {
    expect(["name", "_pow", "_hp", "_next", ""].map(isRestorable)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    load(formPage(), "/contact");
    fill();
    const stored = collect(form());
    expect(stored).toEqual({
      name: "Ada",
      email: "ada@example.org",
      message: "Hello\nthere",
      topic: "press",
      updates: true,
      size: "m",
    });
    load(formPage(), "/contact");
    restore(form(), stored);
    expect(collect(form())).toEqual(stored);
    expect(field("_hp").value).toBe("");
  });

  it("solves the challenge on submit, posts once on a double submit, and shows it is busy", async () => {
    load(formPage(), "/contact");
    enhance(document);
    enhance(document);
    fill();
    expect(submit()).toBe(false);
    submit();
    const button = $("button[type=submit]");
    expect(form().getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("Sending…");
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    await settle();
    expect(posted).toEqual([`${CHALLENGE}:5704`]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/_/forms/${FORM_ID}/challenge`);

    // Back through the back/forward cache: the form is usable again.
    const shown = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(shown, "persisted", { value: true });
    window.dispatchEvent(shown);
    expect(form().hasAttribute("aria-busy")).toBe(false);
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.textContent).toBe("Send");
    submit();
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("starts on the first focus, tries again on submit, and posts empty when no challenge comes", async () => {
    fetchMock.mockImplementation(async () => new Response("no", { status: 503 }));
    load(formPage(), "/contact");
    enhance(document);
    field("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    field("email").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await settle();
    submit();
    await vi.waitFor(() => expect(posted).toEqual([""]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses the answer found on focus when the visitor sends", async () => {
    load(formPage(), "/contact");
    enhance(document);
    field("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await settle();
    submit();
    await vi.waitFor(() => expect(posted).toEqual([`${CHALLENGE}:5704`]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives the form back when the post leads nowhere, and puts the answers back on a reload", async () => {
    load(formPage(), "/contact");
    enhance(document);
    fill();
    field("name").dispatchEvent(new Event("input", { bubbles: true }));
    vi.useFakeTimers();
    try {
      submit();
      await vi.waitFor(() => expect(posted).toHaveLength(1));
      const button = $("button[type=submit]");
      expect(form().getAttribute("aria-busy")).toBe("true");
      // No page came: the post was answered with nothing, or not at all.
      await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1000);
      expect(form().getAttribute("aria-busy")).toBe("true");
      await vi.advanceTimersByTimeAsync(1000);
      expect(form().hasAttribute("aria-busy")).toBe(false);
      expect(button.hasAttribute("aria-disabled")).toBe(false);
      expect(button.textContent).toBe("Send");
      submit();
      await vi.waitFor(() => expect(posted).toHaveLength(2));
    } finally {
      vi.useRealTimers();
    }
    // An app's web view retries by loading its first address: no `error` in it.
    const key = `${FORM_KEY_PREFIX}contact`;
    for (const _ of [1, 2]) {
      load(formPage(), "/contact");
      enhance(document);
      expect(field("name").value).toBe("Ada");
      expect(field<HTMLTextAreaElement>("message").value).toBe("Hello\nthere");
      expect(field("updates").checked).toBe(true);
      expect(form().hasAttribute("data-odeon-form-dirty")).toBe(true);
      expect(sessionStorage.getItem(key)).not.toBeNull();
    }
  });

  it("marks a form dirty once the visitor changes a control, and not before", () => {
    load(formPage(), "/contact");
    enhance(document);
    expect(document.querySelector("[data-odeon-form-dirty]")).toBeNull();
    field("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(document.querySelector("[data-odeon-form-dirty]")).toBeNull();
    field("updates").checked = true;
    field("updates").dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.querySelector("[data-odeon-form-dirty]")).toBe(form());
    expect(form().getAttribute("data-odeon-form-dirty")).toBe("");
  });

  it("parks the typed values on submit and puts them back after an error, once", async () => {
    load(formPage(), "/contact");
    enhance(document);
    fill();
    submit();
    const key = `${FORM_KEY_PREFIX}contact`;
    expect(JSON.parse(sessionStorage.getItem(key)!).name).toBe("Ada");
    expect(sessionStorage.getItem(key)).not.toContain("bot");
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    // Nothing typed is in the address.
    expect(location.href).not.toContain("Ada");

    load(formPage(), "/contact?error=contact&fields=email:email");
    enhance(document);
    expect(field("name").value).toBe("Ada");
    expect(field<HTMLTextAreaElement>("message").value).toBe("Hello\nthere");
    expect(field<HTMLSelectElement>("topic").value).toBe("press");
    expect(field("updates").checked).toBe(true);
    // Kept until the form is sent or closed: a reload shows the answers again.
    expect(sessionStorage.getItem(key)).not.toBeNull();
    expect(form().hasAttribute("data-odeon-form-dirty")).toBe(true);
    // Enhancing again does not write over what the visitor corrects.
    field("name").value = "Ada L.";
    enhance(document);
    expect(field("name").value).toBe("Ada L.");
  });

  it("starts clean after a success", () => {
    sessionStorage.setItem(`${FORM_KEY_PREFIX}contact`, JSON.stringify({ name: "Ada" }));
    // The message stands where the form was; another block may still show the form.
    load(
      formPage().replace("<main>", '<main><div data-odeon-form-sent="contact"></div>'),
      "/contact?sent=contact",
    );
    enhance(document);
    expect(field("name").value).toBe("");
    expect(document.querySelector("[data-odeon-form-dirty]")).toBeNull();
    expect(sessionStorage.getItem(`${FORM_KEY_PREFIX}contact`)).toBeNull();
  });

  it("posts all the same when storage throws", async () => {
    const allow = denyStorage();
    try {
      load(formPage(), "/contact?error=contact");
      expect(() => enhance(document)).not.toThrow();
      fill();
      submit();
      await vi.waitFor(() => expect(posted).toEqual([`${CHALLENGE}:5704`]));
    } finally {
      allow();
    }
  });

  it("posts nothing and fetches nothing in a frame", async () => {
    load(formPage(), "/contact");
    enhance(document);
    const parent = Object.getOwnPropertyDescriptor(window, "parent");
    Object.defineProperty(window, "parent", { value: {}, configurable: true });
    try {
      field("name").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      expect(submit()).toBe(false);
      await settle();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(posted).toEqual([]);
    } finally {
      if (parent) Object.defineProperty(window, "parent", parent);
    }
  });
});
