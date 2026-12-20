import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext } from "../harness.ts";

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
});
