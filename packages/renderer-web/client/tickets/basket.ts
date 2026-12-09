/**
 * The buyer's basket of one event, kept in `localStorage` under `odeon.basket.{eventId}` so every
 * tab of the site shares it (a change in one reaches the others by the `storage` event). The
 * checkout page writes it; every page of the site reads it for the link to the checkout (J4).
 *
 * - `lines`: what the buyer picked, a quantity per type, and per session for a type sold per
 *   session. A line of quantity 0 is kept while its session is in the basket, so the session
 *   stays listed.
 * - `sessions`: the sessions put in the basket, in the order they came.
 * - `order`: the held order, with its token (which opens it) and what it holds. A new hold of
 *   other lines replaces it on the server (`replaceOrderToken`), so a buyer never collides with
 *   their own hold.
 * - `pending`: a hold sent whose answer never came, with its basket id: sent again with the same
 *   id, it answers the order the first one made instead of taking stock twice.
 * - `code`: the code the buyer entered (or the checkout's `?code=` brought), as typed: the page
 *   checks it again on load, and sends it with the hold.
 * - `testKey`: the staff key of a test order, from the checkout's `?test=`.
 *
 * Nothing here touches the page: it is the data and its rules, tested on their own.
 */
import { read, remove, write } from "../storage.ts";

export interface BasketLine {
  ticketTypeId: string;
  sessionId?: string;
  quantity: number;
}

export interface HeldRef {
  token: string;
  id: string;
  heldUntil?: string;
  /** The lines the order holds, as the basket asked for them. */
  lines: BasketLine[];
  /** The code it was held with. */
  code?: string;
}

export interface Basket {
  v: 1;
  lines: BasketLine[];
  sessions: string[];
  order?: HeldRef;
  pending?: { basketId: string; lines: BasketLine[]; code?: string };
  code?: string;
  testKey?: string;
  /** Epoch milliseconds of the last change. */
  at: number;
}

