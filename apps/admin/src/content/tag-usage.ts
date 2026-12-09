/**
 * Which tags the items of one kind already carry. Tag groups are the organizer's own (a slug per
 * group) and nothing says which kind of item a group is for, so a form learns it from use: the
 * groups its kind of item is tagged with come first, the others stay one click away.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useOrg } from "../auth/session.tsx";
import { listAll, useOptionalEventCtx } from "./context.tsx";
import { contentKeys } from "./queries.ts";
import { hasTags, ownerParams, resourceApi, RESOURCES } from "./resources.ts";

/** The ids of the tags used by items of `entityName` in this event or edition; null when unknown. */
export function useTagsInUse(entityName: string | null): Set<string> | null {
  const { org } = useOrg();
  const ctx = useOptionalEventCtx();
  const r = RESOURCES.find((x) => x.entity.name === entityName && hasTags(x));
  const eventId = ctx?.event.id;
  const editionId = ctx?.edition?.id;
  const scopeId = r?.scope === "edition" ? editionId : r?.scope === "event" ? eventId : org.id;
  const enabled = Boolean(r && eventId && (r.scope !== "edition" || editionId));
  const q = useQuery({
    // Under the list's key: saving an item of this kind refreshes it.
    queryKey: contentKeys.tagsInUse(org.id, r?.key, scopeId),
    queryFn: () =>
      listAll(
        resourceApi(r!.group).list,
        ownerParams(r!, { eventId: eventId!, editionId: editionId ?? "" }),
      ),
    enabled,
    staleTime: 60_000,
  });
  return useMemo(
    () =>
      q.data ? new Set(q.data.flatMap((i) => (i.tagIds as string[] | undefined) ?? [])) : null,
    [q.data],
  );
}
