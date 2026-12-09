/**
 * A payment account's connection to Stripe.
 *
 * On an install with a Stripe App for the account's mode (`stripeApp` of the credentials), an
 * account not connected yet is offered one button: it sends the person to Stripe to install the
 * app on their account, and Stripe sends them back here connected (`?stripe=connected`, or why
 * not). An account connected with a key has the same button among its actions. Such an account shows the Stripe account it reaches and its last check, and can be
 * checked, moved to a restricted key or disconnected. The restricted key stays one click away.
 *
 * With a restricted key it is a guided flow: one step at a time, each saved before the next, so a
 * person who leaves comes back to where they were.
 *
 * 1. Create a restricted key in Stripe's dashboard (the permissions to tick, copyable), paste it:
 *    it is saved alone and checked at once (its mode, its permissions), problems shown in place.
 * 2. The webhook, one of two ways: openodeon creates it with the key (recommended; the key then
 *    holds Webhook Endpoints: Write), or the person creates it in Stripe and pastes its signing
 *    secret. On an install Stripe cannot reach (`webhookAddressProblem`: a local or private
 *    address, or `http` on a live account) the first is refused before it is tried, and a third
 *    way shows, testing on this machine: the Stripe CLI forwards the events (`stripe listen`) and
 *    the secret it prints is pasted as for the second.
 * 3. The check, and what comes next.
 *
 * Once connected and checked: what is set (the key's mode, how the webhook was made, the last
 * check) and the actions: check again, replace the key, redo the webhook, disconnect. The step
 * comes from the server's state (`keySet`, `webhook`, `lastCheck`); an action opens a step over
 * it. The key and the secret are written with `credentials:manage` (owners and admins) and never
 * read back; anyone with `tickets:write` sees the state and runs the check, which does not wait
 * for a signed delivery from Stripe, so it does not prove the signing secret: that is not built.
 */
import type { PaymentAccountResource, PaymentCredentials } from "@openodeon/sdk";
import { Alert, Button, ConfirmDialog } from "@openodeon/ui";
import { codeMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError } from "../shell/page.tsx";
import { ConnectedBadge } from "./settings.tsx";
import { AppOffer, AppSummary } from "./stripe-connection/app.tsx";
import { CheckStep } from "./stripe-connection/check-step.tsx";
import { useStripeConnection } from "./stripe-connection/hooks.ts";
import { KeyStep } from "./stripe-connection/key-step.tsx";
import type { Step, View } from "./stripe-connection/model.ts";
import { Progress } from "./stripe-connection/parts.tsx";
import { SC } from "./stripe-connection/strings.ts";
import { Summary } from "./stripe-connection/summary.tsx";
import { WebhookStep } from "./stripe-connection/webhook-step.tsx";

type Flow = ReturnType<typeof useStripeConnection>;

