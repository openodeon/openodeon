/**
 * The app's versions, as the site's: every published version, newest first, with who
 * published it, when, its note and what it changed; the live one marked; a version's changes
 * against the live one, and a rollback that shows them first and leaves the draft and the
 * operational controls as they are. There is no unpublish: maintenance mode is the lever.
 */
import { findBlock } from "@openodeon/document";
import { msg } from "@openodeon/i18n";
import type { AppDiff, AppVersion } from "@openodeon/sdk";
import { Alert, Badge, Button, cn, Dialog, EmptyState } from "@openodeon/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ChevronDown, History, Undo2 } from "lucide-react";
import { useState } from "react";
import { api } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, PageHeader, useDocumentTitle, Loading } from "../../shell/page.tsx";
import { useMemberNames, V } from "../../site/publish/versions.tsx";
import { useAppStore } from "../draft/context.tsx";
import {
  AppDiffChanges,
  appDiffSummary,
  AppDiffWarnings,
  AD,
  type ScreenBlockLookup,
} from "./diff.tsx";
import { appVersionDiffQuery, appVersionsQuery } from "../queries.ts";
import { useAppLiveMoved } from "./live.ts";

const AV = {
  // Not "Versions" alone: the app also has the versions of its builds and of its shell.
  title: msg("admin.app.publish.versions.title", "Published versions"),
  emptyHint: msg(
    "admin.app.publish.versions.empty_hint",
    "Publish the app from the header: each publish appears here. Until then, phones get the default app.",
  ),
  againstLive: msg(
    "admin.app.publish.versions.against_live",
    "What rolling back to it would change on phones",
  ),
  rollbackBody: msg(
    "admin.app.publish.versions.rollback_body",
    "Phones will get the app as it was in version {version}. The editor is not changed: what you are working on stays, and the next publish sends it.",
  ),
};

/** A stored diff summary, read as the diff it is. */
const storedDiff = (v: AppVersion): AppDiff | null => {
  const d = v.diffSummary as Partial<AppDiff>;
  if (!d || !d.screens || !d.warnings) return null;
  return {
    from: null,
    to: v.version,
    hash: v.contentHash,
    unchanged: false,
    nextVersion: null,
    app: [],
    strings: [],
    blockers: [],
    ...d,
  } as AppDiff;
};

function useLookup(): ScreenBlockLookup {
  const store = useAppStore();
  return (screenId, blockId) =>
    findBlock(store.app()?.screens.find((s) => s.id === screenId)?.blocks ?? [], blockId) ?? null;
}

export function AppVersionsScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  useDocumentTitle(t(AV.title));
  const q = useInfiniteQuery(appVersionsQuery(org.id, ctx.event.id));
  const versions = q.data?.pages.flatMap((p) => p.items) ?? [];
  const live = versions.find((v) => v.live) ?? null;
  const canPublish = can("app:publish");
  return (
    <>
      <PageHeader heading="h2" title={<span id="app-screen-title">{t(AV.title)}</span>} />
      <section aria-labelledby="app-screen-title" className="flex max-w-4xl flex-col gap-4">
        {q.isLoading ? (
          <Loading shape="rows" />
        ) : q.error ? (
          <LoadError error={q.error} retry={() => void q.refetch()} />
        ) : !versions.length ? (
          <EmptyState
            icon={<History aria-hidden="true" />}
            title={t(V.empty)}
            description={t(AV.emptyHint)}
          />
        ) : (
          <>
            <ol className="flex flex-col gap-2" aria-label={t(AV.title)}>
              {versions.map((v) => (
                <VersionRow key={v.version} version={v} live={live} canPublish={canPublish} />
              ))}
            </ol>
            {q.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                disabled={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {t(V.loadMore)}
              </Button>
            ) : null}
          </>
        )}
      </section>
    </>
  );
}

function VersionRow({
  version: v,
  live,
  canPublish,
}: {
  version: AppVersion;
  live: AppVersion | null;
  canPublish: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const who = useMemberNames()(v.createdBy);
  const lookup = useLookup();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const stored = storedDiff(v);
  const when = f.dateTime(v.createdAt, ctx.timeZone);
  const panel = `app-version-${v.version}-changes`;
  const summary = appDiffSummary(t, stored, v.version === 1);
  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-surface p-3",
        v.live && "border-success/50 bg-success-soft/40",
      )}
      data-testid={`app-version-${v.version}`}
      data-live={v.live || undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t(V.version, { version: v.version })}</span>
            {v.live ? <Badge tone="success">{t(V.live)}</Badge> : null}
          </span>
          <span className="text-xs text-muted-foreground">
            {who === null
              ? t(V.byNobody, { when })
              : t(V.by, { when, who: who || t(V.removedUser) })}
          </span>
          {v.note ? (
            <p className="text-sm break-words whitespace-pre-wrap" dir="auto">
              {v.note}
            </p>
          ) : null}
          {summary ? <span className="text-xs text-muted-foreground">{summary}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen((o) => !o)}
          >
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "transition-transform motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
            {open ? t(V.hideChanges) : t(V.showChanges)}
          </Button>
          {canPublish && !v.live ? (
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
              <Undo2 aria-hidden="true" />
              {t(V.rollback)}
            </Button>
          ) : null}
        </div>
      </div>
      {open ? (
        <div id={panel} className="flex flex-col gap-4 border-t pt-3">
          {!v.live && live ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t(AV.againstLive)}</h3>
              <CompareWithLive from={live.version} to={v.version} />
            </div>
          ) : null}
          {stored ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t(V.published)}</h3>
              <AppDiffChanges diff={stored} lookup={lookup} firstVersion={v.version === 1} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t(AD.nothing)}</p>
          )}
        </div>
      ) : null}
      <RollbackDialog
        open={confirming}
        onOpenChange={setConfirming}
        version={v.version}
        live={live?.version ?? null}
      />
    </li>
  );
}

function CompareWithLive({ from, to }: { from: number; to: number }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const lookup = useLookup();
  const q = useQuery(appVersionDiffQuery(org.id, ctx.event.id, from, to));
  if (q.isLoading) return <Loading shape="text" />;
  if (q.error) return <Alert tone="danger">{errorMessage(t, q.error)}</Alert>;
  if (!q.data) return null;
  return (
    <div className="flex flex-col gap-4">
      <AppDiffChanges diff={q.data} lookup={lookup} />
      <AppDiffWarnings diff={q.data} />
    </div>
  );
}

function RollbackDialog({
  open,
  onOpenChange,
  version,
  live,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  version: number;
  live: number | null;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const liveMoved = useAppLiveMoved();
  const rollback = useWrite({
    run: async () => {
      const r = await api.app.rollback({ version }, { event: ctx.event.id });
      await liveMoved(r.liveVersion);
    },
    done: t(V.rolledBack, { version }),
    after: () => onOpenChange(false),
    failure: "inline",
  });
  const busy = rollback.isPending;
  const error = rollback.error;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      size="lg"
      title={t(V.rollbackTitle, { version })}
      description={t(AV.rollbackBody, { version })}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t(V.cancel)}
          </Button>
          <Button
            disabled={busy}
            onClick={() => rollback.mutate()}
            data-testid="app-rollback-confirm"
          >
            {t(V.rollbackConfirm)}
          </Button>
        </>
      }
    >
      {open && live !== null ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t(AV.againstLive)}</h3>
          <CompareWithLive from={live} to={version} />
        </div>
      ) : null}
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
    </Dialog>
  );
}
