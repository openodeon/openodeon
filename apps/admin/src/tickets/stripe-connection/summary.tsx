/** The Stripe connection once a restricted key is set and checked. */
import type { MessageDescriptor } from "@openodeon/i18n";
import type { PaymentAccountResource, PaymentCredentials } from "@openodeon/sdk";
import { Badge, Button } from "@openodeon/ui";
import type { ReactNode, RefObject } from "react";
import { useT } from "../../i18n/i18n.tsx";
import { LastCheck } from "./parts.tsx";
import { SC } from "./strings.ts";

/** What is set once connected and checked, and what can be done with it. */
export function Summary({
  account,
  c,
  heading,
  canManage,
  onAction,
}: {
  account: PaymentAccountResource;
  c: PaymentCredentials;
  heading: RefObject<HTMLHeadingElement | null>;
  canManage: boolean;
  onAction: (a: "check" | "key" | "webhook" | "disconnect" | "app") => void;
}) {
  const t = useT();
  const prefix = account.mode === "live" ? "rk_live_" : "rk_test_"; // i18n-ignore: Stripe's key prefixes
  const row = (label: MessageDescriptor, value: ReactNode) => (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="text-sm text-muted-foreground sm:w-36 sm:shrink-0">{t(label)}</dt>
      <dd className="min-w-0 text-sm">{value}</dd>
    </div>
  );
  return (
    <>
      <h3 ref={heading} tabIndex={-1} className="sr-only">
        {t(SC.title)}
      </h3>
      <dl className="flex flex-col gap-2">
        {row(
          SC.key,
          c.keySet ? (
            <span className="flex flex-wrap items-center gap-2">
              <code className="font-mono text-xs">{`${prefix}…${c.keyLast4 ?? ""}`}</code>
              <Badge tone={c.keyMode === "live" ? "info" : "neutral"}>
                {t(c.keyMode === "test" ? SC.modeTest : SC.modeLive)}
              </Badge>
            </span>
          ) : (
            t(SC.keyNone)
          ),
        )}
        {row(
          SC.webhook,
          c.webhook === "automatic"
            ? t(SC.webhookAuto, { id: c.webhookEndpointId ?? "" })
            : c.webhook === "manual"
              ? t(SC.webhookManual)
              : t(SC.webhookNone),
        )}
        {row(SC.lastCheck, <LastCheck c={c} />)}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => onAction("check")}>
          {t(SC.checkRun)}
        </Button>
        {canManage ? (
          <>
            <Button type="button" variant="outline" onClick={() => onAction("key")}>
              {t(SC.replaceKey)}
            </Button>
            <Button type="button" variant="outline" onClick={() => onAction("webhook")}>
              {t(SC.redoHook)}
            </Button>
            {c.stripeApp ? (
              <Button type="button" variant="outline" onClick={() => onAction("app")}>
                {t(SC.appConnect)}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={() => onAction("disconnect")}>
              {t(SC.disconnect)}
            </Button>
          </>
        ) : null}
      </div>
    </>
  );
}
