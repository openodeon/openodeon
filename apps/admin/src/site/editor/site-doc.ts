/**
 * The site document for the editor's screens, or null when the event has none yet (`useSiteDraft`
 * throws then), and setting the home page, which creates the document on its first write.
 */
import { useCallback, useSyncExternalStore } from "react";
import { api } from "../../api/client.ts";
import { useDraftActions, useDraftStore } from "../draft/context.tsx";
import type { SiteDoc } from "../draft/edits.ts";

export function useSiteOrNull(): SiteDoc | null {
  const store = useDraftStore();
  const get = useCallback(() => store.site(), [store]);
  return useSyncExternalStore(store.subscribe, get, get);
}

/**
 * Makes a page the home page: an edit of the site document, or, for an event without one, the
 * `site.update` that creates it (sent without `If-Match`), handed to the store.
 */
export function useSetHomePage(eventId: string) {
  const store = useDraftStore();
  const actions = useDraftActions();
  return useCallback(
    /** `title` names a site created by this write. */
    async (pageId: string, title: Record<string, string>) => {
      if (store.site()) {
        actions.updateSite({ homePageId: pageId });
        return;
      }
      const site = await api.site.update({ title, homePageId: pageId } as never, {
        event: eventId,
      });
      store.replace(site as unknown as SiteDoc);
    },
    [store, actions, eventId],
  );
}
