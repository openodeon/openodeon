/** Step 3 of the Stripe connection with a restricted key: the check, and what comes next. */
import type { PaymentAccountResource, PaymentConnection } from "@openodeon/sdk";
import { Alert, Button } from "@openodeon/ui";
import type { RefObject } from "react";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useCheckStep } from "./hooks.ts";
import type { Step } from "./model.ts";
import { CheckResult, StepHeading } from "./parts.tsx";
import { SC } from "./strings.ts";

export function CheckStep({
  account,
  heading,
  check,
  onChecked,
  onDone,
  onBack,
}: {
  account: PaymentAccountResource;
  heading: RefObject<HTMLHeadingElement | null>;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection) => Promise<unknown>;
  onDone: () => void;
  onBack: (step: Step) => void;
}) {
  const t = useT();
  const { busy, error, run } = useCheckStep({ account, check, onChecked });
  return (
    <>
      <StepHeading heading={heading} n={3} title={SC.checkTitle} />
      <p className="text-sm text-muted-foreground">{t(SC.checkBody)}</p>
      <div aria-live="polite" className="flex flex-col gap-3" data-testid="verify-result">
        {busy ? <p className="text-sm text-muted-foreground">{t(SC.checkRunning)}</p> : null}
        {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
        {check && !busy ? <CheckResult result={check} mode={account.mode} /> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {check?.ok ? (
          <Button type="button" onClick={onDone}>
            {t(SC.checkDone)}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={check?.ok ? "outline" : "primary"}
          disabled={busy}
          aria-busy={busy}
          onClick={() => void run()}
        >
          {busy ? t(SC.checkRunning) : t(SC.checkRun)}
        </Button>
        {check && !check.ok ? (
          <>
            <Button type="button" variant="ghost" onClick={() => onBack("key")}>
              {t(SC.backToKey)}
            </Button>
            <Button type="button" variant="ghost" onClick={() => onBack("webhook")}>
              {t(SC.backToHook)}
            </Button>
          </>
        ) : null}
      </div>
    </>
  );
}
