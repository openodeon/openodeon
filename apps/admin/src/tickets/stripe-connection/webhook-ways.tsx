/**
 * The two ways of the webhook step that end with a pasted signing secret: a webhook made by hand
 * in Stripe's dashboard, and the Stripe CLI forwarding the events to this machine.
 */
import type { PaymentAccountResource, PaymentCredentials } from "@openodeon/sdk";
import { Alert, Button, Field, Input } from "@openodeon/ui";
import type { ReactNode } from "react";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useCopy, useSecretForm } from "./hooks.ts";
import { stripeDashboard, stripeListenCommand } from "./model.ts";
import { CopyButton, StripeLink } from "./parts.tsx";
import { SC } from "./strings.ts";

export function ManualWebhook({
  account,
  c,
  canManage,
  onSaved,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  canManage: boolean;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
}) {
  const t = useT();
  const { copied, copy } = useCopy();
  return (
    <ol className="flex flex-col gap-4">
      {sub(
        1,
        <>
          <p className="text-sm">{t(SC.manual1)}</p>
          <StripeLink href={stripeDashboard(account.mode, "webhooks")}>
            {t(SC.manualOpen)}
          </StripeLink>
        </>,
      )}
      {sub(
        2,
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">{t(SC.manual2)}</p>
            <CopyButton
              label={t(SC.copyEvents)}
              done={copied === "events"}
              onCopy={() => void copy("events", c.webhookEvents.join("\n"))}
            />
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {c.webhookEvents.map((e) => (
              <li key={e}>
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{e}</code>
              </li>
            ))}
          </ul>
        </>,
      )}
      {sub(
        3,
        <>
          <p className="text-sm">{t(SC.manual3)}</p>
          <Field label={t(SC.address)}>
            <span className="flex flex-wrap items-center gap-2">
              <Input readOnly value={c.webhookUrl} className="min-w-0 flex-1 font-mono text-xs" />
              <CopyButton
                label={t(SC.copy)}
                done={copied === "address"}
                onCopy={() => void copy("address", c.webhookUrl)}
              />
            </span>
          </Field>
        </>,
      )}
      {sub(
        4,
        <>
          <p className="text-sm">{t(SC.manual4)}</p>
          {canManage ? <SecretForm account={account} c={c} onSaved={onSaved} /> : null}
        </>,
      )}
    </ol>
  );
}

/** A numbered sub-step of a webhook way. */
function sub(n: number, children: ReactNode) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold"
      >
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
  );
}

/** The signing secret of a webhook made by hand, or of the Stripe CLI: saved as a manual webhook. */
function SecretForm({
  account,
  c,
  onSaved,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
}) {
  const t = useT();
  const { secret, setSecret, tried, busy, error, bad, save } = useSecretForm({
    account,
    c,
    onSaved,
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field
        label={t(SC.secretField)}
        help={tried && bad ? undefined : t(SC.secretHelp)}
        error={tried && bad ? t(SC.secretBad) : undefined}
      >
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="font-mono text-xs"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
      </Field>
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      <Button type="submit" className="self-start" disabled={busy} aria-busy={busy}>
        {busy ? t(SC.saving) : t(SC.secretSave)}
      </Button>
    </form>
  );
}

/** Testing on this machine: the Stripe CLI forwards the events, its secret is pasted. */
export function LocalWebhook({
  account,
  c,
  canManage,
  onSaved,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  canManage: boolean;
  onSaved: (next: PaymentCredentials) => Promise<unknown>;
}) {
  const t = useT();
  const { copied, copy } = useCopy();
  const command = stripeListenCommand(c, account.mode);
  return (
    <ol className="flex flex-col gap-4">
      {sub(
        1,
        <>
          <p className="text-sm">{t(SC.local1)}</p>
          <Field label={t(SC.localCommand)}>
            <span className="flex flex-wrap items-center gap-2">
              <Input readOnly value={command} className="min-w-0 flex-1 font-mono text-xs" />
              <CopyButton
                label={t(SC.copy)}
                done={copied === "command"}
                onCopy={() => void copy("command", command)}
              />
            </span>
          </Field>
        </>,
      )}
      {sub(
        2,
        <>
          <p className="text-sm">{t(SC.local2)}</p>
          {canManage ? <SecretForm account={account} c={c} onSaved={onSaved} /> : null}
          <p className="text-sm text-muted-foreground">{t(SC.localNote)}</p>
        </>,
      )}
    </ol>
  );
}
