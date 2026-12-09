/**
 * The app's operational controls as the admin reads them: one query, shared by the
 * operations screen and the phone preview (switched-off block types are left out, maintenance is noted).
 */
import { useQuery } from "@tanstack/react-query";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { appControlsQuery } from "../queries.ts";

export function useAppControls() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useQuery(appControlsQuery(org.id, ctx.event.id));
}
