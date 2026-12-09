/**
 * `tickets@1` in the app (`TicketsBlockView`, `CountdownTicketsBlocks.swift`): ticket types as
 * cards, one button, or a button to the ticket shop. Prices are informative: sales happen at the
 * link, which the app opens in its in-app browser.
 *
 * - `cards`: a card per ticket type with its name, its price, the price note and the details. A
 *   type on sale (or without an availability) with a link shows a "Buy tickets" button, filled on
 *   a highlighted type and tinted otherwise; one that is coming soon or sold out shows that state
 *   as a badge. A highlighted type has a border in the primary colour. Without any ticket type
 *   the block is the button.
 * - `button`: the block's link as one filled button.
 * - `shop`: a button that opens the block's ticket shop, the first https address in `shop`.
 *   Without one the block is its cards or its button.
 *
 * Links. A ticket type's button leads to its own link, else to the block's. The block's button is
 * titled by its link's label, else "Buy tickets". A filled button to a web page shows the arrow
 * out. A `button` block without a link renders nothing.
 *
 * A price of 0 reads "Free"; a whole amount has no decimals (`€15`, `€34.99`); without a currency
 * it is a plain number.
 */
import { msg, ticketsBlock } from "@openodeon/schema";
import type { BlockPropsOf } from "../../blocks/contract.ts";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import {
  ActionLabel,
  Card,
  cx,
  Heading,
  Icon,
  resolveAppLink,
  sp,
  text,
  type AppLink,
} from "../ui.tsx";

const messages = {
  buy: msg("app.tickets.buy", "Buy tickets"),
  free: msg("app.tickets.free", "Free"),
  comingSoon: msg("app.tickets.comingSoon", "Coming soon"),
  soldOut: msg("app.tickets.soldOut", "Sold out"),
  shop: msg("app.tickets.shop", "Open the ticket shop"),
};

type Props = BlockPropsOf<typeof ticketsBlock>;
type Item = Props["items"][number];

/** The block's link, titled "Buy tickets" without a label of its own. */
function blockLink(ctx: AppContext, props: Props): AppLink | null {
  const link = resolveAppLink(ctx, props.link);
  if (!link) return null;
  return props.link?.label ? link : { ...link, label: ctx.t(messages.buy) };
}

