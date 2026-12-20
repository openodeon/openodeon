// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enhance } from "../forms.ts";
import { FORM_KEY_PREFIX } from "../hooks.ts";
import { sha256Hex, solveChallenge } from "../pow.ts";
import { $, freshVisitor, load } from "./page.ts";

const CHALLENGE = "f0a00000-0000-4000-8000-000000000001.1800000000000.bm9uY2U.12.c2ln";
const nodeHash = (text: string) => createHash("sha256").update(text).digest("hex");

describe("proof of work", () => {
  it("hashes as SHA-256 does, across block boundaries", () => {
    for (const length of [0, 1, 55, 56, 64, 65, 120, 200]) {
      const text = "é".padEnd(length, "x").slice(0, length);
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
