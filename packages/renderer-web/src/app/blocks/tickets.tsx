/**
 * `tickets@1` in the app (`TicketsBlockView`, `CountdownTicketsBlocks.swift`): ticket types as
 * cards, one button, a button to the ticket shop, or the event's own sale. Prices are informative:
 * sales happen at the link, which the app opens in its in-app browser.
 *
 * - `sale`, while the event sells (`event.ticketsUrl`): the edition's passes and day tickets of
 *   the `ticket-types` feed, a card each with the mark of a choice, its name and price, its days
 *   and its description, and from when one sells whose sale has not opened; then the hint. As the
 *   app opens it: nothing chosen. What the app asks the server about the moment (sold out, few
 *   left, all in checkouts) is not drawn: the preview has no such answer. Until the event sells
 *   the block is drawn in the default style of what it holds, as in the app.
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
import { listText } from "../../sessions.tsx";
import type { TicketTypeItem } from "@openodeon/schema";
import { alpha } from "../css.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import {
  ActionLabel,
  Card,
  cx,
  Heading,
  Icon,
  resolveAppLink,
  Svg,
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
  saleHint: msg("app.sale.hint", "Tap a ticket to choose it."),
  onSale: msg("app.session.onSale", "On sale {date}"),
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

/** The passes and day tickets the `sale` style lists at `now` (`TicketSale.saleTypes`). */
function saleTypes(ctx: AppContext): TicketTypeItem[] {
  const now = ctx.now.getTime();
  return (ctx.data.list?.("ticket-types") ?? [])
    .filter((t) => t.kind !== "addon" && t.scope !== "session" && !t.requiresCode)
    .filter((t) => !t.saleUntil || Date.parse(t.saleUntil) > now)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

/** An amount in minor units (`TicketMoney.format`): `€120`, `€45.50`, "Free". */
function minorText(ctx: AppContext, minor: number, currency: string | undefined): string {
  let digits = 2;
  try {
    if (currency)
      digits =
        new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
          .maximumFractionDigits ?? 2;
  } catch {
    // An unknown code: two decimals.
  }
  return priceText(ctx, minor / 10 ** digits, currency);
}

/** `Fri, Jul 9`, with the year when it is not this one (`EventTime.shortDate`). */
function shortDate(ctx: AppContext, at: Date, timeZone: string): string {
  const year = (d: Date) => new Intl.DateTimeFormat("en", { year: "numeric", timeZone }).format(d);
  try {
    return new Intl.DateTimeFormat(ctx.locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(year(at) === year(ctx.now) ? {} : { year: "numeric" }),
      timeZone,
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

function SaleCard({ ctx, type: t }: { ctx: AppContext; type: TicketTypeItem }) {
  const opens = t.saleFrom && Date.parse(t.saleFrom) > ctx.now.getTime() ? t.saleFrom : null;
  const days = (t.days ?? []).map((d) => shortDate(ctx, new Date(`${d}T12:00:00Z`), "UTC"));
  return (
    <Card class={cx("oa-sale-card", opens && "oa-sale-closed")} data-ticket-type={t.id}>
      {opens ? <Icon name="clock" class="oa-sale-mark oa-sale-wait" /> : <i class="oa-sale-mark" />}
      <div class="oa-sale-texts">
        <div class="oa-sale-top">
          <h3 class="oa-sale-name">{t.name}</h3>
          <span class="oa-sale-price">{minorText(ctx, t.price, ctx.event.ticketsCurrency)}</span>
        </div>
        {days.length ? <p class="oa-sale-days">{listText(ctx, days)}</p> : null}
        {t.description ? <p class="oa-sale-details">{t.description}</p> : null}
        {opens ? (
          <span class="oa-sale-state">
            <span class="oa-badge oa-tickets-coming-soon">
              {ctx.t(messages.onSale, {
                date: `${shortDate(ctx, new Date(opens), ctx.timeZone)} · ${ctx.format.time(opens)}`,
              })}
            </span>
          </span>
        ) : null}
      </div>
    </Card>
  );
}

function Sale({ ctx, props, types }: { ctx: AppContext; props: Props; types: TicketTypeItem[] }) {
  const now = ctx.now.getTime();
  const open = types.some((t) => !t.saleFrom || Date.parse(t.saleFrom) <= now);
  return (
    <div class="oa-tickets">
      <Heading text={props.heading} />
      {props.text ? <p class="oa-tickets-text">{props.text}</p> : null}
      <div class="oa-tickets-cards">
        {types.map((t) => (
          <SaleCard ctx={ctx} type={t} />
        ))}
      </div>
      {open ? (
        <p class="oa-sale-hint">
          <Svg>
            <path d="M22 14a8 8 0 0 1-8 8" />
            <path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
            <path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1" />
            <path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10" />
            <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
          </Svg>
          <span>{ctx.t(messages.saleHint)}</span>
        </p>
      ) : null}
    </div>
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
.oa-tickets-sold-out{color:var(--muted);background:none;box-shadow:inset 0 0 0 1px var(--border)}
.oa-tickets-coming-soon{color:var(--accent-text);background:${alpha("var(--accent-text)", 14)}}
.oa-tickets-buy{align-self:stretch;margin-block-start:4px}
.oa-tickets .oa-action-out{font-size:24px;margin:-5px}
.oa-sale-card{display:flex;align-items:flex-start;gap:12px;padding:round(${sp(14)},1px)}
.oa-sale-closed{opacity:.62}
.oa-sale-mark{flex:none;inline-size:24px;block-size:24px;margin-block-start:1px;border-radius:50%;box-shadow:inset 0 0 0 1.5px ${alpha("var(--muted)", 55)}}
.oa-sale-wait{box-shadow:none;padding:2px;stroke-width:1.6;color:var(--muted)}
.oa-sale-texts{flex:1;min-inline-size:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.oa-sale-top{display:flex;align-items:baseline;gap:8px;align-self:stretch}
.oa-sale-name{flex:1;min-inline-size:0;${tight("headline")};color:var(--text)}
.oa-sale-price{${tight("headline", "bold")};font-variant-numeric:tabular-nums;color:var(--text);white-space:nowrap}
.oa-sale-days{${tight("subheadline", "semibold")};color:var(--primary-text)}
.oa-sale-details{${tight("subheadline")};color:var(--muted)}
.oa-sale-state{display:flex;padding-block-start:4px}
.oa-sale-hint{display:flex;align-items:center;gap:8px;padding-inline:var(--inset);${tight("footnote")};color:var(--muted)}
.oa-sale-hint>.oa-icon{font-size:15px;stroke-width:1.8}
.oa-tickets :is(.oa-sale-name,.oa-sale-days,.oa-sale-details){unicode-bidi:plaintext;text-align:match-parent}
`;

export default defineAppBlock({
  definition: ticketsBlock,
  css,
  reads: ["ticket-types"],
  render: ({ ctx, props, variant }) => {
    // The event's own sale while it sells; until then the default style of what the block holds.
    if (variant === "sale" && ctx.event.ticketsUrl) {
      const types = saleTypes(ctx);
      return types.length ? <Sale ctx={ctx} props={props} types={types} /> : null;
    }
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
