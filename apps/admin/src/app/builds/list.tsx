/**
 * The event's app builds: newest first, by platform and state, each with its version and
 * build number, where it goes, who started it and when. Drafts, from a person or an AI agent, wait
 * here for a person to start them. Read again every few seconds while one is in progress.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Select,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Hammer, Plus } from "lucide-react";
import type { AppIdentity } from "@openodeon/sdk";
import { useMemo, useState } from "react";
import { useInstanceAdmin } from "../../auth/instance.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "../../lists/data-list.tsx";
import { FilterBar, PageHeader, PrimaryActionButton, useDocumentTitle } from "../../shell/page.tsx";
import { useMemberNames } from "../../site/publish/versions.tsx";
import { appIdentityQuery } from "../queries.ts";
import { AI } from "../settings/identity.tsx";
import { PlatformMark } from "../settings/platform-icons.tsx";
import { ShareApp } from "../settings/share-app.tsx";
import { AS } from "../settings/shared.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { eventSettingsPaths } from "../../event-settings/tabs.tsx";
import { isFinal, type BuildState } from "./model.ts";
import { buildsQuery } from "./queries.ts";
import { BS, BuildStateBadge } from "./strings.tsx";

export const BL = {
  ring: msg("admin.app.builds.ring", "Rollout ring: {ring}"),
  platform: msg("admin.app.builds.col.platform", "Platform"),
  new: msg("admin.app.builds.new", "New build"),
  allPlatforms: msg("admin.app.builds.all_platforms", "All platforms"),
  allStates: msg("admin.app.builds.all_states", "All states"),
  colBuild: msg("admin.app.builds.col.build", "Build"),
  colState: msg("admin.app.builds.col.state", "State"),
  colTarget: msg("admin.app.builds.col.target", "For"),
  colShell: msg("admin.app.builds.col.shell", "Shell"),
  colStarted: msg("admin.app.builds.col.started", "Started"),
  versionBuild: msg("admin.app.builds.version_build", "{version} ({build})"),
  versionPending: msg("admin.app.builds.version_pending", "Version set at start"),
  byRollout: msg("admin.app.builds.by_rollout", "A rollout"),
  notStarted: msg("admin.app.builds.not_started", "Not started"),
  startedBy: msg("admin.app.builds.started_by", "{who}, {when}"),
  empty: msg("admin.app.builds.empty", "No build yet."),
  emptyHint: msg(
    "admin.app.builds.empty_hint",
    "Start with a dry run: it needs no store account and checks the app builds with your content.",
  ),
  apiOffDomainTitle: msg(
    "admin.app.builds.api_off_domain.title",
    "Add a domain before the first store build",
  ),
  apiOffDomain: msg(
    "admin.app.builds.api_off_domain",
    "A build started now calls this install at {url}, and keeps that address for as long as it is installed. Built on a domain of your own, the app calls it there instead, so it follows you with a DNS change if you move to another install. Without one, only this install's forwarding sends it on after a move.",
  ),
  apiAddDomain: msg("admin.app.builds.api_add_domain", "Add a domain"),
  apiRefusedTitle: msg(
    "admin.app.builds.api_refused.title",
    "Your domain does not answer the app's requests",
  ),
  apiRefused: {
    unreachable: msg(
      "admin.app.builds.api_refused.unreachable",
      "The app would call {url}, which could not be reached ({detail}).",
    ),
    status: msg(
      "admin.app.builds.api_refused.status",
      "The app would call {url}, which answered {status} instead of the event.",
    ),
    not_this_event: msg(
      "admin.app.builds.api_refused.not_this_event",
      "The app would call {url}, which answers, but not with this event from this install.",
    ),
  },
  apiRefusedFix: msg(
    "admin.app.builds.api_refused.fix",
    "If a proxy or CDN of yours serves the domain, check that it passes /_/api on to this install; if none does, tell the operator. Or remove the domain: the app then calls this install directly. The build starts once the domain answers.",
  ),
  apiDomains: msg("admin.app.builds.api_domains", "Open the domains"),
  apiBuiltElsewhere: msg(
    "admin.app.builds.api_built_elsewhere",
    "Apps already in stores were built on {url}. They move to {next} by themselves once it answers there.",
  ),
};

/**
 * A build that did not start because the event's domain did not answer the event's pointer
 * (`api_domain_unreachable`): what failed, and the fix.
 */
export function ApiDomainRefusal({ details }: { details: Record<string, unknown> }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const reason =
    details.reason === "status" || details.reason === "not_this_event"
      ? details.reason
      : "unreachable";
  return (
    <Alert
      tone="danger"
      title={t(BL.apiRefusedTitle)}
      action={
        can("settings:manage") ? (
          <Button asChild size="sm" variant="outline">
            <Link to={eventSettingsPaths(org.slug, ctx.event.slug).domains}>
              {t(BL.apiDomains)}
            </Link>
          </Button>
        ) : undefined
      }
    >
      <p data-testid="build-api-refused">
        {t(BL.apiRefused[reason], {
          url: String(details.url ?? ""),
          detail: String(details.detail ?? ""),
          status: String(details.status ?? ""),
        })}
      </p>
      <p>{t(BL.apiRefusedFix)}</p>
    </Alert>
  );
}

