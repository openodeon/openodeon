/**
 * The state of an order's page: its query and the dialog open over it, and each action's form and
 * write.
 */
import type { OrderDetail, Ticket } from "@openodeon/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api, errorCode, OdeonApiError } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDocumentTitle } from "../../shell/page.tsx";
import { newRequestKey } from "../files.ts";
import { OR } from "../order-parts.tsx";
import { useTicketPaths } from "../paths.ts";
import { orderKeys, orderQuery, ticketKeys } from "../queries.ts";
import { useMoney, useSendsMail, useTicketSettings } from "../shared.tsx";
import type { Dialog } from "./model.ts";
import { OD } from "./strings.ts";

/** The order, the edition's ticket settings, the dialog open over the page and the way back. */
export function useOrderPage(orderId: string) {
  const t = useT();
  const { org } = useOrg();
  const paths = useTicketPaths();
  const { settings } = useTicketSettings();
  const q = useQuery(orderQuery(org.id, orderId));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const code = q.data?.order.code;
  useDocumentTitle(code ? t(OR.one, { code }) : t(OR.title));
  const back = { to: paths.orders, label: t(OR.title) };
  return { q, settings, dialog, setDialog, back };
}

/** What a write to the order makes stale: the order, its lists, reports and the codes' uses. */
function useOrderKeys() {
  const { org } = useOrg();
  return [orderKeys.all(org.id), ticketKeys.codeLists(org.id)];
}

/** A write that answers the order, closing on success. */
export function useSimpleAction({
  run,
  done,
  onClose,
}: {
  run: () => Promise<unknown>;
  done: string;
  onClose: () => void;
}) {
  const keys = useOrderKeys();
  return useWrite({ run, done, invalidates: keys, after: onClose, failure: "inline" });
}

/** Clears the order's review flag. */
export function useReviewed(order: OrderDetail) {
  const t = useT();
  const keys = useOrderKeys();
  const w = useWrite({
    run: () => api.orders.reviewed(order.order.id),
    done: t(OD.reviewedDone),
    invalidates: keys,
  });
  return w;
}

/** Unblocks the tickets of a dispute, once the latest one is won and closed. */
export function useUnblock(order: OrderDetail) {
  const t = useT();
  const keys = useOrderKeys();
  const latest = order.disputes.at(-1);
  const won = latest?.status === "won" && Boolean(latest.closedAt);
  const w = useWrite({
    run: () => api.orders.unblock(order.order.id),
    done: t(OD.unblocked),
    invalidates: keys,
  });
  return { latest, won, w };
}

/** The buyer's new address, and what goes with saving it. */
export function useEmailForm(detail: OrderDetail, onClose: () => void) {
  const t = useT();
  const keys = useOrderKeys();
  const o = detail.order;
  const [email, setEmail] = useState(o.email ?? "");
  const [revoke, setRevoke] = useState(false);
  const sendsMail = useSendsMail();
  const [resend, setResend] = useState(o.state === "paid" && sendsMail);
  const [tried, setTried] = useState(false);
  const bad = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const w = useWrite({
    run: () =>
      api.orders.updateEmail(o.id, {
        email: email.trim(),
        ...(revoke ? { revokeLinks: true } : {}),
        ...(resend && o.state === "paid" ? { resend: true } : {}),
      }),
    done: t(OD.emailSaved),
    invalidates: keys,
    after: onClose,
    failure: "inline",
  });
  return {
    email,
    setEmail,
    revoke,
    setRevoke,
    sendsMail,
    resend,
    setResend,
    tried,
    setTried,
    bad,
    w,
  };
}

/** Cancelling the order, or `ticket` of it. */
export function useCancel(detail: OrderDetail, ticket: Ticket | undefined, onClose: () => void) {
  const t = useT();
  const keys = useOrderKeys();
  const o = detail.order;
  const [release, setRelease] = useState(true);
  const w = useWrite({
    run: () =>
      ticket
        ? api.orders.cancelTicket(o.id, ticket.id, { releaseStock: release })
        : api.orders.cancel(o.id, { releaseStock: release }),
    done: t(OD.cancelled),
    invalidates: keys,
    after: onClose,
    failure: "inline",
  });
  return { release, setRelease, w };
}

/** What a refund takes and how, its amount, and why the last try failed. */
export function useRefundForm({
  detail,
  only,
  stripe,
  tickets,
  onClose,
}: {
  detail: OrderDetail;
  only?: Ticket;
  stripe: boolean;
  tickets: Ticket[];
  onClose: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const keys = useOrderKeys();
  const qc = useQueryClient();
  const o = detail.order;
  const [key, setKey] = useState(newRequestKey);
  const [scope, setScope] = useState<"all" | "chosen">(only ? "chosen" : "all");
  const [chosen, setChosen] = useState<string[]>(only ? [only.id] : tickets.map((x) => x.id));
  const [manual, setManual] = useState(!stripe);
  const [release, setRelease] = useState(true);
  const [reason, setReason] = useState("");
  const picked = scope === "all" ? tickets : tickets.filter((x) => chosen.includes(x.id));
  const amount = Math.min(
    o.refundable,
    picked.reduce((n, x) => n + x.price, 0),
  );
  const w = useWrite({
    run: () =>
      api.orders.refund(o.id, {
        requestKey: key,
        ...(scope === "chosen" ? { ticketIds: chosen } : {}),
        ...(manual ? { manual: true } : {}),
        releaseStock: release,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    done: (r) =>
      t(r.state === "succeeded" ? OD.refundDone : OD.refundPending, {
        amount: money(r.amount, r.currency),
      }),
    invalidates: keys,
    after: onClose,
    failure: (err) => {
      // A refusal is a refund of its own: trying again is another refund, with another key. A
      // lost answer keeps the key, so sending again refunds once.
      if (errorCode(err) === "refund_refused") {
        setKey(newRequestKey());
        // Its tickets are cancelled all the same: the page shows them so.
        for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
      }
    },
  });
  const code = w.error ? errorCode(w.error) : null;
  const details = w.error instanceof OdeonApiError ? w.error.details : {};
  const failure =
    code === "refund_refused"
      ? typeof details.providerCode === "string"
        ? t(OD.refundRefusedCode, { code: details.providerCode })
        : t(OD.refundRefused)
      : code === "provider_refund_unavailable"
        ? t(OD.refundUnavailable, {
            amount: money(Number(details.available ?? 0), o.currency),
          })
        : w.error
          ? errorMessage(t, w.error)
          : null;
  const nothing = picked.length === 0 || amount <= 0;
  return {
    scope,
    setScope,
    chosen,
    setChosen,
    manual,
    setManual,
    release,
    setRelease,
    reason,
    setReason,
    amount,
    w,
    failure,
    nothing,
  };
}

/** Deletes a test order, then leaves its page. */
export function useRemoveOrder(detail: OrderDetail) {
  const t = useT();
  const navigate = useNavigate();
  const paths = useTicketPaths();
  const o = detail.order;
  const { org } = useOrg();
  const qc = useQueryClient();
  const w = useWrite({
    run: () => api.orders.removeTestOrder(o.id),
    done: t(OD.removed),
    // The order is gone: its own query is dropped, not read again.
    invalidates: [orderKeys.lists(org.id), orderKeys.report(org.id, o.editionId)],
    after: async () => {
      await navigate({ to: paths.orders });
      qc.removeQueries({ queryKey: orderKeys.order(org.id, o.id) });
    },
    failure: "inline",
  });
  return w;
}
