/**
 * The layout of every site screen (`/o/$org/e/$event/ed/$edition/site/...`): one draft store and
 * one preview engine for the event while the organizer moves between the site screens, the site
 * header, and the leave guard. The screens render in the outlet.
 */
import { Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "../../api/client.ts";
import type { PreviewEdition, PreviewSeason } from "@openodeon/document";
import { useOrg } from "../../auth/session.tsx";
import { isVenue, useEventCtx, useLookup } from "../../content/context.tsx";
import { LeaveGuard } from "../../shell/leave-guard.tsx";
import { LoadedStore, PublishBarContext } from "../../shell/page.tsx";
import { apiDraftSource } from "../draft/api.ts";
import { SiteDraftProvider } from "../draft/context.tsx";
import { DraftStore } from "../draft/store.ts";
import { Announcer } from "../../editor/announce.tsx";
import { PreviewEngineProvider } from "../../editor/preview/context.tsx";
import { EditorStateProvider } from "../../editor/state.tsx";
import { SiteHeader } from "./header.tsx";

export function SiteLayout() {
  const ctx = useEventCtx();
  return <SiteDraft key={ctx.event.id} />;
}

function SiteDraft() {
  const ctx = useEventCtx();
  const { can } = useOrg();
  // A block's query may name another edition of the event: the preview reads its feeds too.
  const editions = useLookup("edition");
  // And its seasons, a venue's.
  const seasons = useLookup(isVenue(ctx.event) ? "season" : undefined);
  const [store] = useState(() => new DraftStore({ api: apiDraftSource(api, ctx.event.id) }));
  useEffect(() => () => store.dispose(), [store]);
  return (
    <LoadedStore store={store}>
      <SiteDraftProvider store={store}>
        <EditorStateProvider defaultLocale={ctx.defaultLocale}>
          <PreviewEngineProvider
            key={ctx.edition?.id ?? ""}
            event={ctx.event}
            edition={ctx.edition}
            editions={editions.items as unknown as PreviewEdition[]}
            seasons={seasons.items as unknown as PreviewSeason[]}
          >
            {/* What undo and redo did, from the header or the keyboard, is said politely. */}
            <Announcer>
              <SiteHeader />
              <PublishBarContext.Provider value={can("site:publish")}>
                <Outlet />
              </PublishBarContext.Provider>
            </Announcer>
            {/* Asks before leaving the site screens with edits the server does not have yet. */}
            <LeaveGuard unsaved={() => store.hasUnsaved()} within={/\/site(\/|$)/} />
          </PreviewEngineProvider>
        </EditorStateProvider>
      </SiteDraftProvider>
    </LoadedStore>
  );
}