/**
 * Where a build's app reaches the API: a warning while the event has no domain of its
 * own, and a note when uploaded builds have another address than a build started now.
 */
export function ApiAddressNotice({ api: a }: { api: AppIdentity["api"] }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  if (!a.onDomain) {
    return (
      <Alert
        tone="warning"
        title={t(BL.apiOffDomainTitle)}
        action={
          can("settings:manage") ? (
            <Button asChild size="sm" variant="outline">
              <Link to={eventSettingsPaths(org.slug, ctx.event.slug).domains}>
                {t(BL.apiAddDomain)}
              </Link>
            </Button>
          ) : undefined
        }
      >
        {t(BL.apiOffDomain, { url: a.url })}
      </Alert>
    );
  }
  const old = [a.built.ios, a.built.android].find((u) => u !== null && u !== a.url);
  return old ? <Alert>{t(BL.apiBuiltElsewhere, { url: old, next: a.url })}</Alert> : null;
}

const STATES: BuildState[] = [
  "draft",
  "requested",
  "claimed",
  "building",
  "built",
  "uploaded",
  "failed",
  "cancelled",
];

export function BuildsScreen() {
  const instanceAdmin = useInstanceAdmin();
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const memberName = useMemberNames();
  useDocumentTitle(t(BS.title));
  const [platform, setPlatform] = useState("");
  const [state, setState] = useState("");
  const identity = useQuery(appIdentityQuery(org.id, ctx.event.id));
  const params = {
    event: ctx.event.id,
    ...(platform ? { platform: platform as "ios" | "android" } : {}),
    ...(state ? { state: state as BuildState } : {}),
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
        badge={
          instanceAdmin && identity.data ? (
            <Badge tone="neutral">{t(BL.ring, { ring: t(AI.ringName[identity.data.ring]) })}</Badge>
          ) : undefined
        }
        actions={<ShareApp />}
        primaryAction={
          can("builds:write") ? (
            <PrimaryActionButton asChild>
              <Link to={paths.build("new")} data-testid="build-new">
                <Plus aria-hidden="true" />
                <span>{t(BL.new)}</span>
              </Link>
            </PrimaryActionButton>
          ) : null
        }
      />
      <div className="flex flex-col gap-3">
        {identity.data ? <ApiAddressNotice api={identity.data.api} /> : null}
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
          <Select
            aria-label={t(BL.colState)}
            value={state}
            onChange={(e) => setState(e.target.value)}
            className="w-auto"
          >
            <option value="">{t(BL.allStates)}</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {t(BS.state[s])}
              </option>
            ))}
          </Select>
        </FilterBar>
        {q.isLoading ? (
          <div className="flex justify-center p-8">
            <Spinner />
          </div>
        ) : q.error ? (
          <Alert
            tone="danger"
            action={
              <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
                {t(DL.retry)}
              </Button>
            }
          >
            {errorMessage(t, q.error)}
          </Alert>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Hammer />}
            title={platform || state ? t(DL.noMatch) : t(BL.empty)}
            description={platform || state ? undefined : t(BL.emptyHint)}
          />
        ) : (
          <>
            <Table>
              <THead>
                <Tr>
                  <Th>{t(BL.colBuild)}</Th>
                  <Th>{t(BL.colState)}</Th>
                  <Th className="hidden md:table-cell">{t(BL.colTarget)}</Th>
                  <Th className="hidden lg:table-cell">{t(BL.colShell)}</Th>
                  <Th>{t(BL.colStarted)}</Th>
                </Tr>
              </THead>
              <TBody>
                {items.map((b) => {
                  const who = b.rolloutId ? t(BL.byRollout) : memberName(b.requestedBy);
                  return (
                    <Tr key={b.id} data-testid="build-row">
                      <Td className="min-w-44">
                        <Link
                          to={paths.build(b.id)}
                          className="flex items-center gap-2 font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          <PlatformMark platform={b.platform} />
                          <span className="tabular-nums">
                            {b.version && b.buildNumber !== null
                              ? t(BL.versionBuild, { version: b.version, build: b.buildNumber })
                              : (b.version ?? t(BL.versionPending))}
                          </span>
                        </Link>
                      </Td>
                      <Td>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <BuildStateBadge state={b.state} />
                          {b.dryRun ? <Badge tone="neutral">{t(BS.dryRun)}</Badge> : null}
                          {b.reviewStatus ? (
                            <Badge tone={b.reviewStatus === "rejected" ? "danger" : "info"}>
                              {t(BS.review[b.reviewStatus])}
                            </Badge>
                          ) : null}
                        </span>
                      </Td>
                      <Td className="hidden md:table-cell">
                        {b.dryRun ? "–" : t(BS.target[b.target])}
                      </Td>
                      <Td className="hidden font-mono text-xs lg:table-cell">{b.shellVersion}</Td>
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
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span role="status">{t(DL.shown, { count: items.length })}</span>
              {q.hasNextPage ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void q.fetchNextPage()}
                  disabled={q.isFetchingNextPage}
                >
                  {t(DL.loadMore)}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </>
  );
}
