/**
 * Where the live website answers, for links to it from anywhere in the admin: a share-preview
 * link named it, or the event's domains do (read by a role that may manage settings).
 */
import { useQuery } from "@tanstack/react-query";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { siteOriginQuery } from "../queries.ts";

/** Where the live website answers: a preview link named it, or the event's domains do. */
export function useSiteOrigin(): string | null {
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const cached = useQuery(siteOriginQuery(org.id, ctx.event.id, can("settings:manage")));
  return cached.data ?? null;
}
