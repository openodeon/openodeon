import { describe, expect, it } from "vitest";
import { parseTicketShop } from "../src/index.ts";

const WEEZ = "https://widget.weezevent.com/ticket/E123456";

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
