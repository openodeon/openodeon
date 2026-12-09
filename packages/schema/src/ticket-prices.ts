/**
 * The money of a ticket sale, one implementation for the server, the website and the apps, held to
 * `vectors/ticket-prices.json`.
 *
 * - Amounts are integers in the currency's minor unit (`currencyExponent`: 2 for EUR, 0 for JPY
 *   and KRW, 3 for KWD), never floats.
 * - A price includes its tax. A ticket's tax is the part of its price that is tax at its rate,
 *   rounded per ticket to the nearest minor unit (a half rounds up), so refunding one ticket
 *   reverses exactly the tax it booked. A receipt sums the tickets' taxes per rate.
 * - A discount applies per ticket, before tax (`applyDiscount`): a code sets the price (never above
 *   the list price), subtracts an amount from it or takes a percentage off, and never takes it
 *   below zero. Which tickets of an order take a code is `applyCode` (`codes.ts`).
 * - Rates and percentages count to three decimals (a rate of 7.7 % is 7700 thousandths), so the
 *   arithmetic is exact on integers.
 */
import { currencyExponent } from "./tickets.ts";

/** How a code changes a ticket's price: sets it, subtracts from it, or takes a percentage off. */
export const DISCOUNT_EFFECTS = ["set", "subtract", "percent"] as const;
export type DiscountEffect = (typeof DISCOUNT_EFFECTS)[number];

/**
 * A discount on one ticket. `value` is in minor units for `set` and `subtract`, a percentage
 * (0 to 100, up to three decimals) for `percent`.
 */
export interface TicketDiscount {
  effect: DiscountEffect;
  value: number;
}

/** A number of percent in thousandths of a percent: 7.7 is 7700. */
function milli(percent: number): number {
  return Math.round(percent * 1000);
}

/** `num / den` rounded to the nearest integer, a half up, for `num >= 0` and `den > 0`. */
function roundDiv(num: number, den: number): number {
  return Math.floor((2 * num + den) / (2 * den));
}

/**
 * The price of a ticket listed at `listPrice` once `discount` applies: never below zero, and a
 * `set` never above the list price.
 */
export function applyDiscount(listPrice: number, discount?: TicketDiscount): number {
  if (!discount) return listPrice;
  switch (discount.effect) {
    case "set":
      return Math.min(listPrice, Math.max(0, Math.round(discount.value)));
    case "subtract":
      return Math.max(0, listPrice - Math.round(discount.value));
    case "percent": {
      const off = roundDiv(
        listPrice * Math.min(100_000, Math.max(0, milli(discount.value))),
        100_000,
      );
      return Math.max(0, listPrice - off);
    }
  }
}

/**
 * The tax a price of `price` holds at `taxRate` percent, tax included: price × rate / (100 + rate),
 * rounded to the minor unit, a half up. No rate (absent or 0) is no tax.
 */
export function taxOf(price: number, taxRate: number | undefined): number {
  const r = milli(taxRate ?? 0);
  if (r <= 0 || price <= 0) return 0;
  return roundDiv(price * r, 100_000 + r);
}

/** One ticket as sold: its list price, the discount on it, its price and the tax it holds. */
export interface TicketPrice {
  listPrice: number;
  /** `listPrice - price`: what a code took off. */
  discount: number;
  price: number;
  tax: number;
  taxRate: number;
}

/** One ticket's price, discount and tax. */
export function ticketPrice(
  listPrice: number,
  taxRate: number | undefined,
  discount?: TicketDiscount,
): TicketPrice {
  const price = applyDiscount(listPrice, discount);
  return {
    listPrice,
    discount: listPrice - price,
    price,
    tax: taxOf(price, taxRate),
    taxRate: taxRate ?? 0,
  };
}

/** A line of an order: `quantity` tickets of one type (and session) at one price. */
export interface PricedLine extends TicketPrice {
  quantity: number;
  /** `price × quantity`. */
  total: number;
  /** `tax × quantity`: the tax of each ticket, summed. */
  taxTotal: number;
}

/** A line of `quantity` tickets listed at `listPrice`, each priced on its own. */
export function priceLine(
  listPrice: number,
  quantity: number,
  taxRate: number | undefined,
  discount?: TicketDiscount,
): PricedLine {
  const t = ticketPrice(listPrice, taxRate, discount);
  return { ...t, quantity, total: t.price * quantity, taxTotal: t.tax * quantity };
}

/** What a receipt says per tax rate: the gross, the tax and the net (`gross - tax`). */
export interface TaxSummary {
  rate: number;
  gross: number;
  tax: number;
  net: number;
}

/**
 * The total of tickets, and their tax summed per rate, rates in ascending order. A rate of 0 is
 * listed when tickets carry it.
 */
export function receiptTotals(
  tickets: readonly { price: number; tax: number; taxRate: number }[],
): {
  total: number;
  tax: number;
  taxes: TaxSummary[];
} {
  const byRate = new Map<number, TaxSummary>();
  let total = 0;
  let tax = 0;
  for (const t of tickets) {
    total += t.price;
    tax += t.tax;
    const s = byRate.get(t.taxRate) ?? { rate: t.taxRate, gross: 0, tax: 0, net: 0 };
    s.gross += t.price;
    s.tax += t.tax;
    s.net = s.gross - s.tax;
    byRate.set(t.taxRate, s);
  }
  return { total, tax, taxes: [...byRate.values()].sort((a, b) => a.rate - b.rate) };
}

/**
 * An amount in minor units as the currency writes it, with its decimals and a dot: 1250 EUR is
 * `"12.50"`, 1250 JPY `"1250"`, -5 EUR `"-0.05"`.
 */
export function formatMinor(amount: number, currency: string): string {
  const e = currencyExponent(currency);
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(amount));
  if (e === 0) return `${sign}${abs}`;
  const s = String(abs).padStart(e + 1, "0");
  return `${sign}${s.slice(0, -e)}.${s.slice(-e)}`;
}

/**
 * The smallest amount Stripe charges in a currency, in its minor unit; 50 for the currencies it
 * does not list (its documented minimums, as of 2026). A total above zero and below it is refused.
 */
const MINIMUM_CHARGE: Readonly<Record<string, number>> = {
  AED: 200,
  AUD: 50,
  BGN: 100,
  BRL: 50,
  CAD: 50,
  CHF: 50,
  CZK: 1500,
  DKK: 250,
  EUR: 50,
  GBP: 30,
  HKD: 400,
  HUF: 17500,
  INR: 50,
  JPY: 50,
  MXN: 1000,
  MYR: 200,
  NOK: 300,
  NZD: 50,
  PLN: 200,
  RON: 200,
  SEK: 300,
  SGD: 50,
  THB: 1000,
  USD: 50,
};

/** The smallest total above zero a card payment in `currency` can have, in minor units. */
export function minimumCharge(currency: string): number {
  return MINIMUM_CHARGE[currency.toUpperCase()] ?? 50;
}
