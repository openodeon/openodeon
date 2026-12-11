/**
 * Versions: every published version, newest first, with who
 * published it, when, its note and what it changed; the live one marked. A version's changes
 * against the live one, a rollback that shows them first and leaves the draft as it is, and
 * unpublishing the site.
 */
import { msg } from "@openodeon/i18n";
import type { SiteDiff, SiteVersion } from "@openodeon/sdk";
import { Alert, Badge, Button, cn, Dialog, EmptyState, useToast } from "@openodeon/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ChevronDown, History, RotateCcw, Undo2, WifiOff } from "lucide-react";
import { useState } from "react";
import { api } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, PageHeader, useDocumentTitle, Loading } from "../../shell/page.tsx";
import { useDraftStore } from "../draft/context.tsx";
import { DiffChanges, DiffWarnings, diffSummary } from "./diff.tsx";
import { fullOrganizationQuery } from "../../auth/queries.ts";
import { siteVersionDiffQuery, siteVersionsQuery } from "../queries.ts";
import { useLiveMoved } from "./live.ts";
import { draftLookups, useFormNames } from "./publish-dialog.tsx";
import { UNPUBLISH, UnpublishDialog } from "./unpublish.tsx";

export const V = {
  title: msg("admin.site.publish.versions.title", "Versions"),
  empty: msg("admin.site.publish.versions.empty", "Nothing published yet."),
  emptyHint: msg(
    "admin.site.publish.versions.empty_hint",
    "Publish the website from the header: each publish appears here.",
  ),
  version: msg("admin.site.publish.versions.version", "Version {version}"),
  live: msg("admin.site.publish.versions.live", "Live"),
  by: msg("admin.site.publish.versions.by", "{when} by {who}"),
  byNobody: msg("admin.site.publish.versions.by_nobody", "{when}"),
  removedUser: msg("admin.site.publish.versions.removed_user", "a former member"),
  showChanges: msg("admin.site.publish.versions.show", "Changes"),
  hideChanges: msg("admin.site.publish.versions.hide", "Hide changes"),
  published: msg(
    "admin.site.publish.versions.published_with",
    "What this version changed when it was published",
  ),
  againstLive: msg(
    "admin.site.publish.versions.against_live",
    "What rolling back to it would change for visitors",
  ),
  rollback: msg("admin.site.publish.versions.rollback", "Roll back to this version"),
  rollbackTitle: msg(
    "admin.site.publish.versions.rollback_title",
    "Roll back to version {version}?",
  ),
  rollbackBody: msg(
    "admin.site.publish.versions.rollback_body",
    "Visitors will see the website as it was in version {version}. The editor is not changed: what you are working on stays, and the next publish puts it online.",
  ),
  rollbackConfirm: msg("admin.site.publish.versions.rollback_confirm", "Roll back"),
  rolledBack: msg(
    "admin.site.publish.versions.rolled_back",
    "Version {version} is live again. The editor still holds your latest changes.",
  ),
  cancel: UNPUBLISH.cancel,
  offline: msg(
    "admin.site.publish.versions.offline",
    "The website is offline: no version is live. Roll back to a version or publish to put it online.",
  ),
  loadMore: msg("admin.list.load_more", "Load more"),
};

export function useMemberNames() {
  const { org } = useOrg();
  const q = useQuery({
    ...fullOrganizationQuery(org.id),
    select: (o) => o.members,
    staleTime: 60_000,
    retry: false,
  });
  return (userId: string | null): string | null => {
    if (!userId) return null;
    const m = q.data?.find((x) => x.userId === userId);
    return m ? m.user.name || m.user.email : "";
  };
}

/** A stored diff summary, read as the diff it is. */
const storedDiff = (v: SiteVersion): SiteDiff | null => {
  const d = v.diffSummary as Partial<SiteDiff>;
  if (!d || !d.pages || !d.warnings) return null;
  return {
    from: null,
    to: v.version,
    hash: v.contentHash,
    unchanged: false,
    nextVersion: null,
    site: [],
    slugs: [],
    strings: [],
    blockers: [],
    ...d,
  } as SiteDiff;
};

