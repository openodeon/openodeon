/**
 * The state of the Stripe connection: the flow's own (which step shows, the last check, coming
 * back from Stripe) and each step's form and calls.
 */
import { webhookAddressProblem, type WebhookSetup } from "@openodeon/schema";
import type { PaymentAccountResource, PaymentConnection, PaymentCredentials } from "@openodeon/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, errorCode, OdeonApiError } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { contentKeys } from "../../content/queries.ts";
import { credentialsQuery, ticketKeys } from "../queries.ts";
import { keyChecklist, stepOf, takeReturn, type Step, type View } from "./model.ts";
import { KEY_PROBLEMS } from "./strings.ts";

/** Copies text, saying so for two seconds by the key it was copied under. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((k) => (k === key ? null : k)), 2000);
    } catch {
      // The text is on the page: the person selects it.
    }
  };
  return { copied, copy };
}

/** The flow of `account`'s connection: its credentials, the view they give, and what moves it. */
export function useStripeConnection(account: PaymentAccountResource) {
  const { org, can } = useOrg();
  const qc = useQueryClient();
  const creds = useQuery(credentialsQuery(org.id, account.id));
  const [opened, setOpened] = useState<Step | null>(null);
  const [check, setCheck] = useState<PaymentConnection | null>(null);
  const [preferAuto, setPreferAuto] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);
  const [useKey, setUseKey] = useState(false);
  // An account connected with a key moving to the Stripe App.
  const [offering, setOffering] = useState(false);
  const [returned, setReturned] = useState(takeReturn);
  const canManage = can("credentials:manage");
  const heading = useRef<HTMLHeadingElement>(null);
  const c = creds.data;
  const view: View | null = !c
    ? null
    : opened
      ? opened
      : c.connection === "app"
        ? "app"
        : c.stripeApp && (offering || (c.connection === "none" && !useKey))
          ? "offer"
          : stepOf(c);
  // A new step takes the focus, never the first one shown on arriving.
  const shown = useRef<View | null>(null);
  useEffect(() => {
    if (view && shown.current && shown.current !== view) heading.current?.focus();
    if (view) shown.current = view;
  }, [view]);

  const refresh = (next?: PaymentCredentials) => {
    if (next) qc.setQueryData(ticketKeys.credentials(org.id, account.id), next);
    return Promise.all([
      qc.invalidateQueries({ queryKey: ticketKeys.credentials(org.id, account.id) }),
      qc.invalidateQueries({ queryKey: ticketKeys.paymentAccount(org.id, account.id) }),
      qc.invalidateQueries({ queryKey: ticketKeys.paymentAccounts(org.id) }),
      qc.invalidateQueries({ queryKey: contentKeys.lookupsOf(org.id, "paymentAccount") }),
    ]);
  };
  const go = (next: Step | null) => {
    setReturned(null);
    setOpened(next);
  };
  const disconnect = async () => {
    await api.paymentAccounts.deleteCredentials(account.id);
    setCheck(null);
    setOpened(null);
    setReturned(null);
    setDisconnecting(false);
    await refresh();
  };
  return {
    creds,
    c,
    view,
    heading,
    canManage,
    check,
    setCheck,
    preferAuto,
    setPreferAuto,
    disconnecting,
    setDisconnecting,
    setUseKey,
    setOffering,
    returned,
    setReturned,
    refresh,
    go,
    disconnect,
  };
}

