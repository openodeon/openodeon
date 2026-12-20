// @vitest-environment jsdom
// The ticket shop over the home page of the fixture site (`test/documents.ts`), whose
// `fx-tickets-shop` block frames a Weezevent module.
import { beforeEach, describe, expect, it } from "vitest";
import { enhance as shop, isWeezeventOrigin } from "../shop.ts";
import { $, load, stateDocument } from "./page.ts";

const WEEZ = "https://widget.weezevent.com";
const frame = () => $<HTMLIFrameElement>('[data-block-id="fx-tickets-shop"] iframe');
const say = (data: unknown, origin = WEEZ, source: unknown = frame().contentWindow) =>
  window.dispatchEvent(new MessageEvent("message", { data, origin, source: source as Window }));

beforeEach(() => {
  load(stateDocument("home"));
  shop(document);
});

describe("the protocol helpers", () => {
  it("knows Weezevent's origins and no look-alike", () => {
    expect(isWeezeventOrigin("https://widget.weezevent.com")).toBe(true);
    expect(isWeezeventOrigin("https://weezevent.com")).toBe(true);
    expect(isWeezeventOrigin("http://widget.weezevent.com")).toBe(false);
    expect(isWeezeventOrigin("https://weezevent.com.evil.example")).toBe(false);
    expect(isWeezeventOrigin("https://evilweezevent.com")).toBe(false);
  });
});

describe("a Weezevent shop", () => {
  it("ignores a message from another origin or another window", () => {
    say({ type: "resize", payload: { height: 940 } }, "https://evil.example");
    say({ type: "resize", payload: { height: 940 } }, WEEZ, window);
    expect(frame().style.blockSize).toBe("");
  });
});
