/**
 * The layout of every site screen (`/o/$org/e/$event/ed/$edition/site/...`): one draft store and
 * one preview engine for the event while the organizer moves between the site screens, the site
 * header, and the leave guard. The screens render in the outlet.
 */
import { Outlet, useBlocker } from "@tanstack/react-router";
import { ConfirmDialog } from "@openodeon/ui";
import { useEffect, useState } from "react";
import { api } from "../../api/client.ts";
import type { PreviewEdition, PreviewSeason } from "@openodeon/document";
import { useOrg } from "../../auth/session.tsx";
import { isVenue, useEventCtx, useLookup } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { LG } from "../../shell/leave-guard.tsx";
import { Loading, LoadError, PublishBarContext } from "../../shell/page.tsx";
import { apiDraftSource } from "../draft/api.ts";
import { SiteDraftProvider } from "../draft/context.tsx";
import { DraftStore } from "../draft/store.ts";
import { Announcer } from "../../editor/announce.tsx";
import { PreviewEngineProvider } from "../../editor/preview/context.tsx";
import { EditorStateProvider } from "../../editor/state.tsx";
import { SiteHeader } from "./header.tsx";

/** Asks before leaving the site screens with edits the server does not have yet. */
function SiteLeaveGuard({ store }: { store: DraftStore }) {
  const t = useT();
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => !/\/site(\/|$)/.test(next.pathname) && store.hasUnsaved(),
    enableBeforeUnload: () => store.hasUnsaved(),
    withResolver: true,
  });
  return (
    <ConfirmDialog
      open={blocker.status === "blocked"}
      onOpenChange={(o) => !o && blocker.reset?.()}
      title={t(LG.title)}
      description={t(LG.body)}
      confirmLabel={t(LG.leave)}
      cancelLabel={t(LG.stay)}
      destructive
      onConfirm={() => blocker.proceed?.()}
    />
  );
}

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
  const [state, setState] = useState<
    { status: "loading" | "ready" } | { status: "failed"; error: unknown }
  >({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    store.load().then(
      () => live && setState({ status: "ready" }),
      (error: unknown) => live && setState({ status: "failed", error }),
    );
    return () => {
      live = false;
    };
  }, [store, attempt]);
  useEffect(() => () => store.dispose(), [store]);
  if (state.status === "loading") return <Loading />;
  if (state.status === "failed")
    return <LoadError error={state.error} retry={() => setAttempt((n) => n + 1)} />;
  return (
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
          <SiteLeaveGuard store={store} />
        </PreviewEngineProvider>
      </EditorStateProvider>
    </SiteDraftProvider>
  );
}
