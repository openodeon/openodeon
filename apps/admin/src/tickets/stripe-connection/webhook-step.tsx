/** Step 2 of the Stripe connection with a restricted key: the webhook, one of its ways. */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { WebhookSetup } from "@openodeon/schema";
import type { PaymentAccountResource, PaymentConnection, PaymentCredentials } from "@openodeon/sdk";
import { Alert, Badge, Button, cn } from "@openodeon/ui";
import type { RefObject } from "react";
import { OdeonApiError } from "../../api/client.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useT, type T as Translate } from "../../i18n/i18n.tsx";
import { useWebhookStep } from "./hooks.ts";
import { StepHeading } from "./parts.tsx";
import { SC } from "./strings.ts";
import { LocalWebhook, ManualWebhook } from "./webhook-ways.tsx";

export function WebhookStep({
  account,
  c,
  heading,
  canManage,
  preferAuto,
  check,
  onChecked,
  onSaved,
  onBack,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  heading: RefObject<HTMLHeadingElement | null>;
  canManage: boolean;
  preferAuto: boolean;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection | null) => void;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
  onBack: () => void;
}) {
  const t = useT();
  const { unreachable, choice, setChoice, busy, error, setError, noWrite, recheck, auto } =
    useWebhookStep({ account, c, preferAuto, check, onChecked, onSaved });
  const option = (
    value: WebhookSetup | "local",
    label: MessageDescriptor,
    help: MessageDescriptor,
  ) => (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-md border p-3",
        choice === value && "border-foreground",
      )}
    >
      <input
        type="radio"
        name="stripe-webhook"
        value={value}
        checked={choice === value}
        onChange={() => {
          setChoice(value);
          setError(null);
        }}
        className="mt-1"
      />
      <span className="flex flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {t(label)}
          {value === "automatic" && !unreachable ? (
            <Badge tone="info">{t(SC.recommended)}</Badge>
          ) : null}
        </span>
        <span className="text-sm text-muted-foreground">{t(help)}</span>
      </span>
    </label>
  );
  return (
    <>
      <StepHeading heading={heading} n={2} title={SC.hookTitle} />
      <p className="text-sm text-muted-foreground">{t(SC.hookBody)}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">{t(SC.hookChoice)}</legend>
        {option("automatic", SC.autoLabel, SC.autoHelp)}
        {option("manual", SC.manualLabel, SC.manualHelp)}
        {unreachable ? option("local", SC.localLabel, SC.localHelp) : null}
      </fieldset>
      {choice === "automatic" ? (
        <div className="flex flex-col gap-3" aria-live="polite">
          {unreachable ? (
            <Alert tone="warning">
              <span id="stripe-auto-unreachable">
                {t(unreachable === "local" ? SC.autoLocal : SC.autoHttpLive, { url: c.webhookUrl })}
              </span>
            </Alert>
          ) : noWrite ? (
            <Alert tone="warning">
              <span className="flex flex-col gap-2">
                <span>{t(SC.noWrite)}</span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void recheck()}
                  >
                    {busy === "check" ? t(SC.checking) : t(SC.addedIt)}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setChoice("manual")}
                  >
                    {t(SC.useManual)}
                  </Button>
                </span>
              </span>
            </Alert>
          ) : error ? (
            <Alert tone="danger">{webhookErrorMessage(t, error)}</Alert>
          ) : null}
          {canManage ? (
            <Button
              type="button"
              className="self-start"
              disabled={busy !== null || unreachable !== null}
              aria-busy={busy === "auto"}
              aria-describedby={unreachable ? "stripe-auto-unreachable" : undefined}
              onClick={() => void auto()}
            >
              {busy === "auto" ? t(SC.autoRunning) : t(SC.autoRun)}
            </Button>
          ) : null}
        </div>
      ) : choice === "local" ? (
        <LocalWebhook account={account} c={c} canManage={canManage} onSaved={onSaved} />
      ) : (
        <ManualWebhook account={account} c={c} canManage={canManage} onSaved={onSaved} />
      )}
      <Button type="button" variant="ghost" className="self-start" onClick={onBack}>
        {t(SC.backToKey)}
      </Button>
    </>
  );
}

/** A refusal of the automatic webhook, with what Stripe said when it said something. */
function webhookErrorMessage(t: Translate, error: unknown): string {
  if (error instanceof OdeonApiError) {
    const d = error.details;
    if (error.code === "webhook_exists") {
      return t(SC.exists, { id: typeof d.endpointId === "string" ? d.endpointId : "" });
    }
    if (error.code === "webhook_refused") {
      return typeof d.providerMessage === "string"
        ? t(SC.refused, { message: d.providerMessage })
        : t(SC.refusedNoMessage);
    }
  }
  return errorMessage(t, error);
}
