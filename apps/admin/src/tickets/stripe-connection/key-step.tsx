/** Step 1 of the Stripe connection with a restricted key: the permissions to set, and the key. */
import type { PaymentAccountResource, PaymentConnection, PaymentCredentials } from "@openodeon/sdk";
import { Alert, Button, Field, Input, Switch } from "@openodeon/ui";
import { Check } from "lucide-react";
import type { RefObject } from "react";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useCopy, useKeyStep } from "./hooks.ts";
import { stripeDashboard, stripePermission } from "./model.ts";
import { CopyButton, Problems, StepHeading, StripeLink } from "./parts.tsx";
import { KEY_PROBLEMS, SC } from "./strings.ts";

export function KeyStep({
  account,
  c,
  heading,
  canManage,
  preferAuto,
  setPreferAuto,
  check,
  onChecked,
  onSaved,
  onNext,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  heading: RefObject<HTMLHeadingElement | null>;
  canManage: boolean;
  preferAuto: boolean;
  setPreferAuto: (v: boolean) => void;
  check: PaymentConnection | null;
  onChecked: (r: PaymentConnection | null) => Promise<unknown>;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
  onNext: () => void;
}) {
  const t = useT();
  const { copied, copy } = useCopy();
  const { key, setKey, tried, busy, error, prefix, bad, list, keyProblems, run } = useKeyStep({
    account,
    preferAuto,
    check,
    onChecked,
    onSaved,
    onNext,
  });
  return (
    <>
      <StepHeading heading={heading} n={1} title={SC.keyTitle} />
      <p className="text-sm text-muted-foreground">{t(SC.keyBody)}</p>
      <StripeLink href={stripeDashboard(account.mode, "apikeys")}>{t(SC.keyOpen)}</StripeLink>
      <p className="text-sm text-muted-foreground">
        {t(SC.keyModeHint, {
          mode: t(account.mode === "live" ? SC.modeLive : SC.modeTest),
          prefix,
        })}
      </p>
      <div className="flex items-start gap-3">
        <Switch
          checked={preferAuto}
          onCheckedChange={setPreferAuto}
          aria-labelledby="stripe-auto-label"
          aria-describedby="stripe-auto-help"
        />
        <span className="flex flex-col gap-0.5">
          <span id="stripe-auto-label" className="text-sm font-medium">
            {t(SC.keyAuto)}
          </span>
          <span id="stripe-auto-help" className="text-sm text-muted-foreground">
            {t(SC.keyAutoHelp)}
          </span>
        </span>
      </div>
      <div className="flex flex-col gap-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium" id="stripe-permissions">
            {t(SC.permissions)}
          </p>
          <CopyButton
            label={t(SC.copyList)}
            done={copied === "list"}
            onCopy={() => void copy("list", list.join("\n"))}
          />
        </div>
        <ul aria-labelledby="stripe-permissions" className="flex flex-col gap-1">
          {list.map((p) => (
            <li key={p} className="flex items-center gap-2 text-sm">
              <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <code className="font-mono text-xs">{p}</code>
            </li>
          ))}
        </ul>
      </div>
      {canManage ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(true);
          }}
        >
          {c.keySet && c.keyLast4 ? (
            <p className="text-sm text-muted-foreground">
              {t(SC.keyStored, { last4: c.keyLast4 })}
            </p>
          ) : null}
          <Field
            label={t(SC.keyField)}
            help={tried && bad ? undefined : t(SC.keyFieldHelp, { prefix })}
            error={tried && bad ? t(SC.keyBad, { prefix }) : undefined}
          >
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy} aria-busy={busy}>
              {busy ? t(SC.keySaving) : t(SC.keySave)}
            </Button>
            {c.keySet ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void run(false)}
              >
                {t(SC.keyRecheck)}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      <div aria-live="polite" className="flex flex-col gap-3">
        {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
        {check && keyProblems.length ? (
          <Problems result={check} mode={account.mode} only={(p) => KEY_PROBLEMS.has(p)} />
        ) : null}
        {check && !keyProblems.length ? <Alert tone="success">{t(SC.keyGood)}</Alert> : null}
        {check?.permissions.unchecked.length ? (
          <Alert tone="info">
            {t(SC.unchecked, {
              permissions: check.permissions.unchecked.map(stripePermission).join(", "),
            })}
          </Alert>
        ) : null}
      </div>
      {c.keySet && !keyProblems.length ? (
        <Button type="button" className="self-start" onClick={onNext}>
          {t(SC.keyNext)}
        </Button>
      ) : null}
    </>
  );
}
