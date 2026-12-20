/**
 * The one way to start a build after a platform's first: a button on the builds screen that asks
 * which platforms to build, and nothing else. Each platform says what it will make (the version
 * and build number, and where it goes) as a fact: the server chooses both. A platform that is not
 * set up, or that is building already, cannot be chosen and says why. A start the server refuses
 * says what to fix under its platform (refusals.tsx), and the other platform's build still starts.
 */
import { msg } from "@openodeon/i18n";
import type { AppIdentity, Build } from "@openodeon/sdk";
import { Alert, Button, Checkbox, Dialog, cn, useToast } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, Hammer } from "lucide-react";
import { useState } from "react";
import { OdeonApiError } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading } from "../../shell/page.tsx";
import { appIdentityQuery, appKeys } from "../queries.ts";
import { PlatformLogo } from "../settings/platform-icons.tsx";
import { RequirementList } from "../settings/requirements.tsx";
import { AS } from "../settings/shared.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { LN } from "./lanes.tsx";
import { nextBuildNumber, nextTarget, type Platform } from "./model.ts";
import { buildKeys, latestBuildsQuery, startBuild } from "./queries.ts";
import { StartRefusal } from "./refusals.tsx";
import { BS } from "./strings.tsx";

export const NB = {
  open: msg("admin.app.builds.new", "New build"),
  title: msg("admin.app.builds.new_title", "New build"),
  help: msg(
    "admin.app.builds.new_help",
    "Choose what to build. The build takes the app, its design and content as published now.",
  ),
  makes: msg("admin.app.builds.new_makes", "Version {version} ({build}) · {where}"),
  fileHelp: msg(
    "admin.app.builds.new_file_help",
    "Google Play does not take this app's builds from here yet. Download the file from the list of builds when it is built.",
  ),
  notSetUp: msg("admin.app.builds.new_not_set_up", "Not set up yet."),
  busy: msg("admin.app.builds.new_busy", "A build is in progress."),
  startedOne: msg("admin.app.builds.new_started_one", "Started."),
  start: msg(
    "admin.app.builds.new_start",
    "{count, plural, =0 {Start the build} one {Start the build} other {Start # builds}}",
  ),
  starting: msg("admin.app.builds.new_starting", "Starting…"),
  cancel: msg("admin.app.builds.new_cancel", "Cancel"),
  started: msg(
    "admin.app.builds.new_started",
    "{count, plural, one {Build started.} other {# builds started.}}",
  ),
};

const PLATFORMS = ["ios", "android"] as const;
const RUNNING: readonly Build["state"][] = ["requested", "claimed", "building"];

/** What a platform's row says and whether it can be chosen. */
function rowOf(platform: Platform, identity: AppIdentity, builds: readonly Build[]) {
  const missing = identity.missing[platform];
  const target = nextTarget(builds, platform, missing);
  // The file of a first upload needs no Play account.
  const lacking =
    target === "file" ? missing.filter((c) => c !== "credentials.play_service_account") : missing;
  const busy = builds.some(
    (b) => b.platform === platform && b.promotes === null && RUNNING.includes(b.state),
  );
  return {
    platform,
    target,
    build: nextBuildNumber(builds, platform),
    state: lacking.length ? ("setup" as const) : busy ? ("busy" as const) : ("ready" as const),
  };
}

/** The button of the builds screen, for a person who may start builds. */
export function NewBuild() {
  const t = useT();
  const { can } = useOrg();
  const [open, setOpen] = useState(false);
  if (!can("builds:write") || !can("builds:start")) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)} data-testid="build-new">
        <Hammer aria-hidden="true" />
        {t(NB.open)}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t(NB.title)} description={t(NB.help)}>
        {open ? <NewBuildForm close={() => setOpen(false)} /> : null}
      </Dialog>
    </>
  );
}

function NewBuildForm({ close }: { close: () => void }) {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const identity = useQuery(appIdentityQuery(org.id, event.id));
  const builds = useQuery(latestBuildsQuery(org.id, event.id));
  if (identity.isLoading || builds.isLoading) return <Loading shape="form" />;
  if (identity.error || !identity.data)
    return <LoadError error={identity.error} retry={() => void identity.refetch()} />;
  if (builds.error || !builds.data)
    return <LoadError error={builds.error} retry={() => void builds.refetch()} />;
  return <Platforms identity={identity.data} builds={builds.data.items} close={close} />;
}

