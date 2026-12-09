import type { Tx } from "@openodeon/db";
import type {
  CodeCheck,
  HeldOrder,
  OrderPayResult,
  OrderView,
  PassSessions,
  TicketPage,
} from "@openodeon/schema";
import type { FormChallenge } from "../../forms/challenge.ts";
import type { WindowLimiter } from "../../rate.ts";
import type { SharedWindowLimiter } from "../../rate-shared.ts";
import type { Admission } from "../admission.ts";
import type { PaymentDeps } from "../payments.ts";
import type { TicketSigner } from "../signing.ts";

export interface OrderServiceOptions extends PaymentDeps {
  /** The auth secret: challenges are signed with a key derived from it. */
  secret: string;
  /** The base bits of a hold's proof of work. */
  powBits?: number;
  /** How the install addresses the website: where the provider sends the buyer back. */
  site: { baseDomain: string | null; siteUrl: string | null };
  /** "Find my orders" in Postgres, shared by every process. */
  sharedLimiter: SharedWindowLimiter;
  limiter?: WindowLimiter;
  admission?: Admission;
}

export interface OrderSender {
  /** The caller's address, behind the trusted proxies. Only its prefix is used and stored. */
  address: string | null;
}

export interface OrderService {
  challenge(eventId: string): Promise<FormChallenge>;
  create(eventId: string, input: unknown, sender: OrderSender): Promise<HeldOrder>;
  read(eventId: string, token: string, locale?: string): Promise<OrderView>;
  pay(eventId: string, token: string, input: unknown): Promise<OrderPayResult>;
  confirm(eventId: string, token: string, locale?: string): Promise<OrderView>;
  release(eventId: string, token: string): Promise<void>;
  update(eventId: string, token: string, input: unknown): Promise<OrderView>;
  calendar(
    eventId: string,
    token: string,
    sessionId: string,
  ): Promise<{ name: string; ics: string }>;
  readTicket(eventId: string, token: string, locale?: string): Promise<TicketPage>;
  updateTicket(eventId: string, token: string, input: unknown): Promise<TicketPage>;
  /** What a pass books (A9), with a manage token. */
  passSessions(eventId: string, token: string, locale?: string): Promise<PassSessions>;
  /** Books a session with a pass, with its manage token: answers the pass's page. */
  book(
    eventId: string,
    token: string,
    input: unknown,
    sender: OrderSender,
    locale?: string,
  ): Promise<TicketPage>;
  /** Cancels a booking of a pass, with its manage token: answers the pass's page. */
  cancelBooking(
    eventId: string,
    token: string,
    bookingId: string,
    sender: OrderSender,
    locale?: string,
  ): Promise<TicketPage>;
  lookup(eventId: string, input: unknown, sender: OrderSender): Promise<void>;
  /** What a code does now in the event's edition (F2), for the checkout page. */
  checkCode(eventId: string, input: unknown, sender: OrderSender): Promise<CodeCheck>;
  /**
   * `fn` as a booking or a cancellation of pass `passId` runs (A9), for a pass reached otherwise
   * than by its manage token (an app install's claim, `claims.ts`): the pass's and the sender's
   * rate limits (429 `rate_limited`), then one transaction of the event's organization under
   * admission control with a short lock timeout (429 `sales_busy`).
   */
  passBooking<T>(
    ev: { orgId: string; eventId: string },
    passId: string,
    sender: OrderSender,
    fn: (tx: Tx, deps: { signer: TicketSigner; now: number }) => Promise<T>,
  ): Promise<T>;
  /** The payment dependencies, for the webhook and the jobs. */
  readonly payments: PaymentDeps;
}
