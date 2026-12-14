/**
 * The header of every site screen: the save state in a polite live region, undo and redo
 * of the document the screen edits, the actions of `site/publish/actions.tsx` (Share preview,
 * Publish) with the site's published state in one mark beside Publish (the live version and
 * whether the draft holds changes it does not), and conflicts as an alert. The state and the
 * actions sit at the end of the shell's top bar, so the screen starts right under it; only a
 * conflict takes room in the page. What is true of one page (it is the home page, it is left out
 * of the next publish) is said beside that page's title, not here.
 */
import { msg } from "@openodeon/i18n";
import { Alert, Badge, Button, Tooltip, cn } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleDashed, CircleDot } from "lucide-react";
import { useEffect, useRef } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { codeMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { HeaderEnd } from "../../shell/page.tsx";
import { HistoryButtons } from "../../editor/history.tsx";
import {
  useDraftStore,
  useHistoryActions,
  useHistoryDoc,
  useSaveState,
  useUndoState,
} from "../draft/context.tsx";
import type { DocKey } from "../draft/edits.ts";
import type { Conflict, SaveError } from "../../editor/doc-store.ts";
import type { SaveState } from "../draft/store.ts";
import { useSiteOrNull } from "../editor/site-doc.ts";
import { siteKeys, siteStatusQuery } from "../queries.ts";
import { SitePublishActions } from "../publish/actions.tsx";

export const SH = {
  title: msg("admin.site.header.title", "Website"),
  // The published state, one mark: "Not published yet", "Version 3 · changes not published",
  // "Version 3 · up to date".
  never: msg("admin.site.header.never", "Not published yet"),
  version: msg("admin.site.header.version", "Version {version}"),
  notPublished: msg("admin.site.header.changed", "changes not published"),
  current: msg("admin.site.header.current", "up to date"),
  noSite: msg("admin.site.header.no_site", "No site yet"),
  saving: msg("admin.site.save.saving", "Saving…"),
  pending: msg("admin.site.save.pending", "Changes waiting to be saved"),
  saved: msg("admin.site.save.saved", "All changes saved"),
  notSaved: msg("admin.site.save.not_saved", "Not saved: {reason}"),
  retrying: msg("admin.site.save.retrying", "Not saved yet: {reason}. Trying again…"),
  conflictTitle: msg("admin.site.conflict.title", "Someone else changed this too"),
  conflictBlocks: msg(
    "admin.site.conflict.blocks",
    "{count, plural, one {A block you edited was changed or removed by someone else.} other {# blocks you edited were changed or removed by someone else.}}",
  ),
  conflictFields: msg(
    "admin.site.conflict.fields",
    "Settings you edited were changed by someone else: {fields}.",
  ),
  theirs: msg("admin.site.conflict.theirs", "Reload theirs"),
  mine: msg("admin.site.conflict.mine", "Keep mine"),
};

/** The save state in words, for the live region; empty when there is nothing to say. */
export function useSaveText(
  state: Pick<SaveState, "status"> & {
    error: Pick<SaveError, "code" | "retrying"> | null;
  } = useSaveState(),
): string {
  const t = useT();
  switch (state.status) {
    case "saving":
      return t(SH.saving);
    case "pending":
      return t(SH.pending);
    case "saved":
      return t(SH.saved);
    case "error": {
      const reason = state.error ? codeMessage(t, state.error.code) : "";
      return t(state.error?.retrying ? SH.retrying : SH.notSaved, { reason });
    }
    default:
      return "";
  }
}

/** The save state, announced politely. A screen may show it anywhere. */
export function SaveStatus({ className }: { className?: string }) {
  const text = useSaveText();
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn("text-sm text-muted-foreground", className)}
    >
      {text}
    </span>
  );
}

/**
 * The conflicts of a draft, as an alert each with the two ways out. `fields` is the sentence for a
 * conflict that touches fields, given their names.
 */
export function ConflictAlerts<K extends string>({
  conflicts,
  store,
  fields,
  className,
}: {
  conflicts: readonly Conflict<unknown, K>[];
  store: { resolve(key: K, choice: "theirs" | "mine"): void };
  fields: (names: string[]) => string;
  className: string;
}) {
  const t = useT();
  if (!conflicts.length) return null;
  return (
    <div className={className}>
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
          {c.touches.fields.length ? <p>{fields(c.touches.fields)}</p> : null}
        </Alert>
      ))}
    </div>
  );
}

