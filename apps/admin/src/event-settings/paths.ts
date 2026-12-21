/** The event's settings: their name, and their paths under `/admin`. */
import { msg } from "@openodeon/i18n";

export const ES = {
  title: msg("admin.events.settings", "Event settings"),
};

/** The settings screen, and what the pages of the types of activity are under. */
export const eventSettingsPaths = (org: string, event: string) => ({
  settings: `/o/${org}/e/${event}/settings`,
  activities: `/o/${org}/e/${event}/settings/activities`,
});
