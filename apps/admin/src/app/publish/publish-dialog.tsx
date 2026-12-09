/**
 * The app's publish dialog, as the site's: sends what waits to be saved, reads
 * `app.diff`, shows what goes live and what to check, takes an optional note, then publishes and
 * says which version phones get. The operational controls are not part of a version.
 */
import { msg } from "@openodeon/i18n";
import type { AppLive } from "@openodeon/sdk";
import { Alert, Badge, Button, Dialog, Field, Spinner, Textarea } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, History } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorCode } from "../../api/client.ts";
import { findBlock } from "@openodeon/document";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { PD } from "../../site/publish/publish-dialog.tsx";
import { useAppActions, useAppSaveState, useAppStore } from "../draft/context.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { AppDiffChanges, AppDiffWarnings, type ScreenBlockLookup } from "./diff.tsx";
import { appPublishDiffQuery } from "../queries.ts";
import { useAppLiveMoved } from "./live.ts";

export const AP = {
  title: msg("admin.app.publish.dialog.title", "Publish the app"),
  versions: msg("admin.app.publish.dialog.versions", "Published versions"),
  description: msg(
    "admin.app.publish.dialog.description",
    "What is saved in the app editor goes to phones: its screens, tab bar and theme, and the app texts. Content such as the program is published on its own. Operations apply without a publish.",
  ),
  done: msg("admin.app.publish.dialog.done", "Version {version} is live."),
  doneHint: msg(
    "admin.app.publish.dialog.done_hint",
    "Open apps get it within seconds, the others when they next start. Keep editing: nothing changes on phones until the next publish.",
  ),
  compileFailed: msg(
    "admin.app.publish.dialog.compile_failed",
    "The app could not be built in {language}. Nothing was published. Check that language's texts, or ask your administrator to look at the server log.",
  ),
};

type Outcome =
  | { kind: "done"; live: AppLive }
  | { kind: "compile_failed"; locale: string | null }
  | { kind: "changed" }
  | { kind: "error"; error: unknown };

export function PublishDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t(AP.title)} size="lg">
      {open ? <PublishReview close={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function PublishReview({ close }: { close: () => void }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const store = useAppStore();
  const { flush } = useAppActions();
  const save = useAppSaveState();
  const paths = useAppPaths();
  const liveMoved = useAppLiveMoved();
  const [flushed, setFlushed] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // Pending edits go first: the diff and the publish read what the server holds.
  useEffect(() => {
    let live = true;
    void flush().finally(() => live && setFlushed(true));
    return () => {
      live = false;
    };
  }, [flush]);

  const q = useQuery({ ...appPublishDiffQuery(org.id, ctx.event.id), enabled: flushed });
  const diff = q.data;
  const lookup: ScreenBlockLookup = (screenId, blockId) =>
    findBlock(store.app()?.screens.find((s) => s.id === screenId)?.blocks ?? [], blockId) ?? null;
  const unsaved = save.status === "error" || save.status === "conflict";

  const publish = async () => {
    setBusy(true);
    setOutcome(null);
    try {
      const live = await api.app.publish(note.trim() ? { note: note.trim() } : {}, {
        event: ctx.event.id,
      });
      await liveMoved(live.liveVersion);
      setOutcome({ kind: "done", live });
    } catch (err) {
      const code = errorCode(err);
      const details = (err as { details?: Record<string, unknown> }).details ?? {};
      if (code === "compile_failed") {
        setOutcome({
          kind: "compile_failed",
          locale: typeof details.locale === "string" ? details.locale : null,
        });
      } else if (code === "version_mismatch") {
        setOutcome({ kind: "changed" });
        await q.refetch();
      } else setOutcome({ kind: "error", error: err });
    } finally {
      setBusy(false);
    }
  };

  if (outcome?.kind === "done") {
    const { live } = outcome;
    return (
      <div className="flex flex-col gap-4" data-testid="app-publish-done">
        <div role="status" className="flex items-start gap-3 rounded-md bg-success-soft p-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <p className="font-semibold">
              {live.status === "unchanged"
                ? t(PD.unchanged, { version: live.liveVersion ?? 0 })
                : t(AP.done, { version: live.liveVersion ?? 0 })}
            </p>
            {live.status === "published" ? (
              <p className="text-sm text-muted-foreground">{t(AP.doneHint)}</p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" asChild>
            <Link to={paths.versions} onClick={close}>
              <History aria-hidden="true" />
              {t(AP.versions)}
            </Link>
          </Button>
          <Button onClick={close} autoFocus>
            {t(PD.close)}
          </Button>
        </div>
      </div>
    );
  }

  const loading = !flushed || q.isLoading;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t(AP.description)}</p>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner />
          {flushed ? t(PD.loading) : t(PD.flushing)}
        </p>
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(t, q.error)}</Alert>
      ) : diff ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={diff.from ? "success" : "neutral"}>
              {diff.from ? t(PD.live, { version: diff.from }) : t(PD.never)}
            </Badge>
            {diff.nextVersion && !diff.unchanged ? (
              <span className="text-muted-foreground">
                {t(PD.next, { version: diff.nextVersion })}
              </span>
            ) : null}
          </div>
          {unsaved ? <Alert tone="warning">{t(PD.notSaved)}</Alert> : null}
          {outcome?.kind === "changed" ? (
            <Alert tone="warning">{t(PD.changedMeanwhile)}</Alert>
          ) : null}
          {outcome?.kind === "compile_failed" ? (
            <Alert tone="danger">
              {t(AP.compileFailed, {
                language: outcome.locale ? languageName(outcome.locale, ui) : "?",
              })}
            </Alert>
          ) : null}
          {outcome?.kind === "error" ? (
            <Alert tone="danger">{errorMessage(t, outcome.error)}</Alert>
          ) : null}
          <section aria-label={t(AP.title)} className="flex flex-col gap-4">
            <AppDiffChanges
              diff={diff}
              lookup={lookup}
              onNavigate={close}
              firstVersion={diff.from === null}
            />
          </section>
          <AppDiffWarnings diff={diff} onNavigate={close} />
          {!diff.unchanged ? (
            <Field label={t(PD.note)} help={t(PD.noteHelp)}>
              <Textarea
                value={note}
                maxLength={2000}
                rows={2}
                onChange={(e) => setNote(e.target.value)}
                data-testid="app-publish-note"
              />
            </Field>
          ) : null}
        </>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <Button variant="ghost" asChild>
          <Link to={paths.versions} onClick={close}>
            <History aria-hidden="true" />
            {t(AP.versions)}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {diff?.unchanged ? (
            <span className="text-xs text-muted-foreground">{t(PD.unchangedHint)}</span>
          ) : null}
          <Button variant="outline" onClick={close} disabled={busy}>
            {t(PD.cancel)}
          </Button>
          <Button
            onClick={() => void publish()}
            disabled={!diff || loading || busy || diff.unchanged}
            data-testid="app-publish-confirm"
          >
            {busy ? t(PD.publishing) : t(PD.publish)}
          </Button>
        </div>
      </div>
    </div>
  );
}
