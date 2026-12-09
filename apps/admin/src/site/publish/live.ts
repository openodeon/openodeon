/**
 * What the admin holds about the live version, kept right after a publish, a rollback or an
 * unpublish: the site header's badge reads `liveVersion` from the draft store, which a publish does
 * not change (`updatedAt` stays), so the screen that moved it writes it there; the published state
 * (`site.diff`) and the versions list are read again.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import type { DraftStore } from "../draft/store.ts";
import { useDraftStore } from "../draft/context.tsx";
import { siteKeys } from "../queries.ts";

/** Sets the live version the draft store shows, when nothing is waiting to be saved. */
export function setStoreLive(store: DraftStore, liveVersion: number | null): void {
  const site = store.base("site");
  if (!site || !("liveVersion" in site) || site.liveVersion === liveVersion) return;
  store.replace({ ...site, liveVersion });
}

/** After a call that moved the live version: the store, the header's state, the versions. */
export function useLiveMoved(): (liveVersion: number | null) => Promise<void> {
  const store = useDraftStore();
  const qc = useQueryClient();
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useCallback(
    async (liveVersion) => {
      setStoreLive(store, liveVersion);
      await Promise.all([
        qc.invalidateQueries({ queryKey: siteKeys.status(org.id) }),
        qc.invalidateQueries({ queryKey: siteKeys.versions(org.id, ctx.event.id) }),
      ]);
    },
    [store, qc, org.id, ctx.event.id],
  );
}
