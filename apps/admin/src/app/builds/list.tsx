/**
 * The event's app builds. The button on top starts a build of one platform or both
 * (new-build.tsx). Then a card for each platform with how far it is on its way to its store and
 * the link to its steps (lanes.tsx); below, every build there was: newest first, each with its
 * version and build number, how it ended or where it is, the file to download when it kept one,
 * who started it and when. Read again every few seconds while one is in progress.
 */
import { msg } from "@openodeon/i18n";
import { Alert, Badge, EmptyState, Select, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Hammer } from "lucide-react";
import type { AppIdentity } from "@openodeon/sdk";
import { useMemo, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL, ListError, ListFooter } from "../../lists/data-list.tsx";
import { FilterBar, PageHeader, useDocumentTitle, Loading } from "../../shell/page.tsx";
import { useMemberNames } from "../../site/publish/versions.tsx";
import { appIdentityQuery } from "../queries.ts";
import { PlatformMark } from "../settings/platform-icons.tsx";
import { ShareApp } from "../settings/share-app.tsx";
import { AS } from "../settings/shared.tsx";
import { ArtifactDownload } from "./artifact.tsx";
import { BuildLanes } from "./lanes.tsx";
import { isFinal } from "./model.ts";
import { NewBuild } from "./new-build.tsx";
import { buildsQuery } from "./queries.ts";
import { BS, BuildStateBadge } from "./strings.tsx";

export const BL = {
  platform: msg("admin.app.builds.col.platform", "Platform"),
  allPlatforms: msg("admin.app.builds.all_platforms", "All platforms"),
  colBuild: msg("admin.app.builds.col.build", "Build"),
  colState: msg("admin.app.builds.col.state", "State"),
  file: msg("admin.app.builds.file", "To upload by hand"),
  colStarted: msg("admin.app.builds.col.started", "Started"),
  versionBuild: msg("admin.app.builds.version_build", "{version} ({build})"),
  versionPending: msg("admin.app.builds.version_pending", "Version set at start"),
  byRollout: msg("admin.app.builds.by_rollout", "A rollout"),
  notStarted: msg("admin.app.builds.not_started", "Not started"),
  startedBy: msg("admin.app.builds.started_by", "{who}, {when}"),
  empty: msg("admin.app.builds.empty", "No build yet."),
  emptyHint: msg(
    "admin.app.builds.empty_hint",
    "The steps above make each platform's first build.",
  ),
  history: msg("admin.app.builds.history", "All builds"),
  apiBuiltElsewhere: msg(
    "admin.app.builds.api_built_elsewhere",
    "Apps already in stores were built on {url}. They move to {next} by themselves once it answers there.",
  ),
};

/**
 * A note when uploaded builds have another API address than a build started now: the event's
 * domain became its address since. Nothing for an event without a domain of its own.
 */
export function ApiAddressNotice({ api: a }: { api: AppIdentity["api"] }) {
  const t = useT();
  if (!a.onDomain) return null;
  const old = [a.built.ios, a.built.android].find((u) => u !== null && u !== a.url);
  return old ? <Alert>{t(BL.apiBuiltElsewhere, { url: old, next: a.url })}</Alert> : null;
}

export function BuildsScreen() {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const memberName = useMemberNames();
  useDocumentTitle(t(BS.title));
  const [platform, setPlatform] = useState("");
  const identity = useQuery(appIdentityQuery(org.id, ctx.event.id));
  const params = {
    event: ctx.event.id,
    ...(platform ? { platform: platform as "ios" | "android" } : {}),
  };
  const q = useInfiniteQuery({
    ...buildsQuery(org.id, params),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.pages.some((p) =>
        p.items.some((b) => b.state !== "draft" && !isFinal(b.state)),
      )
        ? 4000
        : false,
  });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  return (
    <>
      <PageHeader
        title={t(BS.title)}
        actions={
          <>
            <ShareApp />
            <NewBuild />
          </>
        }
      />
      <div className="flex flex-col gap-3">
        {identity.data ? <ApiAddressNotice api={identity.data.api} /> : null}
        <BuildLanes />
        <h2 className="mt-4 text-base leading-tight font-semibold">{t(BL.history)}</h2>
        <FilterBar className="flex flex-wrap items-end gap-2">
          <Select
            aria-label={t(BL.platform)}
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className="w-auto"
          >
            <option value="">{t(BL.allPlatforms)}</option>
            <option value="ios">{t(AS.ios)}</option>
            <option value="android">{t(AS.android)}</option>
          </Select>
        </FilterBar>
        {q.isLoading ? (
          <Loading shape="table" />
        ) : q.error ? (
          <ListError error={q.error} retry={() => void q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Hammer />}
            title={platform ? t(DL.noMatch) : t(BL.empty)}
            description={platform ? undefined : t(BL.emptyHint)}
          />
        ) : (
          <>
            <Table>
              <THead>
                <Tr>
                  <Th>{t(BL.colBuild)}</Th>
                  <Th>{t(BL.colState)}</Th>
                  <Th>{t(BL.colStarted)}</Th>
                </Tr>
              </THead>
              <TBody>
                {items.map((b) => {
                  const who = b.rolloutId ? t(BL.byRollout) : memberName(b.requestedBy);
                  // The store file a build kept, for a person to upload.
                  const kept =
                    b.target === "file" && b.state === "built"
                      ? b.artifacts.find((a) => a.stored)
                      : undefined;
                  return (
                    <Tr key={b.id} data-testid="build-row">
                      <Td className="min-w-44">
                        <span className="flex items-center gap-2 font-medium">
                          <PlatformMark platform={b.platform} />
                          <span className="tabular-nums">
                            {b.version && b.buildNumber !== null
                              ? t(BL.versionBuild, { version: b.version, build: b.buildNumber })
                              : (b.version ?? t(BL.versionPending))}
                          </span>
                        </span>
                      </Td>
                      <Td>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <BuildStateBadge state={b.state} />
                          {b.dryRun ? <Badge tone="neutral">{t(BS.dryRun)}</Badge> : null}
                          {b.promotes ? <Badge tone="neutral">{t(BS.promotion)}</Badge> : null}
                          {b.target === "file" && !b.dryRun ? (
                            <Badge tone="neutral">{t(BL.file)}</Badge>
                          ) : null}
                          {b.reviewStatus ? (
                            <Badge tone={b.reviewStatus === "rejected" ? "danger" : "info"}>
                              {t(BS.review[b.reviewStatus])}
                            </Badge>
                          ) : null}
                        </span>
                        {kept ? (
                          <div className="mt-2">
                            <ArtifactDownload build={b} name={kept.name} />
                          </div>
                        ) : null}
                      </Td>
                      <Td className="text-sm whitespace-nowrap text-muted-foreground">
                        {b.requestedAt
                          ? who
                            ? t(BL.startedBy, { who, when: f.relative(b.requestedAt) })
                            : f.relative(b.requestedAt)
                          : t(BL.notStarted)}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <ListFooter status={t(DL.shown, { count: items.length })} q={q} />
          </>
        )}
      </div>
    </>
  );
}
