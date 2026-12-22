/**
 * Jobs of ticketing.
 *
 * - `tickets.confirmation`: the confirmation mail of a paid order (`tickets-mail.ts`), with each
 *   ticket's QR code rendered here, in the job. Enqueued in the transaction that pays the order.
 * - `tickets.lookup`: "find my orders", a mail listing an address's orders of an event.
 * - `tickets.refund`: sends an automatic refund to the provider (money that came after its order
 *   lapsed with no stock left, a second payment, an order cancelled meanwhile), then enqueues
 *   `tickets.refund_mail`. An instance task, so it is not held back while the organization is
 *   suspended: money goes back whatever the organization's state.
 * - `tickets.refund_mail`: the buyer's mail of a refund, automatic or staff's.
 * - `tickets.dispute_mail`: a dispute opened or closed, mailed to each member who handles orders
 *   (owners, admins and `sales`, never support access), in their admin language, with a link to
 *   the order in the admin.
 * - `tickets.holder_mail`: staff's mail to one buyer of a session's tickets (one job per address,
 *   so a failure retries that address alone). It yields: an announcement or an order's mail
 *   does not wait for a mailing.
 * - `tickets.cleanup_email_codes`, daily on the bulk lane: deletes the codes mailed to verify an
 *   app install's address that expired untyped (`deleteExpiredDeviceEmailCodes`), and the claim
 *   codes of checkouts installs opened more than seven days ago (`deleteOldDeviceCheckouts`).
 * - `tickets.sweep`, every minute on the bulk lane: expires the holds that lapsed more than a
 *   minute ago and settles those whose payment went through (`sweepHolds`), then derives again
 *   what the sessions of editions that sold in the last two minutes show (`refreshRecentSales`).
 * - `tickets.reconcile`, hourly on the bulk lane: compares every pool's `taken` and every code's
 *   `used` with what orders hold and logs `tickets.stock_mismatch` and `tickets.code_mismatch` for
 *   each that differs. It reports; it repairs nothing.
 *
 * Without SMTP no mail is sent: the mail jobs log `tickets.mail_skipped` with ids only.
 */
import {
  can,
  deleteExpiredDeviceEmailCodes,
  deleteOldDeviceCheckouts,
  orderMail,
  readMailIdentity,
  reconcileCodes,
  reconcileStock,
  refreshRecentSales,
  runAutomaticRefund,
  sweepHolds,
} from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  confirmationMail,
  disputeMail,
  holderMail,
  lookupMail,
  refundMail,
} from "../../tickets-mail.ts";
import { defineTask } from "../task.ts";

export const ticketsConfirmationTask = defineTask({
  name: "tickets.confirmation",
  scope: "org",
  payload: z.object({ orderId: z.uuid() }),
  maxAttempts: 10,
  async run(payload, ctx) {
    const { tickets, mailer } = ctx.deps;
    const found = await ctx.withOrg(async (tx) => ({
      mail: await orderMail(tx, tickets.site, payload.orderId),
      identity: await readMailIdentity(tx),
    }));
    if (!found.mail?.email || found.mail.view.state !== "paid") return;
    if (!mailer.configured) {
      ctx.log.info("tickets.mail_skipped", { kind: "confirmation", orderId: payload.orderId });
      return;
    }
    await mailer.send(confirmationMail(found.mail, found.identity));
  },
});

export const ticketsLookupTask = defineTask({
  name: "tickets.lookup",
  scope: "org",
  payload: z.object({ orderIds: z.array(z.uuid()).min(1).max(20) }),
  maxAttempts: 5,
  async run(payload, ctx) {
    const { tickets, mailer } = ctx.deps;
    const found = await ctx.withOrg(async (tx) => {
      const mails = [];
      for (const id of payload.orderIds) {
        const m = await orderMail(tx, tickets.site, id);
        if (m) mails.push(m);
      }
      return { mails, identity: await readMailIdentity(tx) };
    });
    const first = found.mails[0];
    if (!first?.email) return;
    if (!mailer.configured) {
      ctx.log.info("tickets.mail_skipped", { kind: "lookup", orderIds: payload.orderIds });
      return;
    }
    await mailer.send(
      lookupMail(
        found.mails.flatMap((m) => (m.orderUrl ? [{ code: m.code, url: m.orderUrl }] : [])),
        { email: first.email, eventName: first.eventName, locale: first.locale },
        found.identity,
      ),
    );
  },
});

