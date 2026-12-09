// @vitest-environment jsdom
// The ticket shop over the home page of the fixture site (`test/golden/home.en`), whose
// `fx-tickets-shop` block frames a Weezevent module.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { enhance as shop, isWeezeventOrigin, resizerHeight, resizerInit } from "../shop.ts";
import { $, golden, load } from "./page.ts";

const WEEZ = "https://widget.weezevent.com";
const frame = () => $<HTMLIFrameElement>('[data-block-id="fx-tickets-shop"] iframe');
const say = (data: unknown, origin = WEEZ, source: unknown = frame().contentWindow) =>
  window.dispatchEvent(new MessageEvent("message", { data, origin, source: source as Window }));

beforeEach(() => {
  load(golden("home.en"));
  shop(document);
});

describe("the protocol helpers", () => {
  it("reads the height of an iframe-resizer size message, within bounds", () => {
    expect(resizerHeight("[iFrameSizer]odeon:812.4:1200:mutationObserver")).toBe(813);
    expect(resizerHeight("[iFrameSizer]odeon:10:1200:init")).toBe(300);
    expect(resizerHeight("[iFrameSizer]odeon:999999:1200:resize")).toBe(20_000);
    expect(resizerHeight("[iFrameSizer]odeon:0:0:scrollTo")).toBeNull();
    expect(resizerHeight({ height: 5 })).toBeNull();
    expect(resizerInit("odeon")).toMatch(/^\[iFrameSizer\]odeon:8:false:/);
  });

  it("knows Weezevent's origins and no look-alike", () => {
    expect(isWeezeventOrigin("https://widget.weezevent.com")).toBe(true);
    expect(isWeezeventOrigin("https://weezevent.com")).toBe(true);
    expect(isWeezeventOrigin("http://widget.weezevent.com")).toBe(false);
    expect(isWeezeventOrigin("https://weezevent.com.evil.example")).toBe(false);
    expect(isWeezeventOrigin("https://evilweezevent.com")).toBe(false);
  });
});

describe("a Weezevent shop", () => {
  it("takes the height the module reports, in both of its dialects", () => {
    say({ type: "resize", payload: { height: 940.2 } });
    expect(frame().style.blockSize).toBe("941px");
    say("weezuniq123-1200");
    expect(frame().style.blockSize).toBe("1200px");
  });

  it("ignores a message from another origin or another window", () => {
    say({ type: "resize", payload: { height: 940 } }, "https://evil.example");
    say({ type: "resize", payload: { height: 940 } }, WEEZ, window);
    expect(frame().style.blockSize).toBe("");
  });

  it("answers what the module asks with the page's origin and path only", () => {
    history.replaceState(null, "", "/tickets?utm_source=x#weez_1");
    const post = vi.spyOn(frame().contentWindow!, "postMessage").mockImplementation(() => {});
    say({ type: "parent-url", id: 7 });
    expect(post).toHaveBeenCalledWith(
      {
        id: 7,
        origin: "parent-url",
        type: "piglet",
        payload: { parentUrl: `${location.origin}/tickets` },
      },
      WEEZ,
    );
    say({ type: "piglet-info", id: 8 });
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ id: 8, type: "piglet" }), WEEZ);
  });

  it("hands the module the state the buyer comes back from payment with", () => {
    history.replaceState(null, "", "/#weez_step=done#weez_id=4");
    load(golden("home.en"), "/#weez_step=done#weez_id=4");
    shop(document);
    expect(frame().src).toMatch(/#weez_step=done#weez_id=4$/);
  });
});