export function VersionsScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  useDocumentTitle(t(V.title));
  const q = useInfiniteQuery(siteVersionsQuery(org.id, ctx.event.id));
  const versions = q.data?.pages.flatMap((p) => p.items) ?? [];
  const live = versions.find((v) => v.live) ?? null;
  const [unpublishing, setUnpublishing] = useState(false);
  const [unpublishError, setUnpublishError] = useState<unknown>(null);
  const toast = useToast();
  const liveMoved = useLiveMoved();
  const canPublish = can("site:publish");

  return (
    <>
      <PageHeader
        heading="h2"
        title={<span id="site-screen-title">{t(V.title)}</span>}
        actions={
          canPublish && live ? (
            <Button variant="outline" size="sm" onClick={() => setUnpublishing(true)}>
              <WifiOff aria-hidden="true" />
              <span>{t(UNPUBLISH.action)}</span>
            </Button>
          ) : null
        }
      />
      <section aria-labelledby="site-screen-title" className="flex max-w-4xl flex-col gap-4">
        {unpublishError ? <Alert tone="danger">{errorMessage(t, unpublishError)}</Alert> : null}
        {q.isLoading ? (
          <Loading shape="rows" />
        ) : q.error ? (
          <LoadError error={q.error} retry={() => void q.refetch()} />
        ) : !versions.length ? (
          <EmptyState
            icon={<History aria-hidden="true" />}
            title={t(V.empty)}
            description={t(V.emptyHint)}
          />
        ) : (
          <>
            {!live ? <Alert tone="warning">{t(V.offline)}</Alert> : null}
            <ol className="flex flex-col gap-2" aria-label={t(V.title)}>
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
        <UnpublishDialog
          open={unpublishing}
          onOpenChange={setUnpublishing}
          onConfirm={async () => {
            setUnpublishError(null);
            try {
              const r = await api.site.unpublish({ event: ctx.event.id });
              await liveMoved(r.liveVersion);
              toast({ title: t(UNPUBLISH.done), tone: "success" });
            } catch (err) {
              // On the screen, where it stays: a toast alone is gone before it is read.
              setUnpublishError(err);
            }
          }}
        />
      </section>
    </>
  );
}

function VersionRow({
  version: v,
  live,
  canPublish,
}: {
  version: SiteVersion;
  live: SiteVersion | null;
  canPublish: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const who = useMemberNames()(v.createdBy);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const stored = storedDiff(v);
  const when = f.dateTime(v.createdAt, ctx.timeZone);
  const panel = `version-${v.version}-changes`;
  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-surface p-3",
        v.live && "border-success/50 bg-success-soft/40",
      )}
      data-testid={`version-${v.version}`}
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
            <p className="whitespace-pre-wrap break-words text-sm" dir="auto">
              {v.note}
            </p>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {diffSummary(t, stored, v.version === 1)}
          </span>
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
              {live ? <Undo2 aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
              {t(V.rollback)}
            </Button>
          ) : null}
        </div>
      </div>
      {open ? (
        <div id={panel} className="flex flex-col gap-4 border-t pt-3">
          {!v.live && live ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t(V.againstLive)}</h3>
              <CompareWithLive from={live.version} to={v.version} />
            </div>
          ) : null}
          {stored ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t(V.published)}</h3>
              <StoredChanges diff={stored} first={v.version === 1} />
            </div>
          ) : null}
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

function StoredChanges({ diff, first }: { diff: SiteDiff; first: boolean }) {
  const store = useDraftStore();
  const ctx = useEventCtx();
  const { lookup } = draftLookups(store, ctx.locales);
  return <DiffChanges diff={diff} lookup={lookup} firstVersion={first} />;
}

/** The diff between two versions, from the server. */
function useVersionDiff(from: number | null, to: number, enabled = true) {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useQuery({ ...siteVersionDiffQuery(org.id, ctx.event.id, from, to), enabled });
}

function CompareWithLive({ from, to }: { from: number; to: number }) {
  const t = useT();
  const store = useDraftStore();
  const ctx = useEventCtx();
  const q = useVersionDiff(from, to);
  const { lookup, pageTitle } = draftLookups(store, ctx.locales);
  const formName = useFormNames(q.data);
  if (q.isLoading) return <Loading shape="text" />;
  if (q.error) return <Alert tone="danger">{errorMessage(t, q.error)}</Alert>;
  if (!q.data) return null;
  return (
    <div className="flex flex-col gap-4">
      <DiffChanges diff={q.data} lookup={lookup} />
      <DiffWarnings diff={q.data} lookup={lookup} pageTitle={pageTitle} formName={formName} />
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
  const liveMoved = useLiveMoved();
  const rollback = useWrite({
    run: async () => {
      const r = await api.site.rollback({ version }, { event: ctx.event.id });
      await liveMoved(r.liveVersion);
    },
    done: t(V.rolledBack, { version }),
    after: () => onOpenChange(false),
    failure: "inline",
  });
  const busy = rollback.isPending;
  const error = rollback.error;
  const run = () => rollback.mutate();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      size="lg"
      title={t(V.rollbackTitle, { version })}
      description={t(V.rollbackBody, { version })}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t(V.cancel)}
          </Button>
          <Button disabled={busy} onClick={() => void run()} data-testid="rollback-confirm">
            {t(V.rollbackConfirm)}
          </Button>
        </>
      }
    >
      {open && live !== null ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t(V.againstLive)}</h3>
          <CompareWithLive from={live} to={version} />
        </div>
      ) : null}
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
    </Dialog>
  );
}
