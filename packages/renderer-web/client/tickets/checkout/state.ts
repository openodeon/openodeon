/**
 * The checkout's state: the page's data and elements, what the address chose, and what changes
 * while the buyer is on the page (the basket, the held order, the availability, the code in use).
 * Every other module of the checkout takes it as its first argument.
 */
import { claimCode, takeClaimCode } from "../claim.ts";
import { applyQuery, readBasket, writeBasket, type Basket, type BasketLine } from "../basket.ts";
import { codePriceOf, type CodeCheck } from "../code.ts";
import { money, notices, pageData } from "../ui.ts";
import type { Availability, CheckoutData, Held, State, TypeInfo } from "./types.ts";

export interface Checkout {
  readonly doc: Document;
  readonly data: CheckoutData;
  /** The page's strings (`data.strings`). */
  readonly s: Record<string, string>;
  readonly say: ReturnType<typeof notices>;
  readonly api: string;
  readonly pick: HTMLElement;
  readonly reserving: HTMLElement | null;
  readonly details: HTMLElement;
  readonly form: HTMLFormElement;
  readonly holdButton: HTMLButtonElement | null;
  readonly payButton: HTMLButtonElement | null;
  readonly codeBox: HTMLElement | null;
  readonly codeInput: HTMLInputElement | null;
  readonly codeButton: HTMLButtonElement | null;
  /** An app's or openodeon Go's browser: its orders say so, and the order page sends back to it. */
  readonly fromApp: "app" | "go" | null;
  readonly appQuery: string;
  readonly claim: string | null;
  /** The address was the whole basket (`hold=1`): it is held on arrival. */
  readonly arrives: boolean;
  /** Aborted when the checkout is destroyed: every listener it adds is added with it. */
  readonly signal: AbortSignal;
  basket: Basket;
  held: Held | null;
  availability: Availability | null;
  /** The minute of the hold's time left that was said last. */
  announced: number;
  /** The code in use, as the server checked it; null without one. */
  check: CodeCheck | null;
  /**
   * The types the code unlocks (hidden ones and those that need a code), from the check: never
   * from the page, which holds neither.
   */
  unlocked: Map<string, TypeInfo>;
  /** Holders' names typed so far, per type and session, in order: a new hold renames its lines. */
  readonly holderNames: Map<string, string[]>;
}

type LineRef = { ticketTypeId: string; sessionId?: string | undefined };

/**
 * The state of the checkout page `doc`, or null when the page has no open checkout. The address's
 * choices go into the basket, and out of the address.
 */
export function openCheckout(doc: Document, signal: AbortSignal): Checkout | null {
  const found = pageData<CheckoutData>(doc, "checkout");
  if (!found?.open) return null;
  const data: CheckoutData = found;
  const say = notices(doc);
  const find = <E extends Element = HTMLElement>(sel: string) => doc.querySelector<E>(sel);
  const elements = {
    pick: find("[data-tp-step=pick]")!,
    reserving: find("[data-tp-step=reserving]"),
    details: find("[data-tp-step=details]")!,
    form: find<HTMLFormElement>("[data-tp-form]")!,
    holdButton: find<HTMLButtonElement>("[data-tp-hold]"),
    payButton: find<HTMLButtonElement>("[data-tp-pay]"),
    codeBox: find("[data-tp-code-box]"),
    codeInput: find<HTMLInputElement>("#tp-code"),
    codeButton: find<HTMLButtonElement>("[data-tp-code-apply]"),
  };
  let basket: Basket = readBasket(data.eventId);

  const query = new URLSearchParams(doc.location.search);
  const source = query.get("source");
  const fromApp = source === "app" || source === "go" ? source : null;
  takeClaimCode(doc, data.eventId, fromApp !== null);
  const claim = fromApp ? claimCode(doc, data.eventId) : null;
  // The test checkout's page is rendered for its key: the key stays in the address, so a reload
  // (or the provider's Back) finds the test checkout while sales are closed.
  const kept = new URLSearchParams();
  if (data.test && query.get("test")) kept.set("test", query.get("test")!);
  if (fromApp) kept.set("source", fromApp);
  const keptQuery = kept.size ? `?${kept}` : "";
  const applied = applyQuery(
    basket,
    query,
    (id) => data.types[id]?.scope !== undefined && data.types[id]!.scope !== "session",
    (sid, id) => Boolean(data.sessions[sid]?.types.some((t) => t.ticketTypeId === id)),
  );
  if (applied.used) {
    basket = applied.basket;
    writeBasket(data.eventId, basket);
    doc.defaultView?.history.replaceState(null, "", doc.location.pathname + keptQuery);
  }
  const test = find("[data-tp-test]");
  if (test) test.hidden = !basket.testKey;

  return {
    doc,
    data,
    s: data.strings,
    say,
    api: data.api,
    ...elements,
    fromApp,
    appQuery: fromApp ? `?source=${fromApp}` : "",
    claim,
    arrives: applied.hold,
    signal,
    basket,
    held: null,
    availability: null,
    announced: 0,
    check: null,
    unlocked: new Map(),
    holderNames: new Map(),
  };
}