/** The connection of `account`, for whoever holds `tickets:write`. */
export function StripeConnection({ account }: { account: PaymentAccountResource }) {
  const t = useT();
  const flow = useStripeConnection(account);
  const { creds, c, view, canManage, returned, disconnecting, setDisconnecting } = flow;
  const { setUseKey, setOffering, go } = flow;

  if (creds.isLoading) return <Loading shape="form" />;
  if (creds.error || !c) {
    return <LoadError error={creds.error} retry={() => void creds.refetch()} />;
  }
  const mode = t(account.mode === "live" ? SC.modeLive : SC.modeTest);
  const step: Step | null = view === "summary" || view === "offer" || view === "app" ? null : view;

  return (
    <section
      aria-labelledby="stripe-heading"
      className="flex w-full max-w-3xl flex-col gap-5 rounded-lg border bg-surface p-4 sm:p-6"
      data-testid="stripe-connection"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="stripe-heading" className="text-base font-semibold">
            {t(SC.title)}
          </h2>
          {step ? <p className="text-sm text-muted-foreground">{t(SC.intro, { mode })}</p> : null}
        </div>
        <ConnectedBadge account={{ connected: c.connected }} />
      </div>
      {!canManage ? <Alert tone="info">{t(SC.ownersOnly)}</Alert> : null}
      {returned ? (
        <Alert
          tone={returned === "connected" ? "success" : returned === "cancelled" ? "info" : "danger"}
          data-testid="stripe-returned"
        >
          {returned === "connected"
            ? t(SC.returnedConnected)
            : returned === "cancelled"
              ? t(SC.returnedCancelled)
              : codeMessage(t, returned)}
        </Alert>
      ) : null}
      {step ? <Progress step={step} c={c} /> : null}
      {step && c.stripeApp ? (
        // From any step of the key's way: to the Stripe App, or back to its connection.
        <Button
          type="button"
          variant={c.connection === "key" ? "outline" : "ghost"}
          size="sm"
          className="self-start"
          onClick={() => {
            setUseKey(false);
            setOffering(c.connection === "key");
            go(null);
          }}
        >
          {t(
            c.connection === "none"
              ? SC.appBack
              : c.connection === "key"
                ? SC.appConnect
                : SC.appKeep,
          )}
        </Button>
      ) : null}
      <div className="flex flex-col gap-4" data-testid={`stripe-step-${view}`}>
        <ConnectionView account={account} c={c} view={view} flow={flow} />
      </div>
      <ConfirmDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        title={t(SC.disconnectTitle)}
        description={t(c.connection === "app" ? SC.appDisconnectBody : SC.disconnectBody)}
        confirmLabel={t(SC.disconnect)}
        cancelLabel={t(SC.cancel)}
        destructive
        onConfirm={flow.disconnect}
      />
    </section>
  );
}

/** What the flow shows now: the Stripe App's offer or connection, a step of the key's way, or what is set. */
function ConnectionView({
  account,
  c,
  view,
  flow,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  view: View | null;
  flow: Flow;
}) {
  const { heading, canManage, check, setCheck, preferAuto, setPreferAuto } = flow;
  const { setDisconnecting, setUseKey, setOffering, setReturned, refresh, go } = flow;
  return view === "offer" ? (
    <AppOffer
      account={account}
      heading={heading}
      canManage={canManage}
      keyLabel={c.connection === "key" ? SC.appKeep : SC.appUseKey}
      onUseKey={() => {
        setReturned(null);
        setOffering(false);
        setUseKey(true);
      }}
    />
  ) : view === "app" ? (
    <AppSummary
      account={account}
      c={c}
      heading={heading}
      canManage={canManage}
      check={check}
      onChecked={async (r) => {
        setReturned(null);
        setCheck(r);
        await refresh();
      }}
      onUseKey={() => {
        setCheck(null);
        go("key");
      }}
      onDisconnect={() => setDisconnecting(true)}
    />
  ) : view === "key" ? (
    <KeyStep
      account={account}
      c={c}
      heading={heading}
      canManage={canManage}
      preferAuto={preferAuto}
      setPreferAuto={setPreferAuto}
      check={check}
      onChecked={async (r) => {
        setCheck(r);
        if (r) await refresh();
      }}
      onSaved={async (next) => {
        // The key step stays open while its check runs.
        go("key");
        await refresh(next);
      }}
      onNext={() => go(null)}
    />
  ) : view === "webhook" ? (
    <WebhookStep
      account={account}
      c={c}
      heading={heading}
      canManage={canManage}
      preferAuto={preferAuto}
      check={check}
      onChecked={setCheck}
      onSaved={async (next) => {
        await refresh(next);
        setCheck(null);
        go("check");
      }}
      onBack={() => go("key")}
    />
  ) : view === "check" ? (
    <CheckStep
      account={account}
      heading={heading}
      check={check}
      onChecked={async (r) => {
        setCheck(r);
        // Its result stays in view once the check is recorded.
        go("check");
        await refresh();
      }}
      onDone={() => go(null)}
      onBack={go}
    />
  ) : (
    <Summary
      account={account}
      c={c}
      heading={heading}
      canManage={canManage}
      onAction={(a) => {
        if (a === "disconnect") setDisconnecting(true);
        else if (a === "app") setOffering(true);
        else {
          setCheck(null);
          go(a);
        }
      }}
    />
  );
}
