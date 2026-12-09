import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, goldenBlock } from "../harness.ts";

goldenBlock("tickets");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "tickets@1",
  ...(variant ? { variant } : {}),
  props,
});
const SHOP = { kind: "url", url: "https://tickets.example/demo-2027" } as const;
const item = (more: Record<string, unknown>) => ({ id: "t", name: "Pass", ...more });
const render = (props: Record<string, unknown>, locale = "en", variant?: string) =>
  renderBlock(fixtureContext(locale), block(variant, props));

describe("tickets@1", () => {
  it("formats prices for the locale and the currency", () => {
    const price = (props: Record<string, unknown>, locale = "en") =>
      /<b>([^<]*)<\/b>/.exec(render(props, locale))?.[1];
    expect(price({ items: [item({ price: 129.5 })], currency: "EUR" })).toBe("€129.50");
    expect(price({ items: [item({ price: 55 })], currency: "EUR" })).toBe("€55");
    expect(price({ items: [item({ price: 55 })], currency: "EUR" }, "de")).toBe("55\u00a0€");
    expect(price({ items: [item({ price: 129.5 })], currency: "EUR" }, "de")).toBe("129,50\u00a0€");
    expect(price({ items: [item({ price: 1200 })], currency: "JPY" })).toBe("¥1,200");
    expect(price({ items: [item({ price: 0 })], currency: "EUR" })).toBe("Free");
    // Without a currency: a plain number.
    expect(price({ items: [item({ price: 1234.5 })] })).toBe("1,234.5");
    // Without a price: no price line.
    expect(render({ items: [item({})], currency: "EUR" })).not.toContain("tickets-price");
    expect(render({ items: [item({ price: 10, priceNote: "from" })], currency: "EUR" })).toContain(
      '<p class="tickets-price"><b>€10</b><small> from</small></p>',
    );
  });

  it("shows a buy button for a type on sale, and the state for the others", () => {
    const on = render({ items: [item({ availability: "onSale", link: SHOP })] });
    expect(on).toContain('<li class="tickets-type" data-availability="onSale">');
    expect(on).toContain(
      '<p class="tickets-action"><a class="cta" href="https://tickets.example/demo-2027" rel="noopener">Buy tickets</a></p>',
    );
    // No availability counts as on sale.
    expect(render({ items: [item({ link: SHOP })] })).toContain('class="cta"');
    const soon = render({ items: [item({ availability: "comingSoon", link: SHOP })] });
    expect(soon).not.toContain("<a ");
    expect(soon).toContain('<span class="tickets-state tickets-comingSoon">Coming soon</span>');
    const out = render({ items: [item({ availability: "soldOut", link: SHOP })] });
    expect(out).not.toContain("<a ");
    expect(out).toContain('<span class="tickets-state tickets-soldOut">Sold out</span>');
    // On sale without anywhere to buy: the state, no button.
    expect(render({ items: [item({ availability: "onSale" })] })).toContain(
      '<span class="tickets-state tickets-onSale">On sale</span>',
    );
    expect(render({ items: [item({})] })).not.toContain("tickets-action");
  });

  it("uses a type's own link and label, else the block's link", () => {
    const own = { ...SHOP, url: "https://tickets.example/pass", label: "Get the pass" };
    const html = render({
      items: [item({ link: own }), item({ id: "u", name: "Day" })],
      link: SHOP,
    });
    expect(html).toContain('href="https://tickets.example/pass" rel="noopener">Get the pass</a>');
    expect(html).toContain(
      'href="https://tickets.example/demo-2027" rel="noopener">Buy tickets</a>',
    );
    // A link that does not resolve is skipped.
    const dead = { kind: "page", pageId: "9a9e0000-0000-4000-8000-00000000dead" };
    expect(render({ items: [item({ link: dead })], link: SHOP })).toContain(
      'href="https://tickets.example/demo-2027"',
    );
    // An internal link is not marked as leaving the site.
    const page = { kind: "page", pageId: fixtureContext().pages[1]!.id };
    expect(render({ items: [item({ link: page })] })).toContain('<a class="cta" href="/legal">');
  });

  it("marks the highlighted type and skips a type without a name", () => {
    const html = render({ items: [item({ highlight: true }), item({ id: "u", name: " " })] });
    expect(html).toContain('<li class="tickets-type tickets-highlight"');
    expect(html.match(/<li /g)).toHaveLength(1);
  });

  it("the button variant is the block's link, labelled by it or by default", () => {
    const html = render(
      { items: [item({})], link: SHOP, heading: "Tickets", text: "Soon." },
      "en",
      "button",
    );
    expect(html).toMatch(/^<section data-block-id="b" class="band tickets tickets-button">/);
    expect(html).toContain(
      '<h2 class="block-heading">Tickets</h2><p class="tickets-text">Soon.</p>',
    );
    expect(html).toContain(
      '<p class="tickets-cta"><a class="cta" href="https://tickets.example/demo-2027" rel="noopener">Buy tickets</a></p>',
    );
    expect(html).not.toContain("<li");
    expect(render({ items: [], link: { ...SHOP, label: "Book now" } }, "en", "button")).toContain(
      ">Book now</a>",
    );
  });

  it("cards without a ticket type are the button, and nothing to show renders nothing", () => {
    expect(render({ items: [], link: SHOP })).toContain("tickets-button");
    expect(render({ items: [], heading: "Tickets", text: "Soon." })).toBe("");
    // A button block without a link has nowhere to lead.
    expect(render({ items: [item({})], heading: "Tickets" }, "en", "button")).toBe("");
    // A ticket type without a link of its own or of the block's has no button.
    expect(render({ items: [item({})] })).not.toContain("<a ");
    expect(render({ heading: "Tickets" })).toBe("");
  });

  describe("the shop variant", () => {
    const WEEZ = "https://widget.weezevent.com/ticket/E123456";
    const shop = (props: Record<string, unknown>, locale = "en") =>
      renderBlock(fixtureContext(locale), {
        id: "t",
        type: "tickets@1",
        variant: "shop",
        props: { items: [], ...props },
      });

    it("frames the provider's checkout in the page's language, with a way out of the frame", () => {
      const html = shop({ shop: WEEZ }, "de");
      expect(html).toContain('<div class="tickets-shop" data-odeon-shop="weezevent">');
      expect(html).toContain(
        `<iframe class="tickets-shop-frame" src="${WEEZ}?width_auto=1&amp;v=2&amp;neo=1&amp;jsintegration=1" title="Ticketshop (Weezevent)" loading="lazy" allow="payment" referrerpolicy="strict-origin-when-cross-origin"></iframe>`,
      );
      expect(html).toContain(`<a href="${WEEZ}?width_auto=1" target="_blank" rel="noopener">`);
      // Never a script, and never what an organizer typed besides the address.
      expect(html).not.toContain("<script");
    });

    it("draws a placeholder in the editor's preview", () => {
      const html = renderBlock(
        { ...fixtureContext(), frames: "placeholder" },
        { id: "t", type: "tickets@1", variant: "shop", props: { items: [], shop: WEEZ } },
      );
      expect(html).not.toContain("<iframe");
      expect(html).toContain("data-odeon-frame-placeholder");
    });

    it("shows the cards or the button when there is no shop, or one it does not know", () => {
      const link = { kind: "url", url: "https://tickets.example/x" };
      expect(shop({ link })).toContain('class="band tickets tickets-button"');
      expect(shop({ link, shop: "https://evil.example/shop" })).not.toContain("<iframe");
      expect(shop({ items: [{ id: "a", name: "Pass" }] })).toContain("tickets-cards");
      expect(shop({})).toBe("");
    });
  });
});
