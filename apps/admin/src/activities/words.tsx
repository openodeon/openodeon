/**
 * What the event calls its activities (`activityName`, `activityNamePlural`: "Film", "Films"):
 * under its routes, the admin's own words for them read as the event's, in the admin language
 * when the event has them in it, else in the event's first language that has them. Nouns only:
 * the sentences around them keep the admin's word.
 */
import { msg } from "@openodeon/i18n";
import type { EventResource } from "@openodeon/sdk";
import { useMemo, type ReactNode } from "react";
import { pickText } from "../content/context.tsx";
import { I18nOverride, useI18n } from "../i18n/i18n.tsx";

const SESSIONS = msg("admin.resource.sessions.many", "Sessions");

export function ActivityWords({
  event,
  locales,
  children,
}: {
  event: Pick<EventResource, "activityName" | "activityNamePlural">;
  locales: readonly string[];
  children: ReactNode;
}) {
  const parent = useI18n();
  const order = [parent.locale, parent.locale.split("-")[0]!, ...locales];
  const one = pickText(event.activityName, order);
  const many = pickText(event.activityNamePlural, order);
  // A venue calls its sessions shows: an event that calls its activities the same keeps the
  // admin's word for them, so that two screens are never named alike.
  const sessions = parent.t(SESSIONS);
  const value = useMemo(() => {
    if (!one || !many || many === sessions) return null;
    const words: Readonly<Record<string, string>> = {
      "admin.resource.activities.one": one,
      "admin.resource.activities.many": many,
    };
    return {
      ...parent,
      t: ((m, values) =>
        (typeof m !== "string" && words[m.id]) || parent.t(m, values)) as typeof parent.t,
    };
  }, [parent, one, many, sessions]);
  return value ? <I18nOverride value={value}>{children}</I18nOverride> : children;
}