/** How long a basket nobody touched is kept. */
export const BASKET_TTL_MS = 7 * 24 * 3600 * 1000;
export const BASKET_KEY = (eventId: string) => `odeon.basket.${eventId.toLowerCase()}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The longest code the server takes as typed. */
const CODE_MAX = 60;

/** A code as the basket keeps it: trimmed, or undefined for none or one too long. */
export function codeText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const code = value.trim();
  return code && code.length <= CODE_MAX ? code : undefined;
}

const withCode = (value: unknown) => {
  const code = codeText(value);
  return code ? { code } : {};
};

export const emptyBasket = (now = Date.now()): Basket => ({
  v: 1,
  lines: [],
  sessions: [],
  at: now,
});

const isLine = (l: unknown): l is BasketLine => {
  const x = l as BasketLine;
  return (
    typeof x?.ticketTypeId === "string" &&
    UUID.test(x.ticketTypeId) &&
    (x.sessionId === undefined || (typeof x.sessionId === "string" && UUID.test(x.sessionId))) &&
    Number.isInteger(x.quantity) &&
    x.quantity >= 0 &&
    x.quantity <= 100
  );
};

/** The stored basket of an event, or an empty one for nothing, something unreadable or stale. */
export function readBasket(eventId: string, now = Date.now()): Basket {
  let raw: unknown;
  try {
    raw = JSON.parse(read("local", BASKET_KEY(eventId)) ?? "null");
  } catch {
    raw = null;
  }
  const b = raw as Partial<Basket> | null;
  if (!b || b.v !== 1 || typeof b.at !== "number" || now - b.at > BASKET_TTL_MS) {
    return emptyBasket(now);
  }
  const lines = Array.isArray(b.lines) ? b.lines.filter(isLine) : [];
  const sessions = Array.isArray(b.sessions)
    ? b.sessions.filter((s): s is string => typeof s === "string" && UUID.test(s))
    : [];
  const order =
    b.order && typeof b.order.token === "string" && typeof b.order.id === "string"
      ? {
          token: b.order.token,
          id: b.order.id,
          ...(typeof b.order.heldUntil === "string" ? { heldUntil: b.order.heldUntil } : {}),
          lines: Array.isArray(b.order.lines) ? b.order.lines.filter(isLine) : [],
          ...withCode(b.order.code),
        }
      : undefined;
  const pending =
    b.pending && typeof b.pending.basketId === "string" && Array.isArray(b.pending.lines)
      ? {
          basketId: b.pending.basketId,
          lines: b.pending.lines.filter(isLine),
          ...withCode(b.pending.code),
        }
      : undefined;
  return {
    v: 1,
    lines,
    sessions,
    ...(order ? { order } : {}),
    ...(pending ? { pending } : {}),
    ...withCode(b.code),
    ...(typeof b.testKey === "string" && b.testKey ? { testKey: b.testKey } : {}),
    at: b.at,
  };
}

/** Stores the basket; an empty one with nothing held is removed. */
export function writeBasket(eventId: string, b: Basket, now = Date.now()): void {
  if (!b.lines.length && !b.sessions.length && !b.order && !b.pending && !b.testKey && !b.code) {
    remove("local", BASKET_KEY(eventId));
    return;
  }
  write("local", BASKET_KEY(eventId), JSON.stringify({ ...b, at: now }));
}

const sameKey = (l: BasketLine, typeId: string, sessionId: string | undefined) =>
  l.ticketTypeId === typeId && l.sessionId === sessionId;

/** The quantity of a type, for a session or not. */
export function quantityOf(b: Basket, typeId: string, sessionId?: string): number {
  return b.lines.find((l) => sameKey(l, typeId, sessionId))?.quantity ?? 0;
}

/** Sets a quantity (0 drops a line that is not for a session in the basket). */
export function setQuantity(
  b: Basket,
  typeId: string,
  sessionId: string | undefined,
  quantity: number,
): Basket {
  const q = Math.max(0, Math.min(100, Math.trunc(Number.isFinite(quantity) ? quantity : 0)));
  const rest = b.lines.filter((l) => !sameKey(l, typeId, sessionId));
  const keep = q > 0 || (sessionId !== undefined && b.sessions.includes(sessionId));
  return {
    ...b,
    lines: keep
      ? [...rest, { ticketTypeId: typeId, ...(sessionId ? { sessionId } : {}), quantity: q }]
      : rest,
  };
}

export function addSession(b: Basket, sessionId: string): Basket {
  return b.sessions.includes(sessionId) ? b : { ...b, sessions: [...b.sessions, sessionId] };
}

/** Takes a session and its lines out. */
export function removeSession(b: Basket, sessionId: string): Basket {
  return {
    ...b,
    sessions: b.sessions.filter((s) => s !== sessionId),
    lines: b.lines.filter((l) => l.sessionId !== sessionId),
  };
}

/** The lines to hold: those with a quantity, in a fixed order. */
export function holdLines(b: Pick<Basket, "lines">): BasketLine[] {
  return b.lines
    .filter((l) => l.quantity > 0)
    .map((l) => ({ ...l }))
    .sort((x, y) =>
      `${x.sessionId ?? ""}:${x.ticketTypeId}`.localeCompare(
        `${y.sessionId ?? ""}:${y.ticketTypeId}`,
      ),
    );
}

/** Takes out the lines of the types `keep` refuses: those a code had unlocked, once it goes. */
export function keepLines(b: Basket, keep: (typeId: string) => boolean): Basket {
  return { ...b, lines: b.lines.filter((l) => keep(l.ticketTypeId)) };
}

/** Whether two sets of lines ask for the same tickets. */
export function sameLines(a: readonly BasketLine[], b: readonly BasketLine[]): boolean {
  const key = (ls: readonly BasketLine[]) =>
    JSON.stringify(
      holdLines({ lines: [...ls] }).map((l) => [l.ticketTypeId, l.sessionId ?? "", l.quantity]),
    );
  return key(a) === key(b);
}

/** How many tickets the basket asks for. */
export function ticketCount(b: Pick<Basket, "lines">): number {
  return b.lines.reduce((n, l) => n + l.quantity, 0);
}

/**
 * What the checkout's address brings, read in order:
 *
 * - `session={id}` (any number) puts a session in the basket, and is the session the quantities
 *   of session types after it are for;
 * - `{ticketTypeId}={n}` sets a quantity: of a pass or a day ticket (`isPass`), else of a type
 *   the last `session=` before it sells (`sells`); any other is left out;
 * - `hold=1`: the address is the whole basket (an app's native choice, or a link that holds):
 *   the lines and sessions it names replace the basket's, and the page holds them on arrival
 *   (`hold` in the answer, when there is a line to hold);
 * - `code={code}` enters a code, and `test={key}` makes the orders test orders.
 *
 * Answers the basket and whether the address held any of these.
 */
export function applyQuery(
  b: Basket,
  query: URLSearchParams,
  isPass: (id: string) => boolean,
  sells: (sessionId: string, typeId: string) => boolean = () => false,
): { basket: Basket; used: boolean; hold: boolean } {
  const whole = query.get("hold") === "1";
  let out: Basket = whole ? { ...b, lines: [], sessions: [] } : b;
  let used = whole;
  let session: string | undefined;
  for (const [name, value] of query) {
    if (name === "session" && UUID.test(value)) {
      session = value.toLowerCase();
      out = addSession(out, session);
      used = true;
    } else if (name === "test" && value) {
      out = { ...out, testKey: value };
      used = true;
    } else if (name === "code") {
      used = true;
      const code = codeText(value);
      if (code) out = { ...out, code };
    } else if (UUID.test(name) && /^\d{1,3}$/.test(value)) {
      used = true;
      const id = name.toLowerCase();
      const n = Number(value);
      if (n <= 0) continue;
      if (isPass(id)) out = setQuantity(out, id, undefined, n);
      else if (session && sells(session, id)) out = setQuantity(out, id, session, n);
    }
  }
  return { basket: out, used, hold: whole && holdLines(out).length > 0 };
}

/** A new basket id: 18 random bytes as 24 base64url characters. */
export function newBasketId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Milliseconds a hold has left at `now`, 0 once lapsed; null without a held order. */
export function holdLeft(b: Pick<Basket, "order">, now = Date.now()): number | null {
  if (!b.order?.heldUntil) return null;
  return Math.max(0, Date.parse(b.order.heldUntil) - now);
}

/** `m:ss` of a duration. */
export function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
