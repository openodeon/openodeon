/**
 * The library belongs to the organization, and the admin shows it inside one event: the
 * scope narrows it to the media that event uses (`GET /v1/media?usedInEvent=`, the references
 * from the event's own items, its editions', its site and its app), or shows all of it.
 *
 * It opens on everything: a file is used only once an item that names it is saved, so a library
 * narrowed by default would hide what was just uploaded for the field being filled. The choice is
 * kept for the session, for the library's page and the picker alike. Files added during the
 * session are remembered here too, and the picker lists them first in an event's scope, used yet
 * or not.
 */
import { msg } from "@openodeon/i18n";
import type { MediaResource } from "@openodeon/sdk";
import { ToggleGroup, ToggleGroupItem } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useOrg } from "../auth/session.tsx";
import { eventMediaIdsQuery } from "./queries.ts";
import { useT } from "../i18n/i18n.tsx";
import { isImage } from "./variants.ts";

export const MS = {
  scope: msg("admin.media.scope", "Show"),
  event: msg("admin.media.scope.event", "Used in this event"),
  all: msg("admin.media.scope.all", "Everything in the organization"),
  shared: msg(
    "admin.media.scope.shared",
    "The library is shared by all events of the organization.",
  ),
  noneInEvent: msg(
    "admin.media.scope.none_in_event",
    "This event uses no media yet. Show everything in the organization to pick from the whole library.",
  ),
};

export type MediaScope = "event" | "all";

const KEY = "odeon.admin.media.scope";

/** The scope chosen earlier in this session, else everything. */
export function storedScope(): MediaScope {
  try {
    return sessionStorage.getItem(KEY) === "event" ? "event" : "all";
  } catch {
    return "all";
  }
}

/** The scope of the library, kept for the session. */
export function useMediaScope(): [MediaScope, (s: MediaScope) => void] {
  const [scope, set] = useState<MediaScope>(storedScope);
  return [
    scope,
    (s) => {
      set(s);
      try {
        sessionStorage.setItem(KEY, s);
      } catch {
        // Private browsing: the choice lasts as long as the page.
      }
    },
  ];
}

/** "Used in this event" or "Everything in the organization". */
export function MediaScopeToggle({
  value,
  onChange,
  className,
}: {
  value: MediaScope;
  onChange: (s: MediaScope) => void;
  className?: string;
}) {
  const t = useT();
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as MediaScope)}
      aria-label={t(MS.scope)}
      className={className ?? "rounded-[1.125rem] bg-muted p-0.5"}
    >
      <ToggleGroupItem value="event">{t(MS.event)}</ToggleGroupItem>
      <ToggleGroupItem value="all">{t(MS.all)}</ToggleGroupItem>
    </ToggleGroup>
  );
}

/** The media an event uses, by id: what its alternative texts are owed in its languages. */
export function useEventMediaIds(eventId: string | undefined) {
  const { org } = useOrg();
  // Under the media key, so a change to the library refreshes it.
  return useQuery(eventMediaIdsQuery(org.id, eventId));
}

/**
 * The event's languages in which an image lacks alternative text, for an item the event uses.
 * An item it does not use owes it nothing in its languages: another event's poster is not missing
 * Dutch because this event speaks it. An image with no alternative text at all lacks it everywhere.
 */
export function missingAlt(
  m: Pick<MediaResource, "alt" | "contentType">,
  locales: readonly string[],
  usedInEvent: boolean,
): string[] {
  if (!isImage(m)) return [];
  const alt = (m.alt ?? {}) as Record<string, string>;
  if (!Object.values(alt).some(Boolean)) return [...locales];
  return usedInEvent ? locales.filter((l) => !alt[l]) : [];
}

// Files added during this session, newest first, by organization.
const added = new Map<string, MediaResource[]>();
const ADDED_MAX = 24;

/** Remembers a file added to the library in this session. */
export function noteAdded(orgId: string, m: MediaResource) {
  added.set(
    orgId,
    [m, ...(added.get(orgId) ?? []).filter((x) => x.id !== m.id)].slice(0, ADDED_MAX),
  );
}

/** The files added in this session, newest first. */
export function addedThisSession(orgId: string): readonly MediaResource[] {
  return added.get(orgId) ?? [];
}

/** Forgets additions that were deleted since, or all of them (tests). */
export function forgetAdded(orgId?: string, ids?: readonly string[]) {
  if (!orgId || !ids) return added.clear();
  added.set(
    orgId,
    (added.get(orgId) ?? []).filter((m) => !ids.includes(m.id)),
  );
}