/** The published state of the event's site, read again after saves and on `layout` events. */
export function usePublishedState() {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const store = useDraftStore();
  const qc = useQueryClient();
  const save = useSaveState();
  const query = useQuery({
    ...siteStatusQuery(org.id, event.id),
    enabled: store.site() !== null,
  });
  // A save changes what a publish would write.
  const last = useRef(save.status);
  useEffect(() => {
    if (save.status === "saved" && last.current !== "saved")
      void qc.invalidateQueries({ queryKey: siteKeys.status(org.id) });
    last.current = save.status;
  }, [save.status, qc, org.id]);
  return query;
}

/**
 * The published state of a site or an app in one mark: never published, or the live version and
 * whether the draft holds changes it does not. Under the desktop width the mark keeps the version
 * and an icon; the rest is in its tooltip and its accessible text.
 */
export function PublishStatus({
  live,
  unchanged,
  help,
}: {
  /** The live version; null when nothing was ever published (or it was unpublished). */
  live: number | null;
  /** Whether the draft equals the live version; undefined while that is not known. */
  unchanged: boolean | undefined;
  /** More about the state, for the tooltip. */
  help?: string;
}) {
  const t = useT();
  const detail =
    live === null || unchanged === undefined ? null : t(unchanged ? SH.current : SH.notPublished);
  const main = live === null ? t(SH.never) : t(SH.version, { version: live });
  const Icon = live === null ? CircleDashed : unchanged === false ? CircleDot : CircleCheck;
  const badge = (
    <Badge
      tone={live === null ? "neutral" : unchanged === false ? "warning" : "success"}
      data-testid="publish-status"
    >
      <Icon aria-hidden="true" />
      {main}
      {detail ? <span className="max-xl:sr-only"> · {detail}</span> : null}
    </Badge>
  );
  const tip = [detail ? `${main} · ${detail}` : null, help].filter(Boolean).join(". ");
  if (!tip) return <span className="flex max-sm:hidden">{badge}</span>;
  return (
    <Tooltip content={tip}>
      <span tabIndex={0} className="flex rounded-full max-sm:hidden">
        {badge}
      </span>
    </Tooltip>
  );
}

/** Undo and redo of the document the screen on show edits; nothing on a screen that edits none. */
export function SiteHistory() {
  const doc = useHistoryDoc();
  return doc ? <DocHistory doc={doc} /> : null;
}

function DocHistory({ doc }: { doc: DocKey }) {
  const { canUndo, canRedo } = useUndoState(doc);
  const { undo, redo } = useHistoryActions(doc);
  return <HistoryButtons canUndo={canUndo} canRedo={canRedo} onUndo={undo} onRedo={redo} />;
}

export function SiteHeader() {
  const t = useT();
  const diff = usePublishedState();
  // Subscribed: the live version changes without an edit (a publish made elsewhere is written to
  // the store after the published state is read again).
  const site = useSiteOrNull();
  const live = site?.liveVersion ?? null;
  const store = useDraftStore();
  const { conflicts } = useSaveState();
  // The top bar is one line, and the screen's title in it comes first: under the desktop width
  // the save state is only announced and the published state keeps its version and an icon.
  const bar = (
    <>
      <SaveStatus className="whitespace-nowrap max-xl:sr-only" />
      <SiteHistory />
      <SitePublishActions
        status={
          !site ? (
            <Badge tone="neutral" className="max-lg:hidden">
              {t(SH.noSite)}
            </Badge>
          ) : (
            <PublishStatus live={live} unchanged={diff.data?.unchanged} />
          )
        }
      />
    </>
  );
  return (
    <header>
      <h1 className="sr-only">{t(SH.title)}</h1>
      <HeaderEnd>{bar}</HeaderEnd>
      {conflicts.length ? (
        <div className="mb-4">
          <ConflictAlerts
            conflicts={conflicts}
            store={store}
            fields={(fields) => t(SH.conflictFields, { fields: fields.join(", ") })}
            className="flex flex-col gap-2"
          />
        </div>
      ) : null}
    </header>
  );
}
