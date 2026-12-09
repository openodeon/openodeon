/**
 * The layout of every app screen (`/o/$org/e/$event/ed/$edition/app/...`), the sibling of the
 * site's: one draft store of the app document and one preview engine while the organizer moves
 * between the app screens, the app header, and a leave guard for unsaved edits. Which part of the
 * header's publish cluster a screen shows follows from its address (`appBarOf`): the screens that
 * edit beside the phone and the published versions hold Publish in the top bar, the operations and
 * the usage statistics tab do not.
 *
 * For an event without the app the shell opens only the operations here (`shell/products.tsx`):
 * they are not part of the draft, so they get the content locale alone, without the draft, the
 * preview or the header that publishes.
 */
import { ConfirmDialog } from "@openodeon/ui";
import { Outlet, useBlocker, useMatches } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "../../api/client.ts";
import type { PreviewEdition, PreviewSeason } from "@openodeon/document";
import { useOrg } from "../../auth/session.tsx";
import { isVenue, useEventCtx, useLookup } from "../../content/context.tsx";
import { Announcer } from "../../editor/announce.tsx";
import { PreviewEngineProvider } from "../../editor/preview/context.tsx";
import { EditorStateProvider } from "../../editor/state.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { LG } from "../../shell/leave-guard.tsx";
import { hasProduct } from "../../shell/products.tsx";
import { Loading, LoadError, PublishBarContext } from "../../shell/page.tsx";
import { AppDraftProvider } from "../draft/context.tsx";
import { AppDraftStore, apiAppSource } from "../draft/store.ts";
import { appKeys } from "../queries.ts";
import { AppHeader, appBarOf } from "./header.tsx";
import { PhoneStateProvider } from "./phone-state.tsx";

/**
 * The app document's screens: leaving them with unsaved edits asks first. Notifications, builds and
 * settings are under `/app` too but outside this layout, except the usage statistics tab of the
 * settings, which edits the document.
 */
const APP_PATH = /\/ed\/[^/]+\/app(\/(?!notifications|builds|settings(?!\/statistics))|$)/;

function AppLeaveGuard({ store }: { store: AppDraftStore }) {
  const t = useT();
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => !APP_PATH.test(next.pathname) && store.hasUnsaved(),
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

export function AppLayout() {
  const ctx = useEventCtx();
  if (!hasProduct(ctx.event, "app")) return <AppWithoutDraft key={ctx.event.id} />;
  return <AppDraft key={ctx.event.id} />;
}

function AppWithoutDraft() {
  const ctx = useEventCtx();
  return (
    <EditorStateProvider defaultLocale={ctx.defaultLocale}>
      <Outlet />
    </EditorStateProvider>
  );
}

function AppDraft() {
  const ctx = useEventCtx();
  const { org, can } = useOrg();
  // A block's query may name another edition of the event: the preview reads its feeds too.
  const editions = useLookup("edition");
  // And its seasons, a venue's.
  const seasons = useLookup(isVenue(ctx.event) ? "season" : undefined);
  // The screen on show: the last match, so a screen still loading keeps the bar of the one shown.
  const bar = appBarOf(useMatches({ select: (ms) => ms[ms.length - 1]?.pathname ?? "" }));
  const [store] = useState(() => new AppDraftStore({ source: apiAppSource(api, ctx.event.id) }));
  const [state, setState] = useState<
    { status: "loading" | "ready" } | { status: "failed"; error: unknown }
  >({ status: "loading" });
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
    <AppDraftProvider store={store}>
      <EditorStateProvider defaultLocale={ctx.defaultLocale}>
        <PhoneStateProvider>
          <PreviewEngineProvider
            key={ctx.edition?.id ?? ""}
            event={ctx.event}
            edition={ctx.edition}
            editions={editions.items as unknown as PreviewEdition[]}
            seasons={seasons.items as unknown as PreviewSeason[]}
            statusKey={appKeys.status(org.id)}
          >
            <Announcer>
              <AppHeader bar={bar} />
              <PublishBarContext.Provider value={bar !== null && can("app:publish")}>
                <Outlet />
              </PublishBarContext.Provider>
            </Announcer>
            <AppLeaveGuard store={store} />
          </PreviewEngineProvider>
        </PhoneStateProvider>
      </EditorStateProvider>
    </AppDraftProvider>
  );
}
