/**
 * Prices as staff type and read them: in the major unit of the edition's currency ("12.50"), while
 * the API holds integers in its minor unit (1250). `currencyExponent` of the schema says how many
 * decimals a currency has (2 for EUR, 0 for JPY, 3 for KWD).
 */
import { currencyExponent, TICKET_PRICE_MAX } from "@openodeon/schema";

/** A minor-unit amount as the text of an input, with a dot: `1250` EUR is `12.50`. */
export function minorToInput(amount: number, currency: string): string {
  const e = currencyExponent(currency);
  return (amount / 10 ** e).toFixed(e);
}

/**
 * The minor-unit amount of what was typed: a comma or a dot as the decimal separator, at most the
 * currency's decimals, from 0 to the highest ticket price. `undefined` for nothing typed, `null`
 * for text that is no price.
 */
export function inputToMinor(text: string, currency: string): number | null | undefined {
  const s = text.trim().replace(/\s/g, "");
  if (s === "") return undefined;
  const e = currencyExponent(currency);
  const m = /^(\d+)(?:[.,](\d*))?$/.exec(s);
  if (!m) return null;
  const decimals = m[2] ?? "";
  if (decimals.length > e) return null;
  const minor = Number(m[1]) * 10 ** e + Number(decimals.padEnd(e, "0") || "0");
  return Number.isSafeInteger(minor) && minor <= TICKET_PRICE_MAX ? minor : null;
}

/** A minor-unit amount for reading, in `locale`: `1250` EUR is "€12.50", `0` is "€0.00". */
export function formatMoney(amount: number, currency: string, locale: string): string {
  const e = currencyExponent(currency);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: e,
      maximumFractionDigits: e,
    }).format(amount / 10 ** e);
  } catch {
    return `${minorToInput(amount, currency)} ${currency}`;
  }
}