/** The address of the block's shop: the first https address in what the organizer pasted. */
function shopUrl(shop: string | undefined): string | null {
  return shop?.match(/https:\/\/[^\s"'<>]+/)?.[0] ?? null;
}

function priceText(ctx: AppContext, value: number, currency: string | undefined): string {
  if (value === 0) return ctx.t(messages.free);
  const whole = Math.round(value) === value;
  try {
    return new Intl.NumberFormat(
      ctx.locale,
      currency
        ? { style: "currency", currency, ...(whole ? { maximumFractionDigits: 0 } : {}) }
        : {},
    ).format(value);
  } catch {
    return currency ? `${value} ${currency}` : String(value);
  }
}

function TicketCard({
  ctx,
  item,
  currency,
  fallback,
}: {
  ctx: AppContext;
  item: Item;
  currency: string | undefined;
  fallback: AppLink | null;
}) {
  const state = item.availability ?? "onSale";
  const link = resolveAppLink(ctx, item.link) ?? fallback;
  const filled = item.highlight === true;
  return (
    <Card class={cx("oa-tickets-card", filled && "oa-tickets-highlight")}>
      <div class="oa-tickets-top">
        <h3 class="oa-tickets-name">{item.name ?? ""}</h3>
        {item.price !== undefined ? (
          <span class="oa-tickets-price">{priceText(ctx, item.price, currency)}</span>
        ) : null}
      </div>
      {item.priceNote ? <p class="oa-tickets-note">{item.priceNote}</p> : null}
      {item.description ? <p class="oa-tickets-details">{item.description}</p> : null}
      {state === "soldOut" ? (
        <span class="oa-badge oa-tickets-sold-out">{ctx.t(messages.soldOut)}</span>
      ) : state === "comingSoon" ? (
        <span class="oa-badge oa-tickets-coming-soon">{ctx.t(messages.comingSoon)}</span>
      ) : link ? (
        <ActionLabel
          class="oa-tickets-buy"
          title={ctx.t(messages.buy)}
          secondary={!filled}
          opensPage={filled && link.kind === "browser"}
          href={link.href}
        />
      ) : null}
    </Card>
  );
}

/**
 * A text style in a box as tall as the app's: SwiftUI gives a line of text the font's own height
 * (1.1934 of its size) and keeps the style's leading between lines only, so the box is trimmed by
 * the difference, half above and half below.
 */
function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}
function tight(style: TextStyle, weight?: TextWeight): string {
  return `${text(style, weight)};margin-block:${trim(style)}px`;
}

const css = `
/* A text reads in its own direction, aligned as the screen is (as a SwiftUI Text). */
.oa-tickets :is(.oa-tickets-text,.oa-tickets-name,.oa-tickets-note,.oa-tickets-details){unicode-bidi:plaintext;text-align:match-parent}
.oa-tickets>.oa-heading{line-height:${TEXT_STYLES.title2[1]}px;margin-block:${trim("title2")}px}
.oa-tickets .oa-badge{line-height:${TEXT_STYLES.caption[1] + 2 * trim("caption")}px}
.oa-tickets{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-tickets-text{${tight("body")};color:var(--muted);padding-inline:var(--inset)}
.oa-tickets-action,.oa-tickets-cards{padding-inline:var(--inset)}
.oa-tickets-shop{display:flex;align-items:center;justify-content:center;gap:8px;min-block-size:50px;border-radius:min(calc(var(--radius-small) + 6px),26px);${text("headline")};color:var(--on-primary);background:var(--primary)}
.oa-tickets-shop>.oa-icon{font-size:20px}
.oa-tickets-cards{display:flex;flex-direction:column;gap:12px}
.oa-tickets-card{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:${sp(14)}}
.oa-tickets-highlight::after{content:"";position:absolute;inset:0;border:2px solid var(--primary-icon);border-radius:var(--radius);pointer-events:none}
.oa-tickets-top{display:flex;align-items:baseline;gap:8px;align-self:stretch}
.oa-tickets-name{flex:1;min-inline-size:0;${tight("headline")};color:var(--text)}
.oa-tickets-price{${tight("title3", "bold")};color:var(--text);white-space:nowrap}
.oa-tickets-note{${tight("caption")};color:var(--muted);margin-block-start:calc(${trim("caption")}px - 4px)}
.oa-tickets-details{${tight("subheadline")};color:var(--muted)}
.oa-tickets-sold-out{color:var(--muted);background:${alpha("var(--muted)", 14)}}
.oa-tickets-coming-soon{color:var(--accent-text);background:${alpha("var(--accent-text)", 14)}}
.oa-tickets-buy{align-self:stretch;margin-block-start:4px}
.oa-tickets .oa-action-out{font-size:24px;margin:-5px}
`;

export default defineAppBlock({
  definition: ticketsBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const items = props.items ?? [];
    const shop = variant === "shop" ? shopUrl(props.shop) : null;
    const button = !shop && (variant === "button" || items.length === 0);
    const link = blockLink(ctx, props);
    if (button && !link) return null;
    return (
      <div class="oa-tickets">
        <Heading text={props.heading} />
        {props.text ? <p class="oa-tickets-text">{props.text}</p> : null}
        {shop ? (
          <div class="oa-tickets-action">
            <a class="oa-tickets-shop" href={shop}>
              <Icon name="ticket" />
              <span>{ctx.t(messages.shop)}</span>
            </a>
          </div>
        ) : button && link ? (
          <div class="oa-tickets-action">
            <ActionLabel title={link.label} opensPage={link.kind === "browser"} href={link.href} />
          </div>
        ) : (
          <div class="oa-tickets-cards">
            {items.map((item) => (
              <TicketCard ctx={ctx} item={item} currency={props.currency} fallback={link} />
            ))}
          </div>
        )}
      </div>
    );
  },
});
