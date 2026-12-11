/**
 * One of every mail the server sends, with made-up values: what `send.ts` puts in the local inbox
 * to look at, and what `test/mail-samples.test.ts` checks every mail against. A mail added to the
 * server is added here.
 */
import type { OrderMail } from "@openodeon/core";
import type { OrderView, Receipt, RefundReceipt } from "@openodeon/schema";
import { notificationMail } from "../../src/jobs/tasks/forms.ts";
import { invitationMessage } from "../../src/jobs/tasks/organizations.ts";
import { signInCodeMessage, type MailMessage } from "../../src/mail.ts";
import {
  confirmationMail,
  deviceEmailCodeMail,
  disputeMail,
  holderMail,
  lookupMail,
  refundMail,
} from "../../src/tickets-mail.ts";

const BASE = "https://admin.example.org";
const SITE = "https://solstice.example.org";
const identity = { fromName: "Solstice Festival", replyTo: "hello@solstice.example.org" };
const event = "Solstice Festival 2027";

const seller: Receipt["seller"] = {
  legalName: "Solstice Events GmbH",
  streetAddress: "Hafenstraße 12, 20359 Hamburg",
  taxId: "DE123456789",
};

const receipt: Receipt = {
  number: 1042,
  issuedAt: "2027-03-02T10:15:00Z",
  seller,
  lines: [
    { description: "Weekend pass", quantity: 2, price: 8900, total: 17800, taxRate: 19 },
    {
      description: "Adult",
      session: "Opening night: The Long Tide, with a talk by its director",
      quantity: 1,
      price: 1200,
      total: 1200,
      taxRate: 7,
    },
  ],
  taxes: [
    { rate: 19, gross: 17800, tax: 2842, net: 14958 },
    { rate: 7, gross: 1200, tax: 79, net: 1121 },
  ],
  total: 19000,
  tax: 2921,
  currency: "EUR",
};

const refundReceipt: RefundReceipt = {
  id: "0195d4a0-0000-7000-8000-000000000001",
  number: 1057,
  refunds: 1042,
  issuedAt: "2027-03-09T08:00:00Z",
  lines: [{ description: "Weekend pass", quantity: 1, price: 8900, total: 8900, taxRate: 19 }],
  taxes: [{ rate: 19, gross: 8900, tax: 1421, net: 7479 }],
  amount: 8900,
  tax: 1421,
  currency: "EUR",
};

const order = (locale: string): OrderMail => ({
  orderId: "0195d4a0-0000-7000-8000-000000000002",
  eventId: "0195d4a0-0000-7000-8000-000000000003",
  eventName: event,
  code: "K7M2QX",
  email: "ada@example.org",
  name: "Ada Lovelace",
  locale,
  timeZone: "Europe/Berlin",
  test: false,
  orderUrl: `${SITE}/order/ord_4fJ8sQ2mZx7LrT9wB1cD`,
  attribution: true,
  // Only what a mail reads of the order page's payload.
  view: {
    receipt,
    lines: [
      { quantity: 2, discount: 1000 },
      { quantity: 1, discount: 0 },
    ],
    discountCode: "EARLYBIRD",
  } as unknown as OrderView,
  tickets: [
    {
      id: "0195d4a0-0000-7000-8000-000000000004",
      name: "Weekend pass",
      holderName: "Ada Lovelace",
      secret: "T1.4fJ8sQ2mZx7LrT9wB1cD5eF6gH7iJ8kL",
      shareUrl: `${SITE}/ticket/tkt_9aB8cD7eF6gH5iJ4kL3m`,
    },
    {
      id: "0195d4a0-0000-7000-8000-000000000005",
      name: "Weekend pass",
      secret: "T1.9aB8cD7eF6gH5iJ4kL3mN2oP1qR0sT9u",
      shareUrl: `${SITE}/ticket/tkt_2nO1pQ0rS9tU8vW7xY6z`,
    },
  ],
});

export interface Sample {
  /** What `--only` names it by. */
  name: string;
  mail: MailMessage;
}

