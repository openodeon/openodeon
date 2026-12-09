/**
 * What the admin holds about the app's live version, kept right after a publish or a rollback: the
 * header's badge reads `liveVersion` from the draft store, which a publish does not change
 * (`updatedAt` stays), so the screen that moved it writes it there; the published state
 * (`app.diff`) and the versions list are read again.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useAppStore } from "../draft/context.tsx";
import type { AppDraftStore } from "../draft/store.ts";
import { appKeys } from "../queries.ts";

/** Sets the live version the draft store shows, when nothing is waiting to be saved. */
export function setAppLive(store: AppDraftStore, liveVersion: number | null): void {
  const app = store.base("app");
  if (!app || app.liveVersion === liveVersion) return;
  store.replace({ ...app, liveVersion });
}

/** After a call that moved the live version: the store, the header's state, the versions. */
export function useAppLiveMoved(): (liveVersion: number | null) => Promise<void> {
  const store = useAppStore();
  const qc = useQueryClient();
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useCallback(
    async (liveVersion) => {
      setAppLive(store, liveVersion);
      // The first publish of the default document writes it: read it for its id and `updatedAt`.
      await Promise.all([
        store.refresh("app"),
        qc.invalidateQueries({ queryKey: appKeys.status(org.id) }),
        qc.invalidateQueries({ queryKey: appKeys.versions(org.id, ctx.event.id) }),
      ]);
    },
    [store, qc, org.id, ctx.event.id],
  );
}