export const $ = <E extends Element = HTMLElement>(c: Checkout, sel: string) =>
  c.doc.querySelector<E>(sel);

export const save = (c: Checkout) => writeBasket(c.data.eventId, c.basket);

export const typeOf = (c: Checkout, id: string): TypeInfo | undefined =>
  c.data.types[id] ?? c.unlocked.get(id);

/** Whether a type sells only with a code: one the page does not hold (hidden or needing one). */
export const needsCode = (c: Checkout, id: string) => !c.data.types[id];

export const holderKey = (l: LineRef) => `${l.ticketTypeId}:${l.sessionId ?? ""}`;

export const typeName = (c: Checkout, l: LineRef) => {
  const name = typeOf(c, l.ticketTypeId)?.name ?? "";
  const session = l.sessionId ? c.data.sessions[l.sessionId]?.title : undefined;
  return session ? `${name} (${session})` : name;
};

/** A type's list price, before any code. */
export const priceOf = (c: Checkout, typeId: string, sessionId?: string) =>
  (sessionId
    ? c.data.sessions[sessionId]?.types.find((t) => t.ticketTypeId === typeId)?.price
    : c.data.types[typeId]?.price) ??
  codePriceOf(c.check, typeId, sessionId)?.listPrice ??
  (sessionId ? undefined : c.unlocked.get(typeId)?.price);

export const amount = (c: Checkout, n: number, currency = c.data.currency) =>
  n === 0 ? c.s.free! : money(c.data.locale, n, currency);

export function stateOf(c: Checkout, typeId: string, sessionId?: string): State | undefined {
  const known = sessionId
    ? c.availability?.sessions[sessionId]?.types[typeId]
    : c.availability?.ticketTypes[typeId];
  // A type the code unlocks is in no availability answer: its state came with the check.
  return known ?? (codePriceOf(c.check, typeId, sessionId)?.state as State | undefined);
}

export function setHeld(
  c: Checkout,
  next: Held,
  token: string,
  lines: BasketLine[],
  code?: string,
) {
  c.held = next;
  c.basket = {
    ...readBasket(c.data.eventId),
    order: {
      token,
      id: next.id ?? c.basket.order?.id ?? "",
      ...(next.heldUntil ? { heldUntil: next.heldUntil } : {}),
      lines,
      ...(code ? { code } : {}),
    },
  };
  delete c.basket.pending;
  save(c);
}

/** The basket's held order is paid, lapsed or gone: the basket goes on without it. */
export function forgetOrder(c: Checkout) {
  c.basket = { ...readBasket(c.data.eventId) };
  delete c.basket.order;
  save(c);
}
