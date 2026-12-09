/** What the checkout reads: the page's data block and the ticketing endpoints' answers. */
import type { FormRuleField } from "../../../../schema/src/form-rules.ts";

export type State = "onSale" | "fewLeft" | "inCheckout" | "soldOut" | "comingSoon" | "ended";

export interface TypeInfo {
  name: string;
  scope: string;
  price: number;
  min?: number;
  max?: number;
  personalized?: boolean;
  days?: string[];
}

export interface CheckoutData {
  eventId: string;
  editionId: string | null;
  locale: string;
  timeZone: string;
  open: boolean;
  /** The test checkout's page, rendered for its key. */
  test?: boolean;
  currency: string;
  api: string;
  orderBase: string;
  types: Record<string, TypeInfo>;
  sessions: Record<
    string,
    {
      title: string;
      when?: string;
      place?: string;
      types: { ticketTypeId: string; price: number }[];
    }
  >;
  questions: FormRuleField[];
  strings: Record<string, string>;
  fieldMessages: Record<string, string>;
}

export interface Line {
  id: string;
  ticketTypeId: string;
  sessionId?: string;
  name: string;
  quantity: number;
  listPrice: number;
  discount: number;
  discountCode?: string;
  price: number;
  tax: number;
  total: number;
  personalized: boolean;
}

/** A held order, as the hold or the order's page answers it. */
export interface Held {
  id?: string;
  token?: string;
  state: string;
  test: boolean;
  currency: string;
  total: number;
  discountCode?: string;
  heldUntil?: string;
  lines: Line[];
  canPay?: boolean;
  missing?: { index: number }[];
}

export interface Availability {
  open: boolean;
  sessions: Record<string, { types: Record<string, State> }>;
  ticketTypes: Record<string, State>;
}