/** Every mail, in `locale`. */
export function samples(locale = "en"): Sample[] {
  const o = order(locale);
  const orders = [
    { code: "K7M2QX", url: o.orderUrl! },
    { code: "P3W9RA", url: `${SITE}/order/ord_7hG6fE5dC4bA3zY2xW1v` },
  ];
  return [
    {
      name: "sign-in",
      mail: { to: ["ada@example.org"], ...signInCodeMessage("042917", locale) },
    },
    {
      name: "invitation",
      mail: invitationMessage(
        {
          email: "ada@example.org",
          organizationName: "Solstice Events",
          role: "editor",
          expiresAt: "2027-03-16T10:00:00Z",
          locale,
        },
        BASE,
        identity,
      ),
    },
    {
      name: "form",
      mail: notificationMail(
        {
          submissionId: "0195d4a0-0000-7000-8000-000000000006",
          formId: "0195d4a0-0000-7000-8000-000000000007",
          formName: "Volunteer sign-up",
          orgSlug: "solstice",
          to: ["crew@solstice.example.org"],
          locale,
          replyTo: "grace@example.org",
          lines: [
            { label: "Name", value: "Grace Hopper" },
            { label: "Email", value: "grace@example.org" },
            { label: "Days", value: "Friday; Saturday" },
            { label: "Over 18", value: true },
            {
              label: "Anything we should know?",
              value:
                "I can drive a van.\nI was at the bar last year and would like the stage crew this time, if there is room: https://example.org/me",
            },
          ],
        },
        BASE,
        identity,
      ),
    },
    {
      name: "dispute-created",
      mail: disputeMail(
        {
          to: ["sales@solstice.example.org"],
          locale,
          change: "created",
          code: "K7M2QX",
          event,
          amount: 19000,
          currency: "EUR",
          status: "needs_response",
          url: `${BASE}/admin/o/solstice/go/order/0195d4a0-0000-7000-8000-000000000002`,
        },
        identity,
      ),
    },
    {
      name: "dispute-closed",
      mail: disputeMail(
        {
          to: ["sales@solstice.example.org"],
          locale,
          change: "closed",
          code: "K7M2QX",
          event,
          amount: 19000,
          currency: "EUR",
          status: "won",
          url: `${BASE}/admin/o/solstice/go/order/0195d4a0-0000-7000-8000-000000000002`,
        },
        identity,
      ),
    },
    { name: "confirmation", mail: confirmationMail(o, identity) },
    {
      name: "confirmation-test",
      mail: confirmationMail(
        { ...o, test: true, attribution: false, tickets: o.tickets.slice(0, 1) },
        identity,
      ),
    },
    {
      name: "refund",
      mail: refundMail(
        {
          email: o.email!,
          code: o.code,
          amount: 8900,
          currency: "EUR",
          reason: null,
          source: "staff",
        },
        {
          eventName: event,
          locale,
          timeZone: o.timeZone,
          orderUrl: o.orderUrl,
          receipt: refundReceipt,
          seller,
        },
        identity,
      ),
    },
    {
      name: "refund-late",
      mail: refundMail(
        {
          email: o.email!,
          code: o.code,
          amount: 19000,
          currency: "EUR",
          reason: "late",
          source: "automatic",
        },
        { eventName: event, locale, timeZone: o.timeZone, orderUrl: o.orderUrl },
        identity,
      ),
    },
    {
      name: "lookup",
      mail: lookupMail(orders, { email: o.email!, eventName: event, locale }, identity),
    },
    {
      name: "device-code",
      mail: deviceEmailCodeMail({
        to: o.email!,
        code: "518203",
        locale,
        eventName: event,
        identity,
      }),
    },
    {
      name: "holders",
      mail: holderMail(
        {
          email: o.email!,
          subject: "Opening night starts an hour later",
          body: "Hello,\n\nThe opening night screening moves from 19:00 to 20:00. Doors open at 19:30.\nYour tickets stay valid as they are.\n\nSee you there,\nThe Solstice team",
          locale,
          eventName: event,
        },
        orders.slice(0, 1),
        identity,
      ),
    },
  ];
}
