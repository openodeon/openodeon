import { describe, expect, it } from "vitest";
import {
  blockRegistry,
  isTicketShop,
  parseTicketShop,
  ticketShopProvider,
  ticketShopSrc,
} from "../src/index.ts";

const WEEZ = "https://widget.weezevent.com/ticket/E123456";
const NTK =
  "https://checkout.notikumi.com/sell-session/checkout?content=demo%2F2027&channel=notikumi&layout=checkout";

describe("parseTicketShop", () => {
  it("keeps a Weezevent module's address, from the address or from the snippet", () => {
    expect(parseTicketShop(` ${WEEZ} `)).toBe(WEEZ);
    expect(
      parseTicketShop(
        `<a title="Tickets" href="https://weezevent.com/?c=sys_widget" class="weezevent-widget-integration" data-src="${WEEZ}?locale=fr-FR&amp;width_auto=1" data-width="650">Tickets</a><script type="text/javascript" src="https://widget.weezevent.com/weez.js"></script>`,
      ),
    ).toBe(`${WEEZ}?locale=fr-FR&width_auto=1`);
    expect(
      parseTicketShop(`<iframe src="https://widget.weezevent.com/ticket/E9?code=abc"></iframe>`),
    ).toBe("https://widget.weezevent.com/ticket/E9?code=abc");
    expect(
      parseTicketShop("https://www.weezevent.com/widget_billeterie.php?id_evenement=42&resize=1"),
    ).toBe("https://www.weezevent.com/widget_billeterie.php?id_evenement=42&resize=1");
    expect(
      parseTicketShop("https://widget.weezevent.com/ticket/0f8fad5b-d9cb-469f-a165-70867728950e"),
    ).toBe("https://widget.weezevent.com/ticket/0f8fad5b-d9cb-469f-a165-70867728950e");
  });

  it("keeps a Notikumi sell session, from the snippet or from the checkout's address", () => {
    const snippet = `<script>var _ntk = _ntk || []; _ntk.push({ type: 1, content: "demo/2027", layout: 'checkout' });</script><script src="https://cdn.notikumi.com/js/ntk.js"></script>`;
    expect(parseTicketShop(snippet)).toBe(NTK);
    expect(
      parseTicketShop(
        "https://checkout.notikumi.com/es/sell-session/checkout-express?content=demo&channel=web&layout=checkout-express&headless=true",
      ),
    ).toBe(
      "https://checkout.notikumi.com/sell-session/checkout?content=demo&channel=web&layout=checkout-express&headless=true",
    );
  });

  it("refuses what is not a shop it knows", () => {
    for (const input of [
      "",
      "https://example.com/shop",
      "http://widget.weezevent.com/ticket/E1",
      "https://widget.weezevent.com/ticket/E1?evil=1",
      "https://widget.weezevent.com/ticket/E1?widget_key=E2",
      "https://widget.weezevent.com.evil.example/ticket/E1",
      "https://user@widget.weezevent.com/ticket/E1",
      "https://widget.weezevent.com/ticket/E1#x",
      '<iframe src="https://widget.weezevent.com/ticket/E1"></iframe><iframe src="https://evil.example"></iframe>',
      "_ntk.push({ type: 2, content: 'demo' })",
      "_ntk.push({ type: 1, content: '../x' })",
      "_ntk.push({ type: 1, content: 'demo', customCss: 'https://evil.example/x.css' })",
      "https://checkout.notikumi.com/account",
      `<script src="https://evil.example/x.js"></script>`,
      "x".repeat(9000),
    ]) {
      expect(parseTicketShop(input), input).toBeNull();
    }
  });
});

describe("a stored shop", () => {
  it("is an address the parser gives, unchanged", () => {
    expect(ticketShopProvider(WEEZ)).toBe("weezevent");
    expect(ticketShopProvider(NTK)).toBe("notikumi");
    expect(isTicketShop("https://example.com/")).toBe(false);
    // A Notikumi address in another spelling is not stored as it is.
    expect(isTicketShop("https://checkout.notikumi.com/es/sell-session?content=demo")).toBe(false);
  });

  it("is checked by the tickets block", () => {
    const props = blockRegistry.get("tickets@1")!.props;
    expect(props.safeParse({ items: [], shop: WEEZ }).success).toBe(true);
    expect(props.safeParse({ items: [], shop: "https://example.com/shop" }).success).toBe(false);
    expect(props.safeParse({ items: [], shop: "<script>alert(1)</script>" }).success).toBe(false);
  });
});

describe("ticketShopSrc", () => {
  it("frames Weezevent's current module with the checkout that talks to the page", () => {
    expect(ticketShopSrc(WEEZ, "fr-CA")).toBe(
      `${WEEZ}?locale=fr-fr&width_auto=1&v=2&neo=1&jsintegration=1`,
    );
    expect(ticketShopSrc(WEEZ, "de", { framed: false })).toBe(`${WEEZ}?width_auto=1`);
    expect(
      ticketShopSrc("https://www.weezevent.com/widget_billeterie.php?id_evenement=42", "es"),
    ).toBe(
      "https://www.weezevent.com/widget_billeterie.php?id_evenement=42&locale=es_ES&width_auto=1",
    );
  });

  it("opens Notikumi's checkout in the page's language, in English for one it lacks", () => {
    expect(ticketShopSrc(NTK, "ca")).toBe(NTK.replace("/sell-session/", "/ca/sell-session/"));
    expect(ticketShopSrc(NTK, "nl")).toBe(NTK.replace("/sell-session/", "/en/sell-session/"));
    const express =
      "https://checkout.notikumi.com/sell-session/checkout?content=demo&channel=web&layout=checkout-express&headless=true";
    expect(ticketShopSrc(express, "es")).toBe(
      "https://checkout.notikumi.com/es/sell-session/checkout-express?content=demo&channel=web&layout=checkout-express&headless=true",
    );
    expect(ticketShopSrc(express, "es", { framed: false })).not.toContain("headless");
  });

  it("gives nothing for an address that is no shop", () => {
    expect(ticketShopSrc("https://example.com/", "en")).toBeNull();
  });
});
