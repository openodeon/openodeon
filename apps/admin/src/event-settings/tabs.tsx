/**
 * The tabs of the event's settings: the event's own fields, its activities (what it calls them,
 * their types), a venue's time (the settings of its one edition) and its domains, each a
 * route of its own. A domain serves the event's website and its app links, so domains belong
 * to the event and not to the website. The Domains tab shows to roles with `settings:manage`; the
 * route still explains itself to the others.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { cn } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { useOrg } from "../auth/session.tsx";
import { isVenue, useEventCtx } from "../content/context.tsx";
import { useT } from "../i18n/i18n.tsx";

export const ES = {
  title: msg("admin.events.settings", "Event settings"),
  tabs: msg("admin.events.settings.tabs", "Event settings"),
  tabGeneral: msg("admin.events.settings.tab.general", "General"),
  tabDomains: msg("admin.events.settings.tab.domains", "Domains"),
  tabActivities: msg("admin.events.settings.tab.activities", "Activities"),
  tabEdition: msg("admin.events.settings.tab.edition", "Time"),
};

export type EventSettingsTab = "general" | "activities" | "edition" | "domains";

/** The event's settings paths under `/admin`. */
export const eventSettingsPaths = (org: string, event: string) => ({
  general: `/o/${org}/e/${event}/settings`,
  activities: `/o/${org}/e/${event}/settings/activities`,
  edition: `/o/${org}/e/${event}/settings/edition`,
  domains: `/o/${org}/e/${event}/settings/domains`,
});

export function EventSettingsTabs({ current }: { current: EventSettingsTab }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = eventSettingsPaths(org.slug, ctx.event.slug);
  const tabs: { id: EventSettingsTab; label: MessageDescriptor; to: string }[] = [
    { id: "general", label: ES.tabGeneral, to: paths.general },
    { id: "activities", label: ES.tabActivities, to: paths.activities },
    ...(isVenue(ctx.event)
      ? [{ id: "edition" as const, label: ES.tabEdition, to: paths.edition }]
      : []),
    ...(can("settings:manage") || current === "domains"
      ? [{ id: "domains" as const, label: ES.tabDomains, to: paths.domains }]
      : []),
  ];
  return (
    <nav aria-label={t(ES.tabs)} className="mb-5 border-b">
      <ul className="-mb-px flex flex-wrap gap-1">
        {tabs.map((tab) => (
          <li key={tab.id}>
            <Link
              to={tab.to}
              aria-current={tab.id === current ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center border-b-2 px-3 text-sm font-medium transition-colors",
                tab.id === current
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              {t(tab.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
