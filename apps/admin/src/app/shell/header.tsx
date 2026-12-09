/**
 * The app's part of the shell's top bar (`HeaderEndSlotContext`), on the screens whose changes go
 * out with Publish (`appBarOf`): the versions, the published state in one mark (the live version
 * and whether the draft holds changes it does not) and Publish (`app:publish`). The screens that
 * edit the draft with the phone beside it (screens, navigation, design) also get the save state in
 * a polite live region and undo and redo, by button and by Mod+Z and Shift+Mod+Z outside text
 * fields. The operations apply at once and the settings are not under Publish as a whole, so their
 * bar holds none of this; the usage statistics tab says in its page what Publish does with it
 * (`AppPublishRow`). Conflicts of the draft show as an alert in the page, on every screen of the
 * app's layout.
 */
import { msg } from "@openodeon/i18n";
import { Alert, Button, Tooltip } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { History, Rocket } from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useAnnounce } from "../../editor/announce.tsx";
import { HI, HistoryButtons, useHistoryKeys } from "../../editor/history.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { HeaderEndSlotContext } from "../../shell/page.tsx";
import { PublishStatus, SH, useSaveText } from "../../site/shell/header.tsx";
import {
  useAppActions,
  useAppDraft,
  useAppSaveState,
  useAppStore,
  useAppUndoState,
} from "../draft/context.tsx";
import { PublishDialog } from "../publish/publish-dialog.tsx";
import { appKeys, appStatusQuery } from "../queries.ts";
import { setAppLive } from "../publish/live.ts";
import { useAppPaths } from "./paths.ts";
import { useAppAccess } from "./access.ts";

export const AH = {
  title: msg("admin.app.header.title", "App"),
  defaultHelp: msg(
    "admin.app.header.default_help",
    "Until the first version is published, phones get the festival's default app.",
  ),
  versions: msg("admin.app.header.versions", "Published versions"),
  publish: msg("admin.app.header.publish", "Publish"),
  conflictScreens: msg(
    "admin.app.conflict.screens",
    "Screens or app settings you edited were changed by someone else.",
  ),
};

/**
 * What the app's part of the top bar holds on a screen of the app's layout: `edit` on the screens
 * that edit the draft beside the phone (save state, undo and redo, then the publish cluster),
 * `publish` on the published versions (the publish cluster alone), nothing on the operations
 * (applied at once) and the usage statistics tab (a settings tab, `AppPublishRow` in its page).
 */
export type AppBar = "edit" | "publish" | null;

export function appBarOf(pathname: string): AppBar {
  if (/\/app\/(screens|navigation|theme)\/?$/.test(pathname)) return "edit";
  if (/\/app\/versions\/?$/.test(pathname)) return "publish";
  return null;
}

/** The app's published state, read again after saves and on `layout` events. */
export function useAppPublishedState() {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const qc = useQueryClient();
  const save = useAppSaveState();
  const query = useQuery(appStatusQuery(org.id, event.id));
  const last = useRef(save.status);
  useEffect(() => {
    if (save.status === "saved" && last.current !== "saved")
      void qc.invalidateQueries({ queryKey: appKeys.status(org.id) });
    last.current = save.status;
  }, [save.status, qc, org.id]);
  return query;
}

/** Undo and redo of the app's stack, by keyboard and from the top bar. */
function useUndoKeys(enabled: boolean) {
  const t = useT();
  const actions = useAppActions();
  const announce = useAnnounce();
  const undo = useCallback(() => {
    if (actions.undo()) announce(t(HI.undone));
  }, [actions, announce, t]);
  const redo = useCallback(() => {
    if (actions.redo()) announce(t(HI.redone));
  }, [actions, announce, t]);
  useHistoryKeys(enabled, undo, redo);
  return { undo, redo };
}

/** Publish and its dialog, for a role with `app:publish`. */
function PublishButton() {
  const t = useT();
  const { can } = useOrg();
  const [publishing, setPublishing] = useState(false);
  if (!can("app:publish")) return null;
  return (
    <>
      <Button size="sm" onClick={() => setPublishing(true)} data-testid="app-publish">
        <Rocket aria-hidden="true" />
        <span>{t(AH.publish)}</span>
      </Button>
      <PublishDialog open={publishing} onOpenChange={setPublishing} />
    </>
  );
}

