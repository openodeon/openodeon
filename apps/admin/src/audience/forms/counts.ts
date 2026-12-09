/**
 * How many submissions each form of an event holds, for roles that read them (`forms:read`): one
 * query, shared by the forms list, a form's screen, the inbox and the sidebar's mark and count of
 * what waits. Marking, deleting or restoring a submission invalidates it by its key.
 */
import type { FormSubmissionCounts } from "@openodeon/sdk";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { submissionKeys } from "./queries.ts";

export type FormCounts = ReadonlyMap<string, FormSubmissionCounts["items"][number]>;

/** The counts of an event's forms, by form id. Read again when the window gets the focus back. */
export const submissionCountsQuery = (orgId: string, eventId: string) => ({
  queryKey: submissionKeys.countsOf(orgId, eventId),
  staleTime: 30_000,
  refetchOnWindowFocus: true,
  queryFn: async (): Promise<FormCounts> => {
    const { items } = await api.formSubmissions.counts({ event: eventId });
    return new Map(items.map((c) => [c.formId, c]));
  },
});

/** How many submissions wait to be handled across the forms. */
export function waitingOf(counts: FormCounts | undefined): number {
  let n = 0;
  for (const c of counts?.values() ?? []) n += c.open;
  return n;
}

/**
 * The counts of the forms of the event on screen. `fresh` reads them again when the screen opens,
 * for a decision that a count from a moment ago would get wrong.
 */
export function useSubmissionCounts({ enabled = true, fresh = false } = {}) {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useQuery({
    ...submissionCountsQuery(org.id, ctx.event.id),
    enabled,
    ...(fresh ? { refetchOnMount: "always" as const } : {}),
  });
}