/** The key's field of step 1: saving it, then checking it. */
export function useKeyStep({
  account,
  preferAuto,
  check,
  onChecked,
  onSaved,
  onNext,
}: {
  account: PaymentAccountResource;
  preferAuto: boolean;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection | null) => Promise<unknown>;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
  onNext: () => void;
}) {
  const [key, setKey] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const prefix = account.mode === "live" ? "rk_live_" : "rk_test_"; // i18n-ignore: Stripe's key prefixes
  const bad = !key.trim().startsWith(prefix);
  const list = keyChecklist(preferAuto ? "automatic" : "manual");
  const keyProblems = check?.problems.filter((p) => KEY_PROBLEMS.has(p)) ?? [];
  const run = async (save: boolean) => {
    setTried(true);
    if (save && bad) return;
    setBusy(true);
    setError(null);
    await onChecked(null);
    try {
      if (save) {
        await onSaved(
          await api.paymentAccounts.putCredentials(account.id, { restrictedKey: key.trim() }),
        );
        setKey("");
        setTried(false);
      }
      const r = await api.paymentAccounts.verify(account.id);
      await onChecked(r);
      if (save && !r.problems.some((p) => KEY_PROBLEMS.has(p))) onNext();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { key, setKey, tried, busy, error, prefix, bad, list, keyProblems, run };
}

/** The way of the webhook chosen in step 2, and the calls of the automatic one. */
export function useWebhookStep({
  account,
  c,
  preferAuto,
  check,
  onChecked,
  onSaved,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  preferAuto: boolean;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection | null) => void;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
}) {
  // Stripe cannot send to this address: openodeon cannot create the webhook, and testing on this
  // machine goes through the Stripe CLI.
  const unreachable = webhookAddressProblem(c.webhookUrl, account.mode);
  const [choice, setChoice] = useState<WebhookSetup | "local">(
    unreachable && c.webhook !== "automatic"
      ? "local"
      : c.webhook === "manual" || (!preferAuto && c.webhook === "none")
        ? "manual"
        : "automatic",
  );
  const [busy, setBusy] = useState<"auto" | "check" | "manual" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const noWrite =
    check?.permissions.webhookWrite === false ||
    (error instanceof OdeonApiError &&
      errorCode(error) === "webhook_permission_missing" &&
      error.details.permission === "webhook_endpoints_write");
  const recheck = async () => {
    setBusy("check");
    setError(null);
    try {
      onChecked(await api.paymentAccounts.verify(account.id));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const auto = async () => {
    setBusy("auto");
    setError(null);
    try {
      await onSaved(await api.paymentAccounts.setupWebhook(account.id));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  return { unreachable, choice, setChoice, busy, error, setError, noWrite, recheck, auto };
}

/** The field of a webhook's signing secret, and saving it. */
export function useSecretForm({
  account,
  c,
  onSaved,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
}) {
  const [secret, setSecret] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bad = !secret.trim().startsWith("whsec_"); // i18n-ignore: Stripe's prefix
  const save = async () => {
    setTried(true);
    if (bad) return;
    setBusy(true);
    setError(null);
    try {
      // The webhook openodeon made goes first: its endpoint is deleted in Stripe.
      if (c.webhook === "automatic") await api.paymentAccounts.deleteWebhook(account.id);
      await onSaved(
        await api.paymentAccounts.putCredentials(account.id, { webhookSecret: secret.trim() }),
      );
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { secret, setSecret, tried, busy, error, bad, save };
}

/** Runs the check of the connection, giving its result to `onChecked`. */
export function useConnectionCheck(
  account: PaymentAccountResource,
  onChecked: (r: PaymentConnection) => Promise<unknown>,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onChecked(await api.paymentAccounts.verify(account.id));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** The check of step 3, which runs once on arriving unless a result is already there. */
export function useCheckStep({
  account,
  check,
  onChecked,
}: {
  account: PaymentAccountResource;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection) => Promise<unknown>;
}) {
  const { busy, error, run } = useConnectionCheck(account, onChecked);
  // Arriving here runs the check once.
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current || check) return;
    ran.current = true;
    void run();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, on arriving
  }, []);
  return { busy, error, run };
}

/** The Stripe App's button: asks the server where to send the person, and goes there. */
export function useAppOffer(account: PaymentAccountResource) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.paymentAccounts.startStripeApp(account.id);
      // Stripe's page, then back to this screen: the button stays busy until the page leaves.
      window.location.assign(url);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return { busy, error, connect };
}
