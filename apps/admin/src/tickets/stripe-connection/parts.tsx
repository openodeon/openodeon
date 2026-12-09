/** What the steps of the Stripe connection share: copy buttons, links, headings, a check's result. */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { PaymentAccountResource, PaymentConnection, PaymentCredentials } from "@openodeon/sdk";
import { Alert, Badge, Button, cn } from "@openodeon/ui";
import { Check, CircleAlert, Copy, ExternalLink } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { stripePermission, type Step } from "./model.ts";
import { PROBLEMS, SC } from "./strings.ts";

export function CopyButton({
  label,
  done,
  onCopy,
}: {
  label: string;
  done: boolean;
  onCopy: () => void;
}) {
  const t = useT();
  return (
    <Button type="button" size="sm" variant="outline" onClick={onCopy}>
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {done ? t(SC.copied) : label}
    </Button>
  );
}

export function StripeLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild size="sm" variant="outline" className="self-start">
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ExternalLink aria-hidden="true" />
      </a>
    </Button>
  );
}

/** The three steps, which is the current one and which are done: said in words, not by colour. */
export function Progress({ step, c }: { step: Step; c: PaymentCredentials }) {
  const t = useT();
  const items: [Step, MessageDescriptor, boolean][] = [
    ["key", SC.keyTitle, c.keySet],
    ["webhook", SC.hookTitle, c.webhook !== "none"],
    ["check", SC.checkTitle, c.lastCheck?.ok === true],
  ];
  return (
    <nav aria-label={t(SC.steps)}>
      <ol className="flex flex-col gap-2 sm:flex-row sm:gap-4">
        {items.map(([s, title, done], i) => {
          const current = s === step;
          return (
            <li
              key={s}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 text-sm",
                current ? "font-semibold text-foreground" : "text-muted-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                  current && "border-foreground",
                  done && !current && "border-success bg-success-soft text-success",
                )}
              >
                {done && !current ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span>
                {t(title)}
                <span className="sr-only">
                  {" "}
                  ({t(SC.stepOf, { n: i + 1 })}
                  {current ? `, ${t(SC.stepCurrent)}` : done ? `, ${t(SC.stepDone)}` : ""})
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function StepHeading({
  heading,
  n,
  title,
}: {
  heading: RefObject<HTMLHeadingElement | null>;
  n: number;
  title: MessageDescriptor;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-xs font-medium text-muted-foreground">{t(SC.stepOf, { n })}</p>
      <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold outline-none">
        {t(title)}
      </h3>
    </div>
  );
}

/** Says what a check found, `only` keeping some problems. */
export function Problems({
  result,
  mode,
  only,
}: {
  result: PaymentConnection;
  mode: PaymentAccountResource["mode"];
  only?: (p: string) => boolean;
}) {
  const t = useT();
  const f = useFormat();
  const list = (xs: readonly string[]) => f.list([...xs]);
  const problems = result.problems.filter((p) => !only || only(p));
  if (!problems.length) return null;
  const say = (p: (typeof problems)[number]) =>
    t(PROBLEMS[p], {
      mode: t(mode === "live" ? SC.modeLive : SC.modeTest),
      events: list(result.webhook.missingEvents),
      permissions: list(result.permissions.missing.map(stripePermission)),
    });
  return (
    <Alert tone="danger">
      {problems.length === 1 ? (
        say(problems[0]!)
      ) : (
        <ul className="flex list-disc flex-col gap-1 ps-4">
          {problems.map((p) => (
            <li key={p}>{say(p)}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

export function CheckResult({
  result,
  mode,
}: {
  result: PaymentConnection;
  mode: PaymentAccountResource["mode"];
}) {
  const t = useT();
  return (
    <>
      {result.ok ? (
        <Alert tone="success">
          <span className="flex flex-col gap-1">
            <span>{t(SC.checkOk)}</span>
            <span>{t(SC.checkNext)}</span>
          </span>
        </Alert>
      ) : (
        <Problems result={result} mode={mode} />
      )}
      {result.notes.includes("webhook_not_public") ? (
        <Alert tone="info">{t(SC.notPublic)}</Alert>
      ) : null}
      {result.notes.includes("webhook_write_unneeded") ? (
        <Alert tone="info">{t(SC.writeUnneeded)}</Alert>
      ) : null}
      {result.webhook.found && result.webhook.kind ? (
        <p className="text-xs text-muted-foreground">
          {t(SC.found, {
            kind: t(result.webhook.kind === "webhook_endpoint" ? SC.endpoint : SC.destination),
            id: result.webhook.id ?? "",
          })}
        </p>
      ) : null}
      {result.permissions.unchecked.length ? (
        <Alert tone="info">
          {t(SC.unchecked, {
            permissions: result.permissions.unchecked.map(stripePermission).join(", "),
          })}
        </Alert>
      ) : null}
    </>
  );
}

/** When the connection was last checked, and how that went. */
export function LastCheck({ c }: { c: PaymentCredentials }) {
  const t = useT();
  const f = useFormat();
  if (!c.lastCheck) return <>{t(SC.neverChecked)}</>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{f.dateTime(c.lastCheck.at)}</span>
      <Badge tone={c.lastCheck.ok ? "success" : "danger"}>
        {c.lastCheck.ok ? (
          <Check className="size-3.5" aria-hidden="true" />
        ) : (
          <CircleAlert className="size-3.5" aria-hidden="true" />
        )}
        {t(c.lastCheck.ok ? SC.passed : SC.failed)}
      </Badge>
    </span>
  );
}
