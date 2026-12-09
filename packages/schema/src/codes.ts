/**
 * Codes (F1 to F3): what a buyer types at checkout, or follows a link carrying, to change a price,
 * to unlock hidden types, or both.
 *
 * - `Code` belongs to an edition. Its `effect` is `none` (it only unlocks), `set` (the ticket costs
 *   `value`, never more than its list price), `subtract` (`value` off each ticket) or `percent`
 *   (`value` percent off each ticket). Amounts are minor units of the edition's currency.
 * - What it applies to is said, never implied (`appliesTo`): `allTypes` (every type of the
 *   edition), `ticketTypes` (those of `ticketTypeIds`, at least one), `allocation` (the tickets
 *   drawing from the pool `allocationId`) or `session` (the tickets for the session `sessionId`).
 *   A type, pool or session that is deleted is simply no longer matched: a scope never widens.
 * - `maxUses` counts tickets, held ones included: the code's `used` counter (the server's) moves
 *   with the stock of the tickets that took the code, so a lapsed hold gives its uses back.
 *   `maxPerOrder` caps how many tickets of one order take it. `validFrom` and `validUntil` bound
 *   when it is taken; `tag` groups codes for the usage report.
 *
 * A code applies per ticket, before tax (`applyCode`): a ticket of a hidden or `requiresCode` type
 * needs a code whose scope covers it, and takes it first; then each ticket the scope covers and the
 * effect makes cheaper takes it, in line order, while the order's limit (the lower of `maxPerOrder`
 * and the uses left) allows. A ticket takes one code, an order one code. The rules are held to
 * `vectors/ticket-prices.json` (`codes`), so the server and the checkout page agree.
 */
