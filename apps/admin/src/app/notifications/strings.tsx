/** What the notification screens share: their state badges, names of platforms and the audience summary. */
import { msg } from "@openodeon/i18n";
import { Badge } from "@openodeon/ui";
import { Loader2 } from "lucide-react";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useFormat } from "../../i18n/format.ts";
import { AS } from "../settings/shared.tsx";
import type { Audience, Notification } from "./model.ts";

export const NS = {
  title: msg("admin.nav.app_notifications", "Notifications"),
  state: {
    draft: msg("admin.app.notifications.state.draft", "Draft"),
    scheduled: msg("admin.app.notifications.state.scheduled", "Scheduled"),
    sending: msg("admin.app.notifications.state.sending", "Sending"),
    sent: msg("admin.app.notifications.state.sent", "Sent"),
    cancelled: msg("admin.app.notifications.state.cancelled", "Cancelled"),
    failed: msg("admin.app.notifications.state.failed", "Failed"),
  },
  ios: AS.ios,
  android: AS.android,
  everyone: msg("admin.app.notifications.audience.everyone", "Everyone with notifications on"),
  favoritedOf: msg("admin.app.notifications.audience.favorited_of", "Who favorited {item}"),
  favoritedKind: {
    session: msg("admin.app.notifications.audience.favorited.session", "Who favorited a session"),
    participant: msg(
      "admin.app.notifications.audience.favorited.participant",
      "Who favorited an artist",
    ),
    activity: msg(
      "admin.app.notifications.audience.favorited.activity",
      "Who favorited an activity",
    ),
    place: msg("admin.app.notifications.audience.favorited.place", "Who favorited a place"),
    article: msg("admin.app.notifications.audience.favorited.article", "Who favorited an article"),
  },
  inLocales: msg("admin.app.notifications.audience.in_locales", "in {locales}"),
  onPlatform: msg("admin.app.notifications.audience.on_platform", "on {platform}"),
  withTopics: msg("admin.app.notifications.audience.with_topics", "following {topics}"),
  untitled: msg("admin.app.notifications.untitled", "Untitled notification"),
  phones: msg("admin.app.notifications.phones", "{count, plural, one {# phone} other {# phones}}"),
};

const TONE = {
  draft: "neutral",
  scheduled: "info",
  sending: "info",
  sent: "success",
  cancelled: "neutral",
  failed: "danger",
} as const;

export function NotificationStateBadge({ state }: { state: Notification["state"] }) {
  const t = useT();
  return (
    <Badge tone={TONE[state]} data-state={state}>
      {state === "sending" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
      {t(NS.state[state])}
    </Badge>
  );
}

/** An audience in one line: who, then each filter. */
export function useAudienceSummary() {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  return (a: Audience, itemName?: string) => {
    const parts: string[] = [];
    if (a.favorited) {
      parts.push(
        itemName ? t(NS.favoritedOf, { item: itemName }) : t(NS.favoritedKind[a.favorited.kind]),
      );
    } else parts.push(t(NS.everyone));
    if (a.locales?.length)
      parts.push(t(NS.inLocales, { locales: f.list(a.locales.map((l) => languageName(l, ui))) }));
    if (a.platforms?.length === 1)
      parts.push(t(NS.onPlatform, { platform: t(NS[a.platforms[0]!]) }));
    if (a.topics?.length) parts.push(t(NS.withTopics, { topics: f.list(a.topics) }));
    return parts.join(", ");
  };
}
