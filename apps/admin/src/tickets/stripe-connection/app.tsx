/** The Stripe connection through the install's Stripe App: the offer, and the account connected. */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { PaymentAccountResource, PaymentConnection, PaymentCredentials } from "@openodeon/sdk";
import { Alert, Button } from "@openodeon/ui";
import { ExternalLink } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useAppOffer, useConnectionCheck } from "./hooks.ts";
import { CheckResult, LastCheck } from "./parts.tsx";
import { SC } from "./strings.ts";

/** An account not connected yet, on an install with a Stripe App: one button, and the key's way. */
export function AppOffer({
  account,
  heading,
  canManage,
  keyLabel,
  onUseKey,
}: {
  account: PaymentAccountResource;
  heading: RefObject<HTMLHeadingElement | null>;
  canManage: boolean;
  /** What leaves the offer: to the key's steps, or back to the key already set. */
  keyLabel: MessageDescriptor;
  onUseKey: () => void;
}) {
  const t = useT();
  const { busy, error, connect } = useAppOffer(account);
  return (
    <>
      <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold">
        {t(SC.appTitle)}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(SC.appBody, { mode: t(account.mode === "live" ? SC.modeLive : SC.modeTest) })}
      </p>
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!canManage || busy}
          aria-busy={busy}
          onClick={() => void connect()}
          data-testid="stripe-app-connect"
        >
          {busy ? t(SC.appConnecting) : t(SC.appConnect)}
          <ExternalLink aria-hidden="true" />
        </Button>
        <Button type="button" variant="ghost" onClick={onUseKey}>
          {t(keyLabel)}
        </Button>
      </div>
    </>
  );
}

/** An account connected through the Stripe App: what it reaches, its check, and the actions. */
export function AppSummary({
  account,
  c,
  heading,
  canManage,
  check,
  onChecked,
  onUseKey,
  onDisconnect,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  heading: RefObject<HTMLHeadingElement | null>;
  canManage: boolean;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection) => Promise<unknown>;
  onUseKey: () => void;
  onDisconnect: () => void;
}) {
  const t = useT();
  const { busy, error, run } = useConnectionCheck(account, onChecked);
  const row = (label: MessageDescriptor, value: ReactNode) => (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="text-sm text-muted-foreground sm:w-36 sm:shrink-0">{t(label)}</dt>
      <dd className="min-w-0 text-sm">{value}</dd>
    </div>
  );
  const revoked = check?.problems.includes("key_invalid") ?? false;
  return (
    <>
      <h3 ref={heading} tabIndex={-1} className="sr-only">
        {t(SC.title)}
      </h3>
      {!c.stripeApp ? <Alert tone="danger">{t(SC.appUnavailable)}</Alert> : null}
      <dl className="flex flex-col gap-2">
        {row(SC.appVia, t(SC.appViaValue))}
        {row(SC.appAccount, <code className="font-mono text-xs">{c.stripeAccountId ?? ""}</code>)}
        {row(SC.lastCheck, <LastCheck c={c} />)}
      </dl>
      <div aria-live="polite" className="flex flex-col gap-3" data-testid="verify-result">
        {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
        {check && !busy ? (
          revoked ? (
            <Alert tone="danger">{t(SC.appRevoked)}</Alert>
          ) : check.ok ? (
            <Alert tone="success">
              <span className="flex flex-col gap-1">
                <span>{t(SC.appCheckOk)}</span>
                <span>{t(SC.checkNext)}</span>
              </span>
            </Alert>
          ) : (
            <CheckResult result={check} mode={account.mode} />
          )
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void run()}
        >
          {busy ? t(SC.checkRunning) : t(SC.checkRun)}
        </Button>
        {canManage ? (
          <>
            <Button type="button" variant="outline" onClick={onUseKey}>
              {t(SC.appUseKey)}
            </Button>
            <Button type="button" variant="ghost" onClick={onDisconnect}>
              {t(SC.disconnect)}
            </Button>
          </>
        ) : null}
      </div>
    </>
  );
}