import { z } from "zod";
import { utcInstant, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import {
  DISCOUNT_EFFECTS,
  ticketPrice,
  type TicketDiscount,
  type TicketPrice,
} from "./ticket-prices.ts";
import { TICKET_LIST_MAX, TICKET_PRICE_MAX, TICKETS_PER_ORDER_MAX, TicketType } from "./tickets.ts";

export const CODE_EFFECTS = ["none", ...DISCOUNT_EFFECTS] as const;
export type CodeEffect = (typeof CODE_EFFECTS)[number];

export const CODE_SCOPES = ["allTypes", "ticketTypes", "allocation", "session"] as const;
export type CodeScope = (typeof CODE_SCOPES)[number];

/** A code's text: 3 to 40 of `A-Z`, `0-9` and `-`, starting with a letter or digit. */
export const CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
export const CODE_LENGTH_MAX = 40;
/** The most uses a code may count. */
export const CODE_USES_MAX = 1_000_000;

/**
 * A code as buyers type it, as the server stores and compares it: trimmed and upper case, so
 * `summer-24` and `SUMMER-24` are one code.
 */
export function normalizeCode(text: string): string {
  return text.trim().toUpperCase();
}

export const codeText = z.string().regex(CODE_PATTERN);

/**
 * A discount and unlock code of an edition. `used` is the server's: the tickets that hold the code
 * now, in held, pending and paid orders (test orders aside).
 */
export const Code = defineEntity({
  name: "Code",
  schemaVersion: 1,
  shape: {
    id: uuid,
    code: field(codeText, {
      kind: "text",
      label: msg("field.code.code.label", "Code"),
      help: msg(
        "field.code.code.help",
        "What buyers type: 3 to 40 letters, digits or dashes. Upper and lower case are the same.",
      ),
    }),
    effect: field(named("CodeEffect", z.enum(CODE_EFFECTS)), {
      kind: "enum",
      label: msg("field.code.effect.label", "Effect"),
      options: [
        { value: "none", label: msg("enum.CodeEffect.none", "Only unlocks hidden types") },
        { value: "set", label: msg("enum.CodeEffect.set", "Sets the price of each ticket") },
        {
          value: "subtract",
          label: msg("enum.CodeEffect.subtract", "Takes an amount off each ticket"),
        },
        { value: "percent", label: msg("enum.CodeEffect.percent", "Takes a percentage off") },
      ],
    }),
    value: field(z.number().min(0).max(TICKET_PRICE_MAX).optional(), {
      kind: "number",
      label: msg("field.code.value.label", "Value"),
      help: msg(
        "field.code.value.help",
        "In cents for a price or an amount, in percent (up to 100) for a percentage.",
      ),
      min: 0,
      max: TICKET_PRICE_MAX,
    }),
    appliesTo: field(named("CodeScope", z.enum(CODE_SCOPES)), {
      kind: "enum",
      label: msg("field.code.appliesTo.label", "Applies to"),
      options: [
        { value: "allTypes", label: msg("enum.CodeScope.allTypes", "Every ticket type") },
        { value: "ticketTypes", label: msg("enum.CodeScope.ticketTypes", "Some ticket types") },
        { value: "allocation", label: msg("enum.CodeScope.allocation", "One pool") },
        { value: "session", label: msg("enum.CodeScope.session", "One session") },
      ],
    }),
    ticketTypeIds: field(z.array(uuid).min(1).max(TICKET_LIST_MAX).optional(), {
      kind: "relation",
      ref: "ticketType",
      label: msg("field.code.ticketTypeIds.label", "Ticket types"),
    }),
    allocationId: field(uuid.optional(), {
      kind: "relation",
      ref: "allocation",
      label: msg("field.code.allocationId.label", "Pool"),
    }),
    sessionId: field(uuid.optional(), {
      kind: "relation",
      ref: "session",
      label: msg("field.code.sessionId.label", "Session"),
    }),
    maxUses: field(z.int().min(1).max(CODE_USES_MAX).optional(), {
      kind: "number",
      label: msg("field.code.maxUses.label", "Uses"),
      help: msg(
        "field.code.maxUses.help",
        "How many tickets may take it, held ones included. Leave empty for no limit.",
      ),
      min: 1,
      max: CODE_USES_MAX,
    }),
    maxPerOrder: field(z.int().min(1).max(TICKETS_PER_ORDER_MAX).optional(), {
      kind: "number",
      label: msg("field.code.maxPerOrder.label", "Tickets per order"),
      help: msg(
        "field.code.maxPerOrder.help",
        "How many tickets of one order take it. An amount off applies to each of them.",
      ),
      min: 1,
      max: TICKETS_PER_ORDER_MAX,
    }),
    validFrom: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.code.validFrom.label", "Valid from"),
    }),
    validUntil: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.code.validUntil.label", "Valid until"),
    }),
    tag: field(z.string().trim().min(1).max(60).optional(), {
      kind: "text",
      label: msg("field.code.tag.label", "Tag"),
      help: msg("field.code.tag.help", "Groups codes in the usage report, e.g. a sponsor's name."),
    }),
    used: field(z.int().min(0).optional(), {
      kind: "number",
      readOnly: true,
      label: msg("field.code.used.label", "Used"),
    }),
  },
  refine: [
    { path: "value", check: (c) => (c.effect === "none") === (c.value === undefined) },
    {
      path: "value",
      check: (c) =>
        c.value === undefined ||
        (c.effect === "percent"
          ? c.value <= 100 && Math.round(c.value * 1000) === c.value * 1000
          : Number.isInteger(c.value)),
    },
    {
      path: "ticketTypeIds",
      check: (c) => (c.appliesTo === "ticketTypes") === (c.ticketTypeIds !== undefined),
    },
    {
      path: "ticketTypeIds",
      check: (c) => new Set(c.ticketTypeIds ?? []).size === (c.ticketTypeIds?.length ?? 0),
    },
    {
      path: "allocationId",
      check: (c) => (c.appliesTo === "allocation") === (c.allocationId !== undefined),
    },
    {
      path: "sessionId",
      check: (c) => (c.appliesTo === "session") === (c.sessionId !== undefined),
    },
    {
      path: "validUntil",
      check: (c) =>
        c.validFrom === undefined ||
        c.validUntil === undefined ||
        Date.parse(c.validUntil) > Date.parse(c.validFrom),
    },
  ],
});
export type Code = z.infer<typeof Code.schema>;

// ---------------------------------------------------------------------------------------------
// Applying a code

/** What `applyCode` reads of a code. */
export interface CodeTerms {
  effect: CodeEffect;
  value?: number;
  appliesTo: CodeScope;
  ticketTypeIds?: readonly string[];
  allocationId?: string;
  sessionId?: string;
  maxPerOrder?: number;
}

/** A line of a basket as `applyCode` reads it. */
export interface CodeLine {
  ticketTypeId: string;
  sessionId?: string;
  /** The pools its tickets draw from, which an `allocation` scope matches. */
  pools: readonly string[];
  listPrice: number;
  taxRate?: number;
  quantity: number;
  /** Its type is hidden or needs a code: none of its tickets sells without the code. */
  locked?: boolean;
  /**
   * Its type is hidden or needs a code, sold without one (staff's orders): only a code that names
   * its type covers it, as for a locked line, but none is needed. A locked line is restricted.
   */
  restricted?: boolean;
}

/** A part of a line: `quantity` of its tickets, with the code or without it. */
export interface AppliedCodeLine extends TicketPrice {
  /** The line's index in the lines given. */
  index: number;
  quantity: number;
  coded: boolean;
}

