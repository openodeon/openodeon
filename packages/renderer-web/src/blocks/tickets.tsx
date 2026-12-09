/**
 * `tickets@1`: ticket types as cards, or one button. Prices are informative: sales happen at the
 * link.
 *
 * - `cards`: a card per ticket type with its name, price, price note and details. A type on sale
 *   (or without an availability) with a link shows a button to it. One that is coming soon or
 *   sold out shows that state and no button. Without any ticket type the block is the button.
 * - `button`: the block's link as one button.
 * - `sale`: the edition's passes and day tickets that sell natively (the `ticket-types` feed's
 *   `edition` and `days` admissions that need no code), each with its price in the checkout's
 *   currency and a quantity (a number input, between − and + buttons that show with JavaScript,
 *   `client/stepper.ts`), in a plain `<form method="get">` to the checkout: the chosen
 *   quantities go in its address, one parameter per type named by its id, so the page stays the
 *   same for every visitor and nothing is held before the checkout. A type whose sale has not
 *   started says from when, and takes no quantity; one whose sale ended is left out, and so is the
 *   block when nothing is left, or when the edition does not sell natively.
 * - `shop`: the checkout of the block's ticket shop in a frame, with a link that opens
 *   the same shop in a tab of its own. The address is one `ticketShopSrc` builds from a stored
 *   shop, in the page's language; no script of the provider is loaded. The client runtime sizes
 *   the frame to the checkout and answers what it asks of the page. Without a shop the block is
 *   its cards or its button.
 *
 * A price is formatted for the page's locale with `Intl`, in the block's currency. A price of 0
 * reads "Free". Without a currency it is a plain number.
 *
 * Links. A ticket type's button leads to its own link, else to the block's. A ticket type with
 * neither has no button, and a `button` block without a link renders nothing.
 *
 * A block with nothing to show (no ticket type and no link) renders nothing.
 */
import {
  msg,
  TICKET_SHOP_NAMES,
  ticketsBlock,
  ticketShopProvider,
  ticketShopSrc,
  type LinkTargetItem,
} from "@openodeon/schema";
import { checkoutHref, moneyText } from "../ticketing.ts";
import { ticketMessages } from "../tickets-messages.ts";
import type { RenderContext, ResolvedLink } from "../types.ts";
import { defineBlockRenderer, type BlockPropsOf } from "./contract.ts";
import { BlockHeading, cx, FramePlaceholder, resolveLink } from "./helpers.tsx";
import { ticketsCss } from "./tickets.css.ts";
import { ticketDay } from "../ticket-dates.ts";

const messages = {
  buy: msg("site.block.tickets.buy", "Buy tickets"),
  free: msg("site.block.tickets.free", "Free"),
  onSale: msg("site.block.tickets.onSale", "On sale"),
  comingSoon: msg("site.block.tickets.comingSoon", "Coming soon"),
  soldOut: msg("site.block.tickets.soldOut", "Sold out"),
  shopTitle: msg("site.block.tickets.shopTitle", "Ticket shop ({provider})"),
  shopOpen: msg("site.block.tickets.shopOpen", "Open the ticket shop in a new tab"),
  quantity: msg("site.block.tickets.quantity", "Quantity"),
  saleFrom: msg("site.block.tickets.saleFrom", "On sale from {date}"),
  continue: msg("site.block.tickets.continue", "Continue to checkout"),
  days: msg("site.block.tickets.days", "Valid on {days}"),
  less: msg("site.block.tickets.less", "One fewer: {name}"),
  more: msg("site.block.tickets.more", "One more: {name}"),
  total: msg("site.block.tickets.total", "Total {amount}"),
  clear: msg("site.block.tickets.clear", "Clear"),
  clearLabel: msg("site.block.tickets.clearLabel", "Clear the quantities"),
  cleared: msg("site.block.tickets.cleared", "Quantities cleared."),
};

/** The most a quantity offers when the type sets no maximum per order. */
const SALE_QUANTITY_MAX = 10;

