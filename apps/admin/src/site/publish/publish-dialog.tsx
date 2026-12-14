/**
 * The publish dialog: sends what waits to be saved, reads `site.diff`, shows
 * what goes live, what stops it and what to check, takes an optional note, then publishes and says
 * which version is live. A refused publish says why and where to fix it.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { StoredBlock } from "@openodeon/schema";
import type { SiteDiff, SiteLive } from "@openodeon/sdk";
import { Alert, Badge, Button, Dialog, Field, Spinner, Textarea } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, History } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, errorCode, OdeonApiError } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useDraftActions, useDraftStore, useSaveState } from "../draft/context.tsx";
import type { DraftStore } from "../draft/store.ts";
import { blockLabel, DiffBlockers, DiffChanges, DiffWarnings, type BlockLookup } from "./diff.tsx";
import { formNamesQuery, sitePublishDiffQuery } from "../queries.ts";
import { useLiveMoved } from "./live.ts";
import { useSitePaths } from "./paths.ts";

export const PD = {
  title: msg("admin.site.publish.dialog.title", "Publish the website"),
  description: msg(
    "admin.site.publish.dialog.description",
    "What is saved in the site editor goes live for visitors. Content such as the program and articles is published on its own and shows as it is now.",
  ),
  flushing: msg("admin.site.publish.dialog.flushing", "Saving your last changes…"),
  loading: msg("admin.site.publish.dialog.loading", "Comparing with the live version…"),
  notSaved: msg(
    "admin.site.publish.dialog.not_saved",
    "Some changes are not saved yet, so they would not be part of this version. Resolve the problem shown in the header first.",
  ),
  live: msg("admin.site.publish.dialog.live", "Live now: version {version}"),
  never: msg("admin.site.publish.dialog.never", "Not published yet"),
  next: msg("admin.site.publish.dialog.next", "This publish makes version {version}"),
  note: msg("admin.site.publish.dialog.note", "Note (optional)"),
  noteHelp: msg(
    "admin.site.publish.dialog.note_help",
    "Kept with the version, so your team knows what it was for.",
  ),
  publish: msg("admin.site.publish.dialog.publish", "Publish"),
  publishing: msg("admin.site.publish.dialog.publishing", "Publishing…"),
  cancel: msg("admin.site.publish.dialog.cancel", "Cancel"),
  close: msg("admin.site.publish.dialog.close", "Close"),
  versions: msg("admin.site.publish.dialog.versions", "Versions"),
  blocked: msg(
    "admin.site.publish.dialog.blocked",
    "Fix what is listed under “Cannot publish yet” first.",
  ),
  unchangedHint: msg(
    "admin.site.publish.dialog.unchanged_hint",
    "There is nothing new to publish.",
  ),
  done: msg("admin.site.publish.dialog.done", "Version {version} is live."),
  doneHint: msg(
    "admin.site.publish.dialog.done_hint",
    "Visitors see it within seconds. Keep editing: nothing changes for them until the next publish.",
  ),
  unchanged: msg(
    "admin.site.publish.dialog.unchanged",
    "Nothing changed since version {version}: no new version was made.",
  ),
  invalidBlocks: msg(
    "admin.site.publish.dialog.invalid_blocks",
    "Some blocks have values that are not valid any more. Open each one and correct it, then publish again.",
  ),
  invalidPage: msg("admin.site.publish.dialog.invalid_page", "Open {page}"),
  invalidBlock: msg("admin.site.publish.dialog.invalid_block", "{page} › {block}"),
  compileFailed: msg(
    "admin.site.publish.dialog.compile_failed",
    "The website could not be built in {language}. Nothing was published. Check that language's texts and links, or ask your administrator to look at the server log.",
  ),
  changedMeanwhile: msg(
    "admin.site.publish.dialog.changed_meanwhile",
    "The website changed while you were reading. Here is what goes live now; check it and publish again.",
  ),
  homeMissing: msg(
    "admin.site.publish.dialog.home_missing",
    "The home page is missing from this version. The list below says how to fix it.",
  ),
};

/** Finds a block in a list of blocks and their children. */
function findIn(blocks: readonly StoredBlock[] | undefined, id: string): StoredBlock | null {
  for (const b of blocks ?? []) {
    if (b.id === id) return b;
    const inner = findIn(b.children, id);
    if (inner) return inner;
  }
  return null;
}

