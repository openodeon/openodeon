/**
 * What the app's settings screens share: their tabs (identity, store accounts, push, usage
 * statistics), each a route of its own, and the notice for a role that may not see credentials.
 */
import { msg } from "@openodeon/i18n";
import { Alert, cn } from "@openodeon/ui";
import { useId, type ReactNode } from "react";
import { useT } from "../../i18n/i18n.tsx";
import { ScreenTabs } from "../../shell/page.tsx";
import { useAppPaths } from "../shell/paths.ts";

export const AS = {
  title: msg("admin.nav.app_settings", "Settings"),
  tabs: msg("admin.app.settings.tabs", "App settings"),
  tabIdentity: msg("admin.app.settings.tab.identity", "Identity"),
  tabStore: msg("admin.app.settings.tab.store", "Store accounts"),
  tabPush: msg("admin.app.settings.tab.push", "Push"),
  tabStatistics: msg("admin.app.settings.tab.statistics", "Usage statistics"),
  forbiddenTitle: msg(
    "admin.app.settings.forbidden.title",
    "Credentials are managed by the organization's admins",
  ),
  forbidden: msg(
    "admin.app.settings.forbidden",
    "Store and push credentials act in the organizer's own Apple and Google accounts, so only owners and admins of the organization can see and change them.",
  ),
  ios: msg("admin.app.settings.platform.ios", "iOS"),
  android: msg("admin.app.settings.platform.android", "Android"),
};

export type SettingsTab = "identity" | "store" | "push" | "statistics";

export function AppSettingsTabs({ current }: { current: SettingsTab }) {
  const t = useT();
  const paths = useAppPaths();
  const tabs: { id: SettingsTab; label: string; to: string }[] = [
    { id: "identity", label: t(AS.tabIdentity), to: paths.settings },
    { id: "store", label: t(AS.tabStore), to: paths.storeSettings },
    { id: "push", label: t(AS.tabPush), to: paths.pushSettings },
    { id: "statistics", label: t(AS.tabStatistics), to: paths.statisticsSettings },
  ];
  return <ScreenTabs label={t(AS.tabs)} current={current} tabs={tabs} className="mb-5 border-b" />;
}

/** A block of related fields or facts with its own heading. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  testId,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className={cn("flex flex-col gap-5 rounded-lg border bg-surface p-4 sm:p-6", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2 id={id} className="text-base leading-tight font-semibold">
            {title}
          </h2>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Said instead of the credentials to a role without `credentials:manage`. */
export function CredentialsForbidden() {
  const t = useT();
  return (
    <Alert tone="info" title={t(AS.forbiddenTitle)}>
      {t(AS.forbidden)}
    </Alert>
  );
}