export type AppliedCode =
  | {
      ok: true;
      /** Each line in order, its coded part before the rest; a part of no ticket is left out. */
      lines: AppliedCodeLine[];
      /** How many tickets took the code. */
      uses: number;
    }
  /** Line `index` needs a code that covers it. */
  | { ok: false; reason: "code_required"; index: number }
  /** Line `index` is locked and the order's limit leaves only `available` of it. */
  | { ok: false; reason: "code_limit"; index: number; available: number };

/**
 * Whether `code`'s scope covers a ticket of `line`. A hidden or code-only type (a locked or
 * restricted line) is covered only by a `ticketTypes` scope that names it: a code for every type,
 * a pool or a session covers public types alone, so a promo code never shows a crew pass.
 */
export function codeCovers(
  code: Pick<CodeTerms, "appliesTo" | "ticketTypeIds" | "allocationId" | "sessionId">,
  line: Pick<CodeLine, "ticketTypeId" | "sessionId" | "pools" | "locked" | "restricted">,
): boolean {
  if ((line.locked || line.restricted) && code.appliesTo !== "ticketTypes") return false;
  switch (code.appliesTo) {
    case "allTypes":
      return true;
    case "ticketTypes":
      return (code.ticketTypeIds ?? []).includes(line.ticketTypeId);
    case "allocation":
      return code.allocationId !== undefined && line.pools.includes(code.allocationId);
    case "session":
      return code.sessionId !== undefined && line.sessionId === code.sessionId;
  }
}

/** The discount `code` gives a ticket; none for `none`. */
export function codeDiscount(
  code: Pick<CodeTerms, "effect" | "value">,
): TicketDiscount | undefined {
  return code.effect === "none" ? undefined : { effect: code.effect, value: code.value ?? 0 };
}

/**
 * Applies `code` (null: none) to the lines of a basket, with `usesLeft` uses left of it (null:
 * no limit). The tickets of locked lines take it first, and must all fit the order's limit
 * (`maxPerOrder`, the uses left); then the tickets the scope covers and the effect makes cheaper,
 * line by line, as far as the limit goes. A line is split into the tickets that take the code and
 * those that do not.
 */
export function applyCode(
  lines: readonly CodeLine[],
  code: CodeTerms | null,
  usesLeft: number | null,
): AppliedCode {
  for (const [index, l] of lines.entries()) {
    if (l.locked && (!code || !codeCovers(code, l))) {
      return { ok: false, reason: "code_required", index };
    }
  }
  let left = Math.max(0, Math.min(code?.maxPerOrder ?? Infinity, usesLeft ?? Infinity));
  const coded = lines.map(() => 0);
  for (const [index, l] of lines.entries()) {
    if (!l.locked) continue;
    if (l.quantity > left) return { ok: false, reason: "code_limit", index, available: left };
    coded[index] = l.quantity;
    left -= l.quantity;
  }
  const discount = code ? codeDiscount(code) : undefined;
  if (code && discount) {
    for (const [index, l] of lines.entries()) {
      if (l.locked || left <= 0 || !codeCovers(code, l)) continue;
      if (ticketPrice(l.listPrice, l.taxRate, discount).discount <= 0) continue;
      const n = Math.min(l.quantity, left);
      coded[index] = n;
      left -= n;
    }
  }
  const out: AppliedCodeLine[] = [];
  let uses = 0;
  for (const [index, l] of lines.entries()) {
    const n = coded[index]!;
    if (n > 0) {
      out.push({
        index,
        quantity: n,
        coded: true,
        ...ticketPrice(l.listPrice, l.taxRate, discount),
      });
      uses += n;
    }
    if (l.quantity - n > 0) {
      out.push({
        index,
        quantity: l.quantity - n,
        coded: false,
        ...ticketPrice(l.listPrice, l.taxRate),
      });
    }
  }
  return { ok: true, lines: out, uses };
}

// ---------------------------------------------------------------------------------------------
// The buyer's check

/** `POST /v1/events/{id}/codes/check`. */
export const codeCheckInputSchema = z
  .object({
    code: z
      .string()
      .max(CODE_LENGTH_MAX + 20)
      .describe("As the buyer typed it."),
    editionId: uuid
      .optional()
      .describe("The edition whose codes to look in; the event's current edition when absent."),
    locale: z.string().max(35).optional().describe("The locale of the unlocked types' texts."),
  })
  .meta({ id: "CodeCheckInput" });