export const ticketsRefundMailTask = defineTask({
  name: "tickets.refund_mail",
  scope: "org",
  payload: z.object({ refundId: z.uuid() }),
  maxAttempts: 10,
  async run(payload, ctx) {
    const { tickets, mailer } = ctx.deps;
    const found = await ctx.withOrg(async (tx) => {
      const [r] = (
        await tx.execute(sql`SELECT r.order_id, r.amount, r.currency, r.reason, r.source
          FROM order_refunds r WHERE r.id = ${payload.refundId}`)
      ).rows as {
        order_id: string;
        amount: number;
        currency: string;
        reason: string | null;
        source: string;
      }[];
      if (!r) return null;
      return {
        r,
        mail: await orderMail(tx, tickets.site, r.order_id),
        identity: await readMailIdentity(tx),
      };
    });
    if (!found?.mail?.email) return;
    if (!mailer.configured) {
      ctx.log.info("tickets.mail_skipped", { kind: "refund", refundId: payload.refundId });
      return;
    }
    await mailer.send(
      refundMail(
        {
          email: found.mail.email,
          code: found.mail.code,
          amount: found.r.amount,
          currency: found.r.currency,
          reason: found.r.reason,
          source: found.r.source,
        },
        {
          eventName: found.mail.eventName,
          locale: found.mail.locale,
          timeZone: found.mail.timeZone,
          orderUrl: found.mail.orderUrl,
          receipt: found.mail.view.refunds?.find((x) => x.id === payload.refundId),
          seller: found.mail.view.receipt?.seller,
        },
        found.identity,
      ),
    );
  },
});

export const ticketsRefundTask = defineTask({
  name: "tickets.refund",
  scope: "instance",
  payload: z.object({ orgId: z.string().min(1), refundId: z.uuid() }),
  maxAttempts: 25,
  async run(payload, ctx) {
    const done = await runAutomaticRefund(
      { ...ctx.deps.tickets.payments, db: ctx.db },
      payload.orgId,
      payload.refundId,
      async (tx, refund) => {
        await ctx.jobs.enqueue(
          ticketsRefundMailTask,
          { refundId: refund.refundId },
          { orgId: payload.orgId, tx },
        );
      },
    );
    if (done) {
      ctx.log.info("tickets.refunded", {
        orgId: payload.orgId,
        refundId: payload.refundId,
        state: done.state,
      });
    }
  },
});

export const ticketsSweepTask = defineTask({
  name: "tickets.sweep",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "* * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const r = await sweepHolds({
      ...ctx.deps.tickets.payments,
      db: ctx.db,
      log: (event, data) => ctx.log.error(event, data),
    });
    if (r.expired || r.settled) ctx.log.info("tickets.swept", { ...r });
    // What sessions show in the sessions feed follows the sales of the last two runs.
    await refreshRecentSales(ctx.db, new Date(Date.now() - 2 * 60_000));
  },
});

export const ticketsReconcileTask = defineTask({
  name: "tickets.reconcile",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "17 * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const orgs = await ctx.db.select({ id: schema.organizations.id }).from(schema.organizations);
    for (const { id } of orgs) {
      const found = await withOrg(ctx.db, id, async (tx) => ({
        stock: await reconcileStock(tx),
        codes: await reconcileCodes(tx),
      }));
      for (const m of found.stock) ctx.log.error("tickets.stock_mismatch", { orgId: id, ...m });
      for (const m of found.codes) ctx.log.error("tickets.code_mismatch", { orgId: id, ...m });
    }
  },
});