function Platforms({
  identity,
  builds,
  close,
}: {
  identity: AppIdentity;
  builds: readonly Build[];
  close: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = useAppPaths();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const rows = PLATFORMS.map((p) => rowOf(p, identity, builds));
  // Every platform that can be built is chosen: the common case is one click.
  const [picked, setPicked] = useState<ReadonlySet<Platform>>(
    () => new Set(rows.filter((r) => r.state === "ready").map((r) => r.platform)),
  );
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState<Partial<Record<Platform, unknown>>>({});
  const [done, setDone] = useState<ReadonlySet<Platform>>(new Set());
  const chosen = rows.filter(
    (r) => r.state === "ready" && picked.has(r.platform) && !done.has(r.platform),
  );
  const start = async () => {
    setPending(true);
    setRefused({});
    const failed: Partial<Record<Platform, unknown>> = {};
    const started = new Set(done);
    // One after the other: both take the same version, which the first may raise.
    for (const { platform } of chosen) {
      try {
        await startBuild(event.id, platform);
        started.add(platform);
      } catch (e) {
        failed[platform] = e;
      }
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: buildKeys.lists(org.id) }),
      qc.invalidateQueries({ queryKey: appKeys.identity(org.id, event.id) }),
    ]);
    setPending(false);
    const count = started.size - done.size;
    if (count) toast({ title: t(NB.started, { count }), tone: "success" });
    if (Object.keys(failed).length === 0) return close();
    setDone(started);
    setRefused(failed);
  };
  return (
    <>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => {
          const name = t(r.platform === "ios" ? AS.ios : AS.android);
          const started = done.has(r.platform);
          const ready = r.state === "ready" && !started;
          const error = refused[r.platform];
          const lacking =
            error instanceof OdeonApiError && error.code === "build_incomplete"
              ? ((error.details.missing as string[] | undefined) ?? [])
              : null;
          return (
            <li key={r.platform} className="flex flex-col gap-2">
              <label
                data-testid={`new-build-${r.platform}`}
                data-state={started ? "started" : r.state}
                className={cn(
                  "flex items-center gap-3 rounded-lg border p-3",
                  ready
                    ? "cursor-pointer hover:bg-muted/50 has-checked:border-primary has-checked:bg-primary/5"
                    : "bg-muted/40",
                )}
              >
                <Checkbox
                  checked={ready && picked.has(r.platform)}
                  disabled={!ready || pending}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setPicked((x) => {
                      const next = new Set(x);
                      if (on) next.add(r.platform);
                      else next.delete(r.platform);
                      return next;
                    });
                  }}
                />
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-surface">
                  <PlatformLogo platform={r.platform} className="size-5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{name}</span>
                  <span className="text-sm text-muted-foreground">
                    {started ? (
                      <span className="inline-flex items-center gap-1 text-success">
                        <Check className="size-3.5" aria-hidden="true" />
                        {t(NB.startedOne)}
                      </span>
                    ) : r.state === "setup" ? (
                      t(NB.notSetUp)
                    ) : r.state === "busy" ? (
                      t(NB.busy)
                    ) : (
                      t(NB.makes, {
                        version: identity.version,
                        build: String(r.build),
                        where: t(r.target === "file" ? BS.where.file : BS.where[r.platform]),
                      })
                    )}
                  </span>
                </span>
                {r.state === "setup" ? (
                  <Link to={paths.lane(r.platform)} className="shrink-0 text-sm ui-link">
                    {t(LN.setUp, { platform: name })}
                  </Link>
                ) : null}
              </label>
              {ready && r.target === "file" && picked.has(r.platform) && !error ? (
                <p className="ps-1 text-sm text-muted-foreground">{t(NB.fileHelp)}</p>
              ) : null}
              {lacking ? (
                <Alert tone="warning" title={t(LN.notReady)}>
                  <RequirementList platform={r.platform} missing={lacking} only />
                </Alert>
              ) : error ? (
                <StartRefusal
                  error={error}
                  platform={r.platform}
                  appId={
                    (r.platform === "ios" ? identity.iosBundleId : identity.androidApplicationId) ??
                    "–"
                  }
                  stepName={(id) => t(LN.step[id][r.platform])}
                  onOpen={() => void navigate({ to: paths.lane(r.platform) })}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={close} disabled={pending}>
          {t(NB.cancel)}
        </Button>
        <Button
          onClick={() => void start()}
          disabled={pending || chosen.length === 0}
          data-testid="new-build-start"
        >
          {pending ? t(NB.starting) : t(NB.start, { count: chosen.length })}
        </Button>
      </div>
    </>
  );
}