/** Names blocks and pages from the draft. */
export function draftLookups(store: DraftStore, locales: readonly string[]) {
  const lookup: BlockLookup = (pageId, blockId) => findIn(store.page(pageId)?.blocks, blockId);
  const pageTitle = (pageId: string) => pickText(store.page(pageId)?.title, locales) ?? null;
  return { lookup, pageTitle };
}

/** The names of the event's forms, read only when a warning names one. */
export function useFormNames(diff: SiteDiff | undefined) {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const need = Boolean(diff?.warnings.forms.length);
  const q = useQuery({ ...formNamesQuery(org.id, ctx.event.id), enabled: need });
  return (formId: string) => q.data?.items.find((f) => f.id === formId)?.name ?? null;
}

/** Sends what waits to be saved when the dialog opens: true once that is done, or has failed. */
export function useFlushed(flush: () => Promise<void>): boolean {
  const [flushed, setFlushed] = useState(false);
  // Pending edits go first: the diff and the publish read what the server holds.
  useEffect(() => {
    let live = true;
    void flush().finally(() => live && setFlushed(true));
    return () => {
      live = false;
    };
  }, [flush]);
  return flushed;
}

/** The version live now, and the one this publish makes. */
export function PublishVersions({
  diff,
}: {
  diff: { from: number | null; nextVersion: number | null; unchanged: boolean };
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone={diff.from ? "success" : "neutral"}>
        {diff.from ? t(PD.live, { version: diff.from }) : t(PD.never)}
      </Badge>
      {diff.nextVersion && !diff.unchanged ? (
        <span className="text-muted-foreground">{t(PD.next, { version: diff.nextVersion })}</span>
      ) : null}
    </div>
  );
}