/** The app's published state in one mark. */
function AppPublishStatus() {
  const t = useT();
  const app = useAppDraft();
  const diff = useAppPublishedState();
  const live = app.liveVersion;
  return (
    <PublishStatus
      live={live}
      unchanged={diff.data?.unchanged}
      {...(live ? {} : { help: t(AH.defaultHelp) })}
    />
  );
}

/** The save state in words, announced politely. */
function AppSaveStatus({ className }: { className?: string }) {
  const text = useSaveText(useAppSaveState());
  return (
    <span role="status" aria-live="polite" className={className}>
      {text}
    </span>
  );
}

/** Undo and redo of the app's draft, as buttons and by keyboard. */
function AppHistory() {
  const access = useAppAccess();
  const { canUndo, canRedo } = useAppUndoState();
  const { undo, redo } = useUndoKeys(access === "edit");
  if (access !== "edit") return null;
  return <HistoryButtons canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo} />;
}

/**
 * The app's part of the top bar on a screen whose changes go out with Publish (`bar`), and the
 * draft's conflicts in the page on every screen of the app's layout. It also keeps the store's
 * live version in step with a publish or a rollback made elsewhere.
 */
export function AppHeader({ bar }: { bar: AppBar }) {
  const t = useT();
  const store = useAppStore();
  const diff = useAppPublishedState();
  const paths = useAppPaths();
  const end = useContext(HeaderEndSlotContext);
  // Someone else published or rolled back: the diff's `from` is the live version.
  const from = diff.data && diff.data.to === null ? diff.data.from : undefined;
  useEffect(() => {
    if (from !== undefined) setAppLive(store, from);
  }, [from, store]);

  const cluster = bar ? (
    <>
      {bar === "edit" ? (
        <>
          <AppSaveStatus className="text-sm whitespace-nowrap text-muted-foreground max-xl:sr-only" />
          <AppHistory />
        </>
      ) : null}
      <Tooltip content={t(AH.versions)}>
        <Button size="icon-sm" variant="ghost" asChild>
          <Link to={paths.versions} aria-label={t(AH.versions)}>
            <History aria-hidden="true" />
          </Link>
        </Button>
      </Tooltip>
      {/* The app's published state, beside the button that changes it. */}
      <AppPublishStatus />
      <PublishButton />
    </>
  ) : null;
  return (
    <header>
      <h1 className="sr-only">{t(AH.title)}</h1>
      {!cluster ? null : end === undefined ? (
        <div className="mb-3 flex flex-wrap items-center justify-end gap-2">{cluster}</div>
      ) : end ? (
        createPortal(cluster, end)
      ) : null}
      <AppConflicts />
    </header>
  );
}

/**
 * In the page of a screen whose bar holds no Publish (the usage statistics tab), what Publish does
 * with its change: the save state, the app's published state, and Publish, which sends the whole
 * draft (its dialog lists what goes out).
 */
export function AppPublishRow({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="app-publish-row">
      {children ? <p className="min-w-0 flex-1 text-sm text-muted-foreground">{children}</p> : null}
      <AppSaveStatus className="text-sm text-muted-foreground" />
      <AppPublishStatus />
      <PublishButton />
    </div>
  );
}

/** A conflict of the app document, with the two ways out. */
function AppConflicts() {
  const t = useT();
  const store = useAppStore();
  const { conflicts } = useAppSaveState();
  if (!conflicts.length) return null;
  return (
    <div className="mb-4 flex flex-col gap-2">
      {conflicts.map((c) => (
        <Alert
          key={c.key}
          tone="danger"
          title={t(SH.conflictTitle)}
          action={
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => store.resolve(c.key, "theirs")}>
                {t(SH.theirs)}
              </Button>
              <Button size="sm" onClick={() => store.resolve(c.key, "mine")}>
                {t(SH.mine)}
              </Button>
            </div>
          }
        >
          {c.touches.blocks.length ? (
            <p>{t(SH.conflictBlocks, { count: c.touches.blocks.length })}</p>
          ) : null}
          {c.touches.fields.length ? <p>{t(AH.conflictScreens)}</p> : null}
        </Alert>
      ))}
    </div>
  );
}
