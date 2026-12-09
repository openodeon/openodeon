/**
 * A code on the checkout (F2): what `POST {api}/codes/check` answers, and what the page makes of
 * it while the buyer picks. The held order's prices are the server's; these are the prices the
 * buyer sees before holding, worked out the way the server applies a code (`applyCode` of
 * `packages/schema/src/codes.ts`): the tickets that need the code take it first, then the other
 * tickets it makes cheaper, line by line, while its limit per order lasts.
 *
 * Nothing here touches the page.
 */
import type { BasketLine } from "./basket.ts";

export type CodeEffect = "none" | "set" | "subtract" | "percent";

/** What a code makes of one type, for one session when the type is sold per session. */
export interface CodePrice {
  ticketTypeId: string;
  sessionId?: string;
  listPrice: number;
  price: number;
  discount: number;
  state: string;
}

/** A type the code unlocks, as the `ticket-types` feed would serve it. */
export interface UnlockedType {
  id: string;
  name: string;
  description?: string;
  kind?: string;
  scope: string;
  days?: string[];
  price: number;
  minPerOrder?: number;
  maxPerOrder?: number;
  personalized?: boolean;
  position?: number;
}

/** `CodeCheck`: a code that takes effect now, or `{ valid: false }`. */
export interface CodeCheck {
  valid: boolean;
  code?: string;
  effect?: CodeEffect;
  value?: number;
  maxPerOrder?: number;
  validUntil?: string;
  prices: CodePrice[];
  unlocked: UnlockedType[];
}

/** The code's price of a type (for a session), if it unlocks it or makes it cheaper. */
export function codePriceOf(
  check: CodeCheck | null,
  typeId: string,
  sessionId?: string,
): CodePrice | undefined {
  return check?.prices.find(
    (p) => p.ticketTypeId === typeId && (p.sessionId ?? undefined) === sessionId,
  );
}

/**
 * The total of `lines` before holding: each ticket at its list price (`listPrice`), or at the
 * code's price for as many tickets as the code covers. `needsCode` says which types sell only
 * with it (hidden or code-only): those take it first.
 */
export function estimateTotal(
  lines: readonly BasketLine[],
  listPrice: (typeId: string, sessionId?: string) => number | undefined,
  check: CodeCheck | null,
  needsCode: (typeId: string) => boolean,
): { total: number; discount: number } {
  let left = check?.valid ? (check.maxPerOrder ?? Number.POSITIVE_INFINITY) : 0;
  let total = 0;
  let discount = 0;
  const first = lines.filter((l) => needsCode(l.ticketTypeId));
  const rest = lines.filter((l) => !needsCode(l.ticketTypeId));
  for (const l of [...first, ...rest]) {
    const coded = check?.valid ? codePriceOf(check, l.ticketTypeId, l.sessionId) : undefined;
    const list = coded?.listPrice ?? listPrice(l.ticketTypeId, l.sessionId) ?? 0;
    const off = coded ? Math.max(0, list - coded.price) : 0;
    const takes = needsCode(l.ticketTypeId) || off > 0;
    const n = takes ? Math.min(l.quantity, left) : 0;
    left -= n;
    total += list * l.quantity - off * n;
    discount += off * n;
  }
  return { total, discount };
}