/** What a code makes of one type, for one session when the type is sold per session. */
export const codePriceSchema = z
  .object({
    ticketTypeId: uuid,
    sessionId: uuid.optional().describe("For a `session`-scope type: the session it is sold for."),
    listPrice: z.int().describe("Per ticket, tax included, before the code."),
    price: z.int().describe("Per ticket, tax included, with the code."),
    discount: z.int().describe("`listPrice - price`."),
    state: z
      .string()
      .describe(
        "Its availability now, as `GET /v1/events/{id}/availability` says it: `onSale`, `comingSoon`, `fewLeft`, `inCheckout`, `soldOut` or `ended`.",
      ),
  })
  .meta({ id: "CodePrice" });

/**
 * The answer of a check. A code that does not take effect now, for whatever reason (no such code,
 * not yet or no longer valid, no use left, another edition's), is `{ valid: false }` and nothing
 * else: the answer tells a guesser nothing a buyer does not need.
 */
export const codeCheckSchema = z
  .object({
    valid: z.boolean(),
    code: z.string().optional().describe("The code as stored: trimmed and upper case."),
    effect: z.enum(CODE_EFFECTS).optional(),
    value: z.number().optional(),
    maxPerOrder: z
      .int()
      .optional()
      .describe("How many tickets of one order take it; the rest pay their list price."),
    validUntil: utcInstant.optional(),
    prices: z
      .array(codePriceSchema)
      .describe(
        "Each type it unlocks or makes cheaper, on sale in the edition, with its price with the code: types of the `edition` and `days` scopes once, a `session`-scope type once per session that sells it natively and has not ended.",
      ),
    unlocked: z
      .array(TicketType.itemSchema)
      .describe(
        "The types it unlocks, hidden ones and those that need a code, as the `ticket-types` feed would serve them in `locale` (`TicketTypeItem`). Hidden types are in no feed and no availability answer, and neither kind is on the cached checkout page.",
      ),
  })
  .meta({ id: "CodeCheck" });
export type CodeCheck = z.infer<typeof codeCheckSchema>;

// ---------------------------------------------------------------------------------------------
// Staff: generating codes and their report

/** The alphabet of generated codes: no 0, O, 1, I or L, which read alike. */
export const GENERATED_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
/** The random characters of a generated code: 31^10, about 2^49, per code. */
export const GENERATED_CODE_LENGTH = 10;
/** The most codes one generation makes. */
export const CODES_GENERATE_MAX = 5000;

/** `POST /v1/codes/generate`: `count` codes alike but for their text, `{prefix}-{random}`. */
export const codesGenerateSchema = z
  .object({
    editionId: uuid,
    count: z.int().min(1).max(CODES_GENERATE_MAX),
    prefix: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{1,16}$/)
      .optional()
      .describe("Letters and digits before a dash and the random part; upper-cased."),
    effect: z.enum(CODE_EFFECTS),
    value: z.number().min(0).max(TICKET_PRICE_MAX).optional(),
    appliesTo: z.enum(CODE_SCOPES),
    ticketTypeIds: z.array(uuid).min(1).max(TICKET_LIST_MAX).optional(),
    allocationId: uuid.optional(),
    sessionId: uuid.optional(),
    maxUses: z
      .int()
      .min(1)
      .max(CODE_USES_MAX)
      .optional()
      .describe("Each code's uses; 1 when absent: a generated code is single-use by default."),
    maxPerOrder: z.int().min(1).max(TICKETS_PER_ORDER_MAX).optional(),
    validFrom: utcInstant.optional(),
    validUntil: utcInstant.optional(),
    tag: z.string().trim().min(1).max(60).optional(),
  })
  .meta({ id: "CodesGenerate" });
export type CodesGenerate = z.infer<typeof codesGenerateSchema>;

export const codesGenerateResultSchema = z
  .object({
    created: z.int(),
    codes: z.array(z.string()).describe("The codes made, in no particular order."),
  })
  .meta({ id: "CodesGenerateResult" });

/** One tag's line of the usage report (`GET /v1/codes/report`). */
export const codeReportRowSchema = z
  .object({
    tag: z.string().nullable().describe("Null for the codes without a tag."),
    codes: z.int().describe("Live codes with the tag."),
    used: z.int().describe("The codes' `used` counters summed: tickets held, pending and sold."),
    held: z.int().describe("Tickets of held and pending orders that took one of them."),
    sold: z.int().describe("Tickets sold with one of them, less those cancelled, from the ledger."),
    discount: z
      .int()
      .describe("What they took off the tickets sold, less those cancelled, from the ledger."),
  })
  .meta({ id: "CodeReportRow" });

export const codeReportSchema = z
  .object({
    editionId: uuid,
    currency: z.string().nullable(),
    items: z.array(codeReportRowSchema),
  })
  .meta({ id: "CodeReport" });
export type CodeReport = z.infer<typeof codeReportSchema>;