/** The passes and day tickets of the edition shown, as the `sale` style lists them. */
function Sale({ ctx }: { ctx: RenderContext }) {
  const catalog = ctx.tickets;
  if (!catalog?.currency || catalog.editionId !== ctx.event.editionId) return null;
  const currency = catalog.currency;
  const now = ctx.now.getTime();
  const types = (ctx.data.list?.("ticket-types") ?? [])
    .filter((t) => t.scope !== "session" && t.kind !== "addon" && !t.requiresCode)
    .filter((t) => !t.saleUntil || Date.parse(t.saleUntil) > now)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  if (!types.length) return null;
  for (const t of types) {
    for (const at of [t.saleFrom, t.saleUntil]) {
      const instant = at ? Date.parse(at) : Number.NaN;
      if (instant > now) ctx.changesAt?.(instant);
    }
  }
  const lists = (days: readonly string[]) => {
    try {
      return new Intl.ListFormat(ctx.locale, { type: "conjunction" }).format(
        days.map((d) => ticketDay(ctx.locale, ctx.timeZone, d, +ctx.now)),
      );
    } catch {
      return days.join(", ");
    }
  };
  return (
    // The runtime keeps the quantities and the stored basket the same both ways (`data-odeon-sale`,
    // the event's id), and shows the total and Clear while something is chosen.
    <form
      method="get"
      action={checkoutHref(ctx)}
      class="tickets-sale"
      data-odeon-sale={catalog.eventId}
      data-odeon-currency={currency}
    >
      <ul class="tickets-sale-list">
        {types.map((t) => {
          const id = `tickets-sale-${t.id}`;
          const soon = t.saleFrom && Date.parse(t.saleFrom) > now ? t.saleFrom : null;
          const max = t.maxPerOrder ?? SALE_QUANTITY_MAX;
          return (
            <li class="tickets-sale-type" data-ticket-type={t.id}>
              <div class="tickets-sale-about">
                <h3 class="tickets-name" id={`${id}-name`}>
                  {t.name}
                </h3>
                {t.days?.length ? (
                  <p class="tickets-sale-days">{ctx.t(messages.days, { days: lists(t.days) })}</p>
                ) : null}
                {t.description ? <p class="tickets-details">{t.description}</p> : null}
              </div>
              <p class="tickets-price">
                <b>
                  {t.price === 0 ? ctx.t(messages.free) : moneyText(ctx.locale, t.price, currency)}
                </b>
              </p>
              {soon ? (
                <p class="tickets-action">
                  <span class="tickets-state tickets-comingSoon">
                    {ctx.t(messages.saleFrom, { date: ctx.format.date(soon) })}
                  </span>
                </p>
              ) : (
                <p class="tickets-sale-quantity">
                  <label for={id}>
                    <span class="visually-hidden">{t.name}: </span>
                    {ctx.t(messages.quantity)}
                  </label>
                  {/* The − and + show with JavaScript (`client/stepper.ts`); without it the
                      number input is the control, and it stays the form's in both. */}
                  <span class="tickets-stepper">
                    <button
                      type="button"
                      class="tickets-step"
                      data-odeon-step="-1"
                      aria-controls={id}
                      aria-label={ctx.t(messages.less, { name: t.name })}
                      disabled
                    >
                      <span aria-hidden="true">−</span>
                    </button>
                    <input
                      type="number"
                      id={id}
                      name={t.id}
                      value="0"
                      min="0"
                      max={String(max)}
                      step="1"
                      inputmode="numeric"
                      data-odeon-stepper
                      data-odeon-price={String(t.price)}
                      data-odeon-min={t.minPerOrder ? String(t.minPerOrder) : undefined}
                    />
                    <button
                      type="button"
                      class="tickets-step"
                      data-odeon-step="1"
                      aria-controls={id}
                      aria-label={ctx.t(messages.more, { name: t.name })}
                    >
                      <span aria-hidden="true">+</span>
                    </button>
                  </span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p class="visually-hidden" role="status" data-odeon-stepper-status />
      <div class="tickets-sale-foot">
        <p class="tickets-cta">
          <button type="submit" class="cta">
            {ctx.t(messages.continue)}
          </button>
        </p>
        <p
          class="tickets-sale-sum"
          data-odeon-sale-sum
          data-total={ctx.t(messages.total, { amount: "{amount}" })}
          data-free={ctx.t(messages.free)}
          data-cleared={ctx.t(messages.cleared)}
          hidden
        >
          <b data-odeon-sale-total />
          <button
            type="button"
            class="tickets-sale-clear"
            data-odeon-sale-clear
            aria-label={ctx.t(messages.clearLabel)}
          >
            {ctx.t(messages.clear)}
          </button>
        </p>
      </div>
      <noscript>
        <p class="tickets-sale-note">{ctx.t(ticketMessages.noscript)}</p>
      </noscript>
    </form>
  );
}

type Item = BlockPropsOf<typeof ticketsBlock>["items"][number];

/** Where a button leads, labelled by the link's own label, else "Buy tickets". */
function buyLink(
  ctx: RenderContext,
  ...links: (LinkTargetItem | undefined)[]
): ResolvedLink | null {
  for (const link of links) {
    const resolved = resolveLink(ctx, link);
    if (resolved) return { ...resolved, label: link?.label || ctx.t(messages.buy) };
  }
  return null;
}

/** "€129.50", "€55", "Free", or a plain number without a currency. Empty without a price. */
function priceText(ctx: RenderContext, price: number | undefined, currency: string | undefined) {
  if (price === undefined) return "";
  if (price === 0) return ctx.t(messages.free);
  // A whole price shows no decimals: €55, not €55.00.
  const digits = Number.isInteger(price) ? { minimumFractionDigits: 0 } : {};
  try {
    return new Intl.NumberFormat(
      ctx.locale,
      currency ? { style: "currency", currency, ...digits } : {},
    ).format(price);
  } catch {
    // A locale or a currency `Intl` refuses: the number and the code as stored.
    return currency ? `${price} ${currency}` : String(price);
  }
}

function Buy({ link, class: className }: { link: ResolvedLink; class?: string }) {
  return (
    <a class={cx("cta", className)} href={link.href} rel={link.external ? "noopener" : undefined}>
      {link.label}
    </a>
  );
}

function Card({
  ctx,
  item,
  currency,
  link,
}: {
  ctx: RenderContext;
  item: Item;
  currency: string | undefined;
  link: ResolvedLink | null;
}) {
  const price = priceText(ctx, item.price, currency);
  const state = item.availability ?? "onSale";
  const buy = state === "onSale" ? link : null;
  return (
    <li class={cx("tickets-type", item.highlight && "tickets-highlight")} data-availability={state}>
      <h3 class="tickets-name">{item.name}</h3>
      {price ? (
        <p class="tickets-price">
          <b>{price}</b>
          {item.priceNote ? <small> {item.priceNote}</small> : null}
        </p>
      ) : null}
      {item.description ? <p class="tickets-details">{item.description}</p> : null}
      {buy ? (
        <p class="tickets-action">
          <Buy link={buy} />
        </p>
      ) : item.availability ? (
        // The state only when the organizer chose one: a type with neither is just listed.
        <p class="tickets-action">
          <span class={cx("tickets-state", `tickets-${state}`)}>{ctx.t(messages[state])}</span>
        </p>
      ) : null}
    </li>
  );
}

/** The shop's checkout in a frame, and the way out of it. Nothing for an address that is no shop. */
function Shop({ ctx, shop }: { ctx: RenderContext; shop: string }) {
  const provider = ticketShopProvider(shop);
  const src = ticketShopSrc(shop, ctx.locale);
  const own = ticketShopSrc(shop, ctx.locale, { framed: false });
  if (!provider || !src || !own) return null;
  return (
    <div class="tickets-shop" data-odeon-shop={provider}>
      {ctx.frames === "placeholder" ? (
        <FramePlaceholder ctx={ctx} url={src} />
      ) : (
        // No sandbox: the checkout sends the buyer to their bank and back, and the address is one
        // of a provider `ticket-shop.ts` knows, never one an organizer typed freely.
        <iframe
          class="tickets-shop-frame"
          src={src}
          title={ctx.t(messages.shopTitle, { provider: TICKET_SHOP_NAMES[provider] })}
          loading="lazy"
          allow="payment"
          referrerpolicy="strict-origin-when-cross-origin"
        />
      )}
      {/* Always shown, not only when the frame fails: it also serves a buyer whose browser
          blocks the checkout's third-party cookie, and needs no timer to detect a failure. */}
      <p class="tickets-shop-open">
        <a href={own} target="_blank" rel="noopener">
          {ctx.t(messages.shopOpen)}
        </a>
      </p>
    </div>
  );
}

export default defineBlockRenderer({
  definition: ticketsBlock,
  css: ticketsCss,
  reads: ["ticket-types"],
  render: ({ ctx, props, variant }) => {
    if (variant === "sale") {
      const sale = Sale({ ctx });
      if (!sale) return null;
      return (
        <section class="band tickets tickets-sold">
          <div class="wrap">
            <BlockHeading text={props.heading} />
            {props.text ? <p class="tickets-text">{props.text}</p> : null}
            {sale}
          </div>
        </section>
      );
    }
    const items = (props.items ?? []).filter((item) => item.name?.trim());
    const shop =
      variant === "shop" && props.shop && ticketShopProvider(props.shop) ? props.shop : null;
    // A shop style without a shop shows what the block has: its cards, else its button.
    const cards = !shop && variant !== "button" && items.length > 0;
    const button = shop || cards ? null : buyLink(ctx, props.link);
    if (!shop && !cards && !button) return null;
    return (
      <section
        class={cx(
          "band tickets",
          shop ? "tickets-shopped" : cards ? "tickets-cards" : "tickets-button",
        )}
      >
        <div class="wrap">
          <BlockHeading text={props.heading} />
          {props.text ? <p class="tickets-text">{props.text}</p> : null}
          {shop ? (
            <Shop ctx={ctx} shop={shop} />
          ) : cards ? (
            <ul class="tickets-types">
              {items.map((item) => (
                <Card
                  ctx={ctx}
                  item={item}
                  currency={props.currency}
                  link={buyLink(ctx, item.link, props.link)}
                />
              ))}
            </ul>
          ) : button ? (
            <p class="tickets-cta">
              <Buy link={button} />
            </p>
          ) : null}
        </div>
      </section>
    );
  },
});