export const ticketsDisputeMailTask = defineTask({
  name: "tickets.dispute_mail",
  scope: "org",
  payload: z.object({ disputeId: z.uuid(), change: z.enum(["created", "closed"]) }),
  maxAttempts: 10,
  async run(payload, ctx) {
    const { tickets, mailer, baseUrl } = ctx.deps;
    const found = await ctx.withOrg(async (tx) => {
      const [d] = (
        await tx.execute(sql`SELECT d.order_id, d.amount, d.currency, d.status, o.org_id
          FROM order_disputes d JOIN orders o ON o.id = d.order_id
          WHERE d.id = ${payload.disputeId}`)
      ).rows as {
        order_id: string;
        amount: number;
        currency: string;
        status: string;
        org_id: string;
      }[];
      if (!d) return null;
      const members = (
        await tx.execute(sql`SELECT u.email, u.admin_locale, m.role FROM members m
          JOIN users u ON u.id = m.user_id
          WHERE m.organization_id = ${d.org_id} AND m.support_expires_at IS NULL`)
      ).rows as { email: string; admin_locale: string | null; role: string }[];
      const [org] = (await tx.execute(sql`SELECT slug FROM organizations WHERE id = ${d.org_id}`))
        .rows as { slug: string }[];
      return {
        d,
        mail: await orderMail(tx, tickets.site, d.order_id),
        identity: await readMailIdentity(tx),
        slug: org?.slug ?? "",
        // Who refunds and unblocks: the members whose role holds `orders:refund`.
        to: members.filter((m) => can({ role: m.role }, "orders:refund")),
      };
    });
    if (!found?.mail || !found.to.length) return;
    if (!mailer.configured) {
      ctx.log.info("tickets.mail_skipped", { kind: "dispute", disputeId: payload.disputeId });
      return;
    }
    const url = `${baseUrl.replace(/\/+$/, "")}/admin/o/${found.slug}/go/order/${found.d.order_id}`;
    for (const m of found.to) {
      await mailer.send(
        disputeMail(
          {
            to: [m.email],
            locale: m.admin_locale ?? "en",
            change: payload.change,
            code: found.mail.code,
            event: found.mail.eventName,
            amount: found.d.amount,
            currency: found.d.currency,
            status: found.d.status,
            url,
          },
          found.identity,
        ),
      );
    }
  },
});

export const ticketsHolderMailTask = defineTask({
  name: "tickets.holder_mail",
  scope: "org",
  yields: true,
  payload: z.object({
    sessionId: z.uuid(),
    email: z.string().min(3).max(254),
    orderIds: z.array(z.uuid()).min(1).max(100),
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(10_000),
  }),
  maxAttempts: 5,
  async run(payload, ctx) {
    const { tickets, mailer } = ctx.deps;
    const found = await ctx.withOrg(async (tx) => {
      const mails = [];
      for (const id of payload.orderIds) {
        const m = await orderMail(tx, tickets.site, id);
        // An order erased or changed meanwhile is left out.
        if (m?.email && m.email.toLowerCase() === payload.email.toLowerCase()) mails.push(m);
      }
      return { mails, identity: await readMailIdentity(tx) };
    });
    const first = found.mails[0];
    if (!first) return;
    if (!mailer.configured) {
      ctx.log.info("tickets.mail_skipped", { kind: "holders", sessionId: payload.sessionId });
      return;
    }
    await mailer.send(
      holderMail(
        {
          email: first.email!,
          subject: payload.subject,
          body: payload.body,
          locale: first.locale,
          eventName: first.eventName,
        },
        found.mails.flatMap((m) => (m.orderUrl ? [{ code: m.code, url: m.orderUrl }] : [])),
        found.identity,
      ),
    );
  },
});

export const ticketsEmailCodesCleanupTask = defineTask({
  name: "tickets.cleanup_email_codes",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "40 3 * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const orgs = await ctx.db.select({ id: schema.organizations.id }).from(schema.organizations);
    let deleted = 0;
    let checkouts = 0;
    for (const { id } of orgs) {
      deleted += await withOrg(ctx.db, id, (tx) => deleteExpiredDeviceEmailCodes(tx));
      checkouts += await withOrg(ctx.db, id, (tx) => deleteOldDeviceCheckouts(tx));
    }
    if (deleted) ctx.log.info("tickets.email_codes_cleaned", { deleted });
    if (checkouts) ctx.log.info("tickets.device_checkouts_cleaned", { deleted: checkouts });
  },
});