/** What a publish ended with: the version live, the way to the versions, and Close. */
export function PublishDone({
  live,
  done,
  hint,
  versions,
  close,
  testId,
}: {
  live: { status: string; liveVersion: number | null };
  done: MessageDescriptor;
  hint: MessageDescriptor;
  /** The link to the published versions. */
  versions: ReactNode;
  close: () => void;
  testId: string;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4" data-testid={testId}>
      <div role="status" className="flex items-start gap-3 rounded-md bg-success-soft p-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <p className="font-semibold">
            {live.status === "unchanged"
              ? t(PD.unchanged, { version: live.liveVersion ?? 0 })
              : t(done, { version: live.liveVersion ?? 0 })}
          </p>
          {live.status === "published" ? (
            <p className="text-sm text-muted-foreground">{t(hint)}</p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        {versions}
        <Button onClick={close} autoFocus>
          {t(PD.close)}
        </Button>
      </div>
    </div>
  );
}

type Outcome =
  | { kind: "done"; live: SiteLive }
  | { kind: "invalid_blocks"; pages: string[]; blocks: string[] }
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
    <Dialog open={open} onOpenChange={onOpenChange} title={t(PD.title)} size="lg">
      {open ? <PublishReview close={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function PublishReview({ close }: { close: () => void }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const store = useDraftStore();
  const { flush } = useDraftActions();
  const save = useSaveState();
  const paths = useSitePaths();
  const liveMoved = useLiveMoved();
  const flushed = useFlushed(flush);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const q = useQuery({ ...sitePublishDiffQuery(org.id, ctx.event.id), enabled: flushed });
  const diff = q.data;
  const { lookup, pageTitle } = draftLookups(store, ctx.locales);
  const formName = useFormNames(diff);
  const unsaved = save.status === "error" || save.status === "conflict";

  const publish = async () => {
    setBusy(true);
    setOutcome(null);
    try {
      const live = await api.site.publish(note.trim() ? { note: note.trim() } : {}, {
        event: ctx.event.id,
      });
      await liveMoved(live.liveVersion);
      setOutcome({ kind: "done", live });
    } catch (err) {
      const code = errorCode(err);
      const details = err instanceof OdeonApiError ? err.details : {};
      if (code === "invalid_blocks") {
        setOutcome({
          kind: "invalid_blocks",
          pages: (details.pages as string[] | undefined) ?? [],
          blocks: (details.blocks as string[] | undefined) ?? [],
        });
      } else if (code === "compile_failed") {
        setOutcome({
          kind: "compile_failed",
          locale: typeof details.locale === "string" ? details.locale : null,
        });
      } else if (code === "version_mismatch" || code === "home_page_missing") {
        setOutcome({ kind: "changed" });
        await q.refetch();
      } else setOutcome({ kind: "error", error: err });
    } finally {
      setBusy(false);
    }
  };

  const versions = (
    <Button variant="ghost" asChild>
      <Link to={paths.versions} onClick={close}>
        <History aria-hidden="true" />
        {t(PD.versions)}
      </Link>
    </Button>
  );
  if (outcome?.kind === "done") {
    return (
      <PublishDone
        live={outcome.live}
        done={PD.done}
        hint={PD.doneHint}
        versions={versions}
        close={close}
        testId="publish-done"
      />
    );
  }

  const blocked = Boolean(diff?.blockers.length);
  const loading = !flushed || q.isLoading;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t(PD.description)}</p>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner />
          {flushed ? t(PD.loading) : t(PD.flushing)}
        </p>
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(t, q.error)}</Alert>
      ) : diff ? (
        <>
          <PublishVersions diff={diff} />
          {unsaved ? <Alert tone="warning">{t(PD.notSaved)}</Alert> : null}
          {outcome?.kind === "changed" ? (
            <Alert tone="warning">
              {diff.blockers.length ? t(PD.homeMissing) : t(PD.changedMeanwhile)}
            </Alert>
          ) : null}
          {outcome?.kind === "invalid_blocks" ? (
            <Alert tone="danger" title={t(PD.invalidBlocks)}>
              <ul className="mt-1 flex flex-col gap-1">
                {outcome.pages.map((pageId) => {
                  const title = pageTitle(pageId) ?? pageId.slice(0, 8);
                  const blocks = outcome.blocks
                    .map((id) => ({ id, block: lookup(pageId, id) }))
                    .filter((b) => b.block);
                  return blocks.length ? (
                    blocks.map((b) => (
                      <li key={`${pageId}:${b.id}`}>
                        <Link
                          {...paths.page(pageId, b.id)}
                          onClick={close}
                          className="font-medium underline"
                        >
                          {t(PD.invalidBlock, {
                            page: title,
                            block: blockLabel(t, b.block),
                          })}
                        </Link>
                      </li>
                    ))
                  ) : (
                    <li key={pageId}>
                      <Link
                        {...paths.page(pageId)}
                        onClick={close}
                        className="font-medium underline"
                      >
                        {t(PD.invalidPage, { page: title })}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Alert>
          ) : null}
          {outcome?.kind === "compile_failed" ? (
            <Alert tone="danger">
              {t(PD.compileFailed, {
                language: outcome.locale ? languageName(outcome.locale, ui) : "?",
              })}
            </Alert>
          ) : null}
          {outcome?.kind === "error" ? (
            <Alert tone="danger">{errorMessage(t, outcome.error)}</Alert>
          ) : null}
          <DiffBlockers diff={diff} onNavigate={close} />
          <section aria-label={t(PD.title)} className="flex flex-col gap-4">
            <DiffChanges
              diff={diff}
              lookup={lookup}
              onNavigate={close}
              firstVersion={diff.from === null}
            />
          </section>
          <DiffWarnings
            diff={diff}
            lookup={lookup}
            pageTitle={pageTitle}
            formName={formName}
            onNavigate={close}
          />
          {!diff.unchanged && !blocked ? (
            <Field label={t(PD.note)} help={t(PD.noteHelp)}>
              <NoteInput value={note} onChange={setNote} />
            </Field>
          ) : null}
        </>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {versions}
        <div className="flex flex-wrap items-center gap-2">
          {diff && blocked ? (
            <span className="text-xs text-muted-foreground">{t(PD.blocked)}</span>
          ) : diff?.unchanged ? (
            <span className="text-xs text-muted-foreground">{t(PD.unchangedHint)}</span>
          ) : null}
          <Button variant="outline" onClick={close} disabled={busy}>
            {t(PD.cancel)}
          </Button>
          <Button
            onClick={() => void publish()}
            disabled={!diff || loading || busy || blocked || diff.unchanged}
            data-testid="publish-confirm"
          >
            {busy ? t(PD.publishing) : t(PD.publish)}
          </Button>
        </div>
      </div>
    </div>
  );
}

function NoteInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Textarea
      value={value}
      maxLength={2000}
      rows={2}
      onChange={(e) => onChange(e.target.value)}
      data-testid="publish-note"
    />
  );
}
