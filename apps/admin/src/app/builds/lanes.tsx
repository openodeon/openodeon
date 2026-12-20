/**
 * The way from nothing to the stores: one lane for iOS and one for Android, each a list of
 * numbered steps with where the event stands on it (`steps.ts`). The builds screen shows a card
 * for each lane, with its progress and its next step; a lane's steps are a page of their own. A
 * step opens in place: the few fields or credentials it needs with where to find them, the button
 * that makes its first build, or, for review, the button that sends a build the store already has
 * without building it again. The lanes do not wait for each other. The builds after the first are
 * started from the builds screen (new-build.tsx).
 *
 * A build has no page of its own: its step says that it is in progress, with the button that
 * cancels it, then how it ended. A start the server refuses says what to fix and where
 * (refusals.tsx). A build that failed is nothing the organizer set wrong, since those are refused
 * at the start: the step says so and offers to start again.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { androidApplicationId, iosBundleId, urlScheme } from "@openodeon/schema";
import type { AppIdentity, AppIdentityInput, Build } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Progress,
  Switch,
  Textarea,
  cn,
  useFieldControl,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Ban, Check, ChevronDown, Loader2, Play, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api, errorCode, OdeonApiError } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import {
  appIdentityQuery,
  appKeys,
  pushCredentialsQuery,
  storeCredentialsQuery,
} from "../queries.ts";
import { CC } from "../settings/credential-card.tsx";
import { identityApi, type StoreCredentialKind } from "../settings/identity-api.ts";
import { AI, fingerprintError, fingerprintList } from "../settings/identity.tsx";
import { PlatformLogo } from "../settings/platform-icons.tsx";
import { PushCredentialCard } from "../settings/push.tsx";
import { RequirementList } from "../settings/requirements.tsx";
import { APPLE_ID } from "../settings/secrets.ts";
import { AS, CredentialsForbidden } from "../settings/shared.tsx";
import { StoreCredentialCard } from "../settings/store.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { ArtifactDownload } from "./artifact.tsx";
import { isFinal, nextBuildNumber, nextTarget, type Platform } from "./model.ts";
import { buildKeys, latestBuildsQuery, startBuild } from "./queries.ts";
import { lane as laneOf, STEP_REQUIREMENTS, type Lane, type Step, type StepId } from "./steps.ts";
import { StartRefusal } from "./refusals.tsx";
import { BS } from "./strings.tsx";

type ByPlatform = Record<Platform, MessageDescriptor>;
const both = (m: MessageDescriptor): ByPlatform => ({ ios: m, android: m });

export const LN = {
  title: msg("admin.app.lanes.title", "Get the app into the stores"),
  help: msg(
    "admin.app.lanes.help",
    "Each platform has its own steps. Finish one platform, then the other, or work on both.",
  ),
  progress: msg("admin.app.lanes.progress", "{done} of {total} steps"),
  notStarted: msg("admin.app.lanes.not_started", "Not started"),
  setUp: msg("admin.app.lanes.set_up", "Set up {platform}"),
  continue: msg("admin.app.lanes.continue", "Continue"),
  view: msg("admin.app.lanes.view", "View the steps"),
  optional: msg("admin.app.lanes.optional", "Optional"),
  next: msg("admin.app.lanes.next", "Next"),
  done: msg("admin.app.lanes.done", "Done"),
  running: msg("admin.app.lanes.running", "In progress"),
  failed: msg("admin.app.lanes.failed", "Failed"),
  step: {
    basics: both(msg("admin.app.lanes.step.basics", "App basics")),
    connect: {
      ios: msg("admin.app.lanes.step.connect.ios", "Connect Apple"),
      android: msg("admin.app.lanes.step.connect.android", "Connect Google Play"),
    },
    first: both(msg("admin.app.lanes.step.first", "First upload, by hand")),
    push: both(msg("admin.app.lanes.step.push", "Notifications")),
    // Only the iOS lane has this step.
    testers: both(msg("admin.app.lanes.step.testers.ios", "Build for TestFlight")),
    review: {
      ios: msg("admin.app.lanes.step.review.ios", "Send for App Store review"),
      android: msg("admin.app.lanes.step.review.android", "Send for Play review"),
    },
    // Only the Android lane has this step.
    links: both(msg("admin.app.lanes.step.links.android", "Open links directly in the app")),
  } satisfies Record<StepId, ByPlatform>,
  basicsHelp: {
    ios: msg(
      "admin.app.lanes.basics.ios",
      "Choose the bundle id yourself, like org.myfestival.app. It is registered with Apple in the next step. Once the app is in the store, it cannot change.",
    ),
    android: msg(
      "admin.app.lanes.basics.android",
      "Choose the application id yourself, like org.myfestival.app. The app's first upload to Google Play gives it this id. Once the app is in the store, it cannot change.",
    ),
  },
  schemeOptional: msg("admin.app.lanes.scheme_optional", "URL scheme (optional)"),
  linksHelp: msg(
    "admin.app.lanes.links.android",
    "Without them a tap on the app's link shows a page with a button that opens the app. They exist once Google Play has the app's first file.",
  ),
  toSend: {
    ios: msg(
      "admin.app.lanes.to_send.ios",
      "Version {version} ({build}) is in TestFlight and was not sent for review.",
    ),
    android: msg(
      "admin.app.lanes.to_send.android",
      "Version {version} ({build}) is on the Play testing track and was not sent for review.",
    ),
  },
  nextStep: msg("admin.app.builds.next_step", "Next step: {step}"),
  allSteps: msg("admin.app.builds.all_steps", "Every step of {platform} is done."),
  notReady: msg("admin.app.builds.not_ready", "This build cannot start yet. Still needed:"),
  noStart: msg(
    "admin.app.builds.no_start",
    "Only the organization's owners and admins start builds, from a signed-in session.",
  ),
  startTitle: msg("admin.app.builds.start_title", "Start this build?"),
  startFreeze: msg(
    "admin.app.builds.start_freeze",
    "The build takes the app, its design and content as published now. Later changes need a new build.",
  ),
  startConfirm: msg("admin.app.builds.start_confirm", "Start"),
  notNow: msg("admin.app.builds.not_now", "Not now"),
  started: msg("admin.app.builds.started", "Build started."),
  sending: msg("admin.app.lanes.sending", "Sending to the store"),
  runningHelp: msg(
    "admin.app.lanes.running_help",
    "This takes a while. You can leave this page: the step shows the result when you come back.",
  ),
  failedHelp: msg(
    "admin.app.lanes.failed_help",
    "The build failed. Nothing you set up here caused it. Start it again; if it fails again, tell the operator.",
  ),
  cancel: msg("admin.app.builds.cancel", "Cancel the build"),
  cancelTitle: msg("admin.app.builds.cancel_title", "Cancel this build?"),
  cancelBody: msg("admin.app.lanes.cancel_body", "It stops, and nothing of it is uploaded."),
  cancelConfirm: msg("admin.app.builds.cancel_confirm", "Cancel it"),
  cancelled: msg("admin.app.builds.cancelled", "Build cancelled."),
  keep: msg("admin.app.builds.keep", "Keep it"),
  connectIos: {
    program: msg(
      "admin.app.lanes.connect.ios.program",
      "Join the Apple Developer Program, if your organization has not yet.",
    ),
    record: msg(
      "admin.app.lanes.connect.ios.record",
      "Create the app yourself in App Store Connect: New App, with the bundle id {appId}. Apple lets nobody else do this, and no build can be uploaded until the app exists.",
    ),
    register: msg(
      "admin.app.lanes.connect.ios.register",
      "Register the bundle id {appId} with Apple. The button does it with the key above; by hand, it is under Identifiers.",
    ),
    registerRun: msg("admin.app.lanes.connect.ios.register_run", "Register with Apple"),
    registered: msg("admin.app.lanes.connect.ios.registered", "Registered with Apple."),
    registeredAlready: msg(
      "admin.app.lanes.connect.ios.registered_already",
      "Apple already has this bundle id.",
    ),
    team: msg(
      "admin.app.lanes.connect.ios.team",
      "Enter your team id, shown under Membership details.",
    ),
    appId: msg(
      "admin.app.lanes.connect.ios.app_id",
      "Enter the app id of the app you just created: the number under App Information in App Store Connect. It can wait until the app is listed.",
    ),
    key: msg(
      "admin.app.lanes.connect.ios.key",
      "Under Users and Access, Integrations, create a team key with the App Manager role and store it here. Its file downloads once.",
    ),
  },
  connectAndroid: {
    app: msg(
      "admin.app.lanes.connect.android.app",
      "Create the app yourself in the Play Console. Google lets nobody else do this, and no build can be uploaded until the app exists.",
    ),
    account: msg(
      "admin.app.lanes.connect.android.account",
      "In Google Cloud, enable the Google Play Android Developer API and create a service account with a JSON key. In the Play Console, under Users and permissions, invite its address with the right to release to testing tracks. Store the key here.",
    ),
  },
  firstHelp: msg(
    "admin.app.lanes.first",
    "Google Play takes the first file of a new app from a person, never from a build machine. Build the file, download it, then upload it in the Play Console under Testing, Internal testing, Create new release. The builds after it are uploaded for you.",
  ),
  firstRun: msg("admin.app.lanes.first_run", "Build the file"),
  firstByStore: msg(
    "admin.app.lanes.first_by_store",
    "Google Play already takes this app's builds from here.",
  ),
  downloadGone: msg(
    "admin.app.lanes.download_gone",
    "The file is no longer kept: a later build replaced it.",
  ),
  pushHelp: {
    ios: msg(
      "admin.app.lanes.push.ios",
      "Without it the app is built and reaches the store, but Notifications cannot send to iPhones. You can add it at any time.",
    ),
    android: msg(
      "admin.app.lanes.push.android",
      "Without it the app is built and reaches the store, but Notifications cannot send to Android phones. Add it before building the app: an Android build carries its Firebase settings.",
    ),
  },
  pushAndroid: {
    project: msg(
      "admin.app.lanes.push.android.project",
      "Create a Firebase project, or open the one your organization already has. Firebase is Google's service for sending notifications to Android phones, and it is free.",
    ),
    app: msg(
      "admin.app.lanes.push.android.app",
      "In the project, add an Android app with the package name {appId} and download its google-services.json. The steps Firebase shows after the download can be skipped.",
    ),
    key: msg(
      "admin.app.lanes.push.android.key",
      "In the project's settings, open Service accounts and press Generate new private key. A .json file downloads: the service account key.",
    ),
    store: msg("admin.app.lanes.push.android.store", "Store both files here."),
  },
  sameAppId: {
    ios: msg(
      "admin.app.lanes.same_app_id.ios",
      "The Android application id, filled in for you. Save to use it for iOS too, or type another.",
    ),
    android: msg(
      "admin.app.lanes.same_app_id.android",
      "The iOS bundle id, filled in for you. Save to use it for Android too, or type another.",
    ),
  },
  testersHelp: msg(
    "admin.app.lanes.testers.ios",
    "Builds the app, signs it and uploads it to TestFlight. Add your testers in App Store Connect, under TestFlight.",
  ),
  reviewHelp: {
    ios: msg(
      "admin.app.lanes.review.ios",
      "Sends the build that is already in TestFlight for App Store review. Nothing is built again. Fill in the listing in App Store Connect first: description, screenshots and the privacy answers.",
    ),
    android: msg(
      "admin.app.lanes.review.android",
      "Sends the build that is already on the Play testing track for review. Nothing is built again. The file of the first upload must have been released to the testing track in the Play Console. Fill in the listing there first: description, screenshots and the privacy answers.",
    ),
  },
  reviewRun: msg("admin.app.lanes.review_run", "Send for review"),
  reviewTitle: msg("admin.app.lanes.review_title", "Send this build for review?"),
  reviewSent: msg("admin.app.lanes.review_sent", "Review requested."),
  reviewNeeds: {
    ios: msg(
      "admin.app.lanes.review_needs.ios",
      "Build for TestFlight first: review is sent for a build the store already has.",
    ),
    android: msg(
      "admin.app.lanes.review_needs.android",
      "Make the first upload first: review is sent for a build the store already has.",
    ),
  },
  reviewAt: {
    ios: msg("admin.app.lanes.review_at.ios", "TestFlight"),
    android: msg("admin.app.lanes.review_at.android", "the Play testing track"),
  },
  confirmReal: msg(
    "admin.app.lanes.confirm.real",
    "This builds the {platform} app {appId}, version {version} ({build}), signs it with your store account and uploads it to {target}.",
  ),
  confirmFile: msg(
    "admin.app.lanes.confirm.file",
    "This builds the {platform} app {appId}, version {version} ({build}), signs it with your upload key and keeps the file here for you to download. Nothing is uploaded.",
  ),
  confirmReview: msg(
    "admin.app.lanes.confirm.review",
    "This sends the {platform} build {version} ({build}), which is already at {where}, for review. Nothing is built again.",
  ),
};

/** The platform's app id, or a dash while the basics are not set. */
const appIdOf = (platform: Platform, identity: AppIdentity) =>
  (platform === "ios" ? identity.iosBundleId : identity.androidApplicationId) ?? "–";

/** Which step sets a requirement, for the link of one a build still lacks. */
function stepSetting(platform: Platform, code: string): StepId {
  return STEP_REQUIREMENTS[platform].connect?.includes(code) ? "connect" : "basics";
}

/** What both the cards and a platform's page read: the identity, the builds and push. */
function useLaneData() {
  const { org, can } = useOrg();
  const { event } = useEventCtx();
  const secrets = can("credentials:manage");
  const identity = useQuery(appIdentityQuery(org.id, event.id));
  const builds = useQuery({
    ...latestBuildsQuery(org.id, event.id),
    refetchInterval: (q) =>
      q.state.data?.items.some((b) => b.state !== "draft" && !isFinal(b.state)) ? 4000 : false,
  });
  const push = useQuery({ ...pushCredentialsQuery(org.id, event.id), enabled: secrets });
  const items = builds.data?.items ?? [];
  return {
    loading: identity.isLoading || builds.isLoading,
    identity,
    builds: items,
    lane: (platform: Platform) =>
      laneOf(platform, identity.data!, items, secrets ? !!push.data?.[platform]?.readable : null),
  };
}

/** The top of the builds screen: where each platform stands, and the way into its steps. */
export function BuildLanes() {
  const t = useT();
  const d = useLaneData();
  const headingId = useId();
  if (d.loading) return <Loading shape="cards" count={2} />;
  if (d.identity.error || !d.identity.data)
    return <LoadError error={d.identity.error} retry={() => void d.identity.refetch()} />;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3" data-testid="build-lanes">
      <div>
        <h2 id={headingId} className="text-base leading-tight font-semibold">
          {t(LN.title)}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t(LN.help)}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["ios", "android"] as const).map((platform) => (
          <LaneCard key={platform} lane={d.lane(platform)} />
        ))}
      </div>
    </section>
  );
}

/** One platform at a glance: how far it is, what comes next, and the link to its steps. */
function LaneCard({ lane }: { lane: Lane }) {
  const t = useT();
  const paths = useAppPaths();
  const { platform } = lane;
  const name = t(platform === "ios" ? AS.ios : AS.android);
  const next = lane.steps.find((s) => s.id === lane.next);
  const required = lane.steps.filter((s) => !s.optional);
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-testid={`lane-card-${platform}`}
      data-next={lane.next ?? undefined}
      className="flex flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-3 text-base font-semibold">
          <span className="flex size-9 items-center justify-center rounded-lg border bg-muted">
            <PlatformLogo platform={platform} className="size-5" />
          </span>
          {name}
        </h3>
        {lane.started ? (
          <Badge tone={lane.next ? "neutral" : "success"} data-testid="lane-progress">
            {t(LN.progress, { done: lane.done, total: lane.total })}
          </Badge>
        ) : (
          <Badge tone="neutral">{t(LN.notStarted)}</Badge>
        )}
      </div>
      {/* One segment a step, in order: done, the next one, still to do. */}
      <div className="flex gap-1" aria-hidden="true">
        {required.map((s) => (
          <span
            key={s.id}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              s.state === "done"
                ? "bg-success"
                : s.state === "failed"
                  ? "bg-destructive"
                  : lane.started && s.id === lane.next
                    ? "bg-primary"
                    : "bg-secondary",
            )}
          />
        ))}
      </div>
      <div className="flex min-h-11 flex-col justify-center gap-0.5">
        {next ? (
          <>
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {t(LN.nextStep, { step: t(LN.step[next.id][platform]) })}
              {next.state === "running" ? (
                <Badge tone="info">{t(LN.running)}</Badge>
              ) : next.state === "failed" ? (
                <Badge tone="danger">{t(LN.failed)}</Badge>
              ) : null}
            </p>
          </>
        ) : lane.toSend ? (
          <p className="font-medium" data-testid="lane-to-send">
            {t(LN.toSend[platform], {
              version: lane.toSend.version ?? "–",
              build: String(lane.toSend.buildNumber ?? "–"),
            })}
          </p>
        ) : (
          <p className="flex items-center gap-2 font-medium text-success">
            <Check className="size-4" aria-hidden="true" />
            {t(LN.allSteps, { platform: name })}
          </p>
        )}
      </div>
      <div>
        <Button asChild variant={next || lane.toSend ? "primary" : "outline"} size="sm">
          <Link to={paths.lane(platform)} data-testid={`lane-open-${platform}`}>
            {!lane.started
              ? t(LN.setUp, { platform: name })
              : next
                ? t(LN.continue)
                : lane.toSend
                  ? t(LN.reviewRun)
                  : t(LN.view)}
            <ArrowRight aria-hidden="true" className="rtl:rotate-180" />
          </Link>
        </Button>
      </div>
    </section>
  );
}

/** A platform's page: its steps in order, the next one open. */
export function BuildLaneScreen({ platform }: { platform: Platform }) {
  const t = useT();
  const paths = useAppPaths();
  const d = useLaneData();
  const title = t(LN.setUp, { platform: t(platform === "ios" ? AS.ios : AS.android) });
  useDocumentTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        back={{ to: paths.builds, label: t(BS.title) }}
        badge={<PlatformLogo platform={platform} className="size-5" />}
      />
      {d.loading ? (
        <Loading shape="form" />
      ) : d.identity.error || !d.identity.data ? (
        <LoadError error={d.identity.error} retry={() => void d.identity.refetch()} />
      ) : (
        <LaneSteps lane={d.lane(platform)} identity={d.identity.data} builds={d.builds} />
      )}
    </>
  );
}

function LaneSteps({
  lane,
  identity,
  builds,
}: {
  lane: Lane;
  identity: AppIdentity;
  builds: readonly Build[];
}) {
  const t = useT();
  const { platform } = lane;
  // Once every step is done, a build that waits to be sent for review opens the review step.
  const [open, setOpen] = useState<StepId | null>(lane.next ?? (lane.toSend ? "review" : null));
  // A step that is finished by saving its form makes way for the next one. Connecting Apple
  // does not: registering the bundle id and creating the app follow in the same step.
  const openState = lane.steps.find((s) => s.id === open)?.state;
  const was = useRef({ step: open, state: openState });
  useEffect(() => {
    // Only a step that was open while it got done: opening a finished step moves nothing.
    const finished =
      was.current.step === open && was.current.state !== "done" && openState === "done";
    was.current = { step: open, state: openState };
    const moves = open === "basics" || (open === "connect" && platform === "android");
    if (finished && moves) setOpen(lane.next);
  }, [openState, open, platform, lane.next]);
  // Optional steps carry no number.
  const numbers = new Map(
    lane.steps.filter((s) => !s.optional).map((s, i) => [s.id, i + 1] as const),
  );
  return (
    <section
      data-testid={`lane-${platform}`}
      aria-label={t(LN.progress, { done: lane.done, total: lane.total })}
      className="flex max-w-3xl flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-6"
    >
      <div className="flex items-center gap-3">
        <Progress
          value={lane.done}
          max={lane.total}
          label={t(LN.progress, { done: lane.done, total: lane.total })}
        />
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {t(LN.progress, { done: lane.done, total: lane.total })}
        </span>
      </div>
      <ol className="flex flex-col">
        {lane.steps.map((step) => (
          <StepRow
            key={step.id}
            step={step}
            number={numbers.get(step.id) ?? null}
            platform={platform}
            next={lane.next === step.id}
            open={open === step.id}
            onToggle={() => setOpen(open === step.id ? null : step.id)}
          >
            <StepBody
              step={step}
              platform={platform}
              identity={identity}
              builds={builds}
              onOpen={setOpen}
            />
          </StepRow>
        ))}
      </ol>
    </section>
  );
}

function StepRow({
  step,
  number,
  platform,
  next,
  open,
  onToggle,
  children,
}: {
  step: Step;
  number: number | null;
  platform: Platform;
  next: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const bodyId = useId();
  return (
    <li
      className="border-t first:border-t-0"
      data-testid={`step-${step.id}`}
      data-state={step.state}
      data-next={next || undefined}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full items-center gap-3 rounded-md py-2.5 text-start outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums",
            step.state === "done"
              ? "border-success bg-success-soft text-success"
              : step.state === "failed"
                ? "border-destructive text-destructive"
                : next
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-surface text-muted-foreground",
          )}
        >
          {step.state === "done" ? (
            <Check className="size-3.5" />
          ) : step.state === "running" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : step.state === "failed" ? (
            <TriangleAlert className="size-3.5" />
          ) : (
            (number ?? "+")
          )}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 text-sm font-medium",
            step.state === "todo" && !next && "text-muted-foreground",
          )}
        >
          {t(LN.step[step.id][platform])}
        </span>
        {step.state === "done" ? (
          <span className="sr-only">{t(LN.done)}</span>
        ) : step.state === "running" ? (
          <Badge tone="info">{t(LN.running)}</Badge>
        ) : step.state === "failed" ? (
          <Badge tone="danger">{t(LN.failed)}</Badge>
        ) : step.optional ? (
          <Badge tone="neutral">{t(LN.optional)}</Badge>
        ) : next ? (
          <Badge tone="info">{t(LN.next)}</Badge>
        ) : null}
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div id={bodyId} className="flex flex-col gap-4 pt-1 pb-4 ps-9 text-sm">
          {children}
        </div>
      ) : null}
    </li>
  );
}

function StepBody({
  step,
  platform,
  identity,
  builds,
  onOpen,
}: {
  step: Step;
  platform: Platform;
  identity: AppIdentity;
  builds: readonly Build[];
  onOpen: (id: StepId) => void;
}) {
  const t = useT();
  const { can } = useOrg();
  const secrets = can("credentials:manage");
  const build = { step, platform, identity, builds, onOpen };
  switch (step.id) {
    case "basics":
      return <BasicsStep platform={platform} identity={identity} />;
    case "connect":
      return platform === "ios" ? (
        <ConnectApple identity={identity} />
      ) : (
        <Instructions
          items={[
            {
              text: t(LN.connectAndroid.account),
              link: "https://console.cloud.google.com/iam-admin/serviceaccounts",
              extra: <Credential kind="play_service_account" />,
            },
          ]}
        />
      );
    case "first": {
      const file = step.build?.target === "file" ? step.build : null;
      const kept = file?.artifacts.find((a) => a.kind === "aab" || a.kind === "ipa");
      return (
        <>
          <p className="font-medium">
            {t(LN.connectAndroid.app)}{" "}
            <a
              href="https://play.google.com/console"
              target="_blank"
              rel="noreferrer"
              className="ui-link whitespace-nowrap"
            >
              {"play.google.com" /* i18n-ignore: a host name */}
            </a>
          </p>
          <p className="text-muted-foreground">{t(LN.firstHelp)}</p>
          {step.state === "done" && !file ? (
            <Alert tone="success">{t(LN.firstByStore)}</Alert>
          ) : null}
          {file && step.state === "done" && kept ? (
            kept.stored ? (
              <div>
                <ArtifactDownload build={file} name={kept.name} />
              </div>
            ) : (
              <p className="text-muted-foreground">{t(LN.downloadGone)}</p>
            )
          ) : null}
          <BuildAction {...build} label={LN.firstRun} />
          <Credential kind="android_upload_key" />
        </>
      );
    }
    case "push":
      return (
        <>
          <p className="text-muted-foreground">{t(LN.pushHelp[platform])}</p>
          {platform === "android" ? (
            <Instructions
              items={[
                { text: t(LN.pushAndroid.project), link: "https://console.firebase.google.com" },
                { text: t(LN.pushAndroid.app, { appId: appIdOf(platform, identity) }) },
                { text: t(LN.pushAndroid.key) },
                {
                  text: t(LN.pushAndroid.store),
                  extra: secrets ? <PushCard platform={platform} /> : <CredentialsForbidden />,
                },
              ]}
            />
          ) : secrets ? (
            <PushCard platform={platform} />
          ) : (
            <CredentialsForbidden />
          )}
        </>
      );
    case "testers":
      return (
        <>
          <p className="text-muted-foreground">{t(LN.testersHelp)}</p>
          <BuildAction {...build} label={LN.step.testers[platform]} />
        </>
      );
    case "links":
      return <LinksStep identity={identity} />;
    case "review":
      return (
        <>
          <p className="text-muted-foreground">{t(LN.reviewHelp[platform])}</p>
          <ReviewAction
            step={step}
            platform={platform}
            appId={appIdOf(platform, identity)}
            onOpen={onOpen}
          />
          {step.state === "done" ? <Listed platform={platform} identity={identity} /> : null}
        </>
      );
  }
}

/** Numbered instructions, each with the page it sends to and what is entered here. */
function Instructions({
  items,
}: {
  /** `strong`: what only the person can do, and nothing goes on without. */
  items: { text: string; link?: string; extra?: ReactNode; strong?: boolean }[];
}) {
  return (
    <ol className="flex list-decimal flex-col gap-4 ps-4 marker:text-muted-foreground">
      {items.map((item) => (
        <li key={item.text} className="ps-1">
          <div className="flex flex-col gap-2.5">
            <p className={cn(item.strong && "font-medium")}>
              {item.text}{" "}
              {item.link ? (
                <a
                  href={item.link}
                  target="_blank"
                  rel="noreferrer"
                  className="ui-link whitespace-nowrap"
                >
                  {new URL(item.link).host}
                </a>
              ) : null}
            </p>
            {item.extra}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A store credential's card, or the notice for a role that may not see credentials. */
function Credential({ kind }: { kind: StoreCredentialKind }) {
  const { org, can } = useOrg();
  const { event } = useEventCtx();
  const secrets = can("credentials:manage");
  const q = useQuery({ ...storeCredentialsQuery(org.id, event.id), enabled: secrets });
  if (!secrets) return <CredentialsForbidden />;
  if (q.isLoading) return <Loading shape="cards" count={1} />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return <StoreCredentialCard kind={kind} c={q.data} />;
}

function PushCard({ platform }: { platform: Platform }) {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const q = useQuery(pushCredentialsQuery(org.id, event.id));
  if (q.isLoading) return <Loading shape="cards" count={1} />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return <PushCredentialCard platform={platform} c={q.data} />;
}

/** Saves a part of the identity and puts the answer where every screen reads it. */
function useIdentitySave() {
  const t = useT();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const qc = useQueryClient();
  return useWrite({
    run: (patch: AppIdentityInput) => identityApi.update(event.id, patch),
    done: t(AI.saved),
    after: (next) => qc.setQueryData(appKeys.identity(org.id, event.id), next),
  });
}

function BasicsStep({ platform, identity }: { platform: Platform; identity: AppIdentity }) {
  const t = useT();
  const { can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const canWrite = can("settings:manage");
  const key = platform === "ios" ? "iosBundleId" : "androidApplicationId";
  const schema = platform === "ios" ? iosBundleId : androidApplicationId;
  // The other platform's id, offered while this one has none and it is a valid id here too.
  const other = identity[platform === "ios" ? "androidApplicationId" : "iosBundleId"];
  const suggested =
    canWrite && !identity[key] && other && schema.safeParse(other).success ? other : null;
  const [appId, setAppId] = useState(identity[key] ?? suggested ?? "");
  const [name, setName] = useState(identity.displayName[ctx.defaultLocale] ?? "");
  const [scheme, setScheme] = useState(identity.urlScheme ?? "");
  const [errors, setErrors] = useState<{ appId?: string; name?: string; scheme?: string }>({});
  const save = useIdentitySave();
  const dirty =
    appId.trim() !== (identity[key] ?? "") ||
    name.trim() !== (identity.displayName[ctx.defaultLocale] ?? "") ||
    scheme.trim() !== (identity.urlScheme ?? "");
  const submit = () => {
    const e: typeof errors = {};
    if (!schema.safeParse(appId.trim()).success) e.appId = t(AI.invalid.appId);
    if (!name.trim()) e.name = t(CC.required);
    if (scheme.trim() && !urlScheme.safeParse(scheme.trim()).success)
      e.scheme = t(AI.invalid.scheme);
    setErrors(e);
    if (Object.keys(e).length) return;
    save.mutate({
      [key]: appId.trim(),
      displayName: { ...identity.displayName, [ctx.defaultLocale]: name.trim() },
      urlScheme: scheme.trim() || null,
    });
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="text-muted-foreground">{t(LN.basicsHelp[platform])}</p>
      {!canWrite ? <Alert tone="info">{t(AI.readOnly)}</Alert> : null}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field
          label={t(platform === "ios" ? AI.iosBundleId : AI.androidApplicationId)}
          help={t(suggested && appId === suggested ? LN.sameAppId[platform] : AI.appIdHelp)}
          error={errors.appId}
        >
          <Input
            value={appId}
            disabled={!canWrite}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            placeholder="org.myfestival.app" // i18n-ignore: an example app id
            data-testid={`lane-app-id-${platform}`}
            onChange={(e) => setAppId(e.target.value)}
          />
        </Field>
        <Field label={t(AI.displayName)} help={t(AI.displayNameHelp)} error={errors.name}>
          <Input
            value={name}
            disabled={!canWrite}
            maxLength={30}
            autoComplete="off"
            data-testid={`lane-name-${platform}`}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t(LN.schemeOptional)} help={t(AI.urlSchemeHelp)} error={errors.scheme}>
          <Input
            value={scheme}
            disabled={!canWrite}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            placeholder="myfest" // i18n-ignore: an example scheme
            data-testid={`lane-scheme-${platform}`}
            onChange={(e) => setScheme(e.target.value)}
          />
        </Field>
      </div>
      <div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge tone={identity.iconId ? "success" : "warning"}>
            {t(identity.iconId ? AI.iconSet : AI.iconMissing)}
          </Badge>
          <Link to={paths.theme} className="ui-link">
            {t(AI.openDesign)}
          </Link>
        </div>
      </div>
      {canWrite ? (
        <div>
          <Button
            type="submit"
            disabled={!dirty || save.isPending}
            data-testid={`lane-save-${platform}`}
          >
            {t(AI.save)}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function ConnectApple({ identity }: { identity: AppIdentity }) {
  const t = useT();
  const { can } = useOrg();
  const canWrite = can("settings:manage");
  const { event } = useEventCtx();
  const appId = identity.iosBundleId ?? "–";
  const register = useWrite({
    run: () => identityApi.registerAppleBundleId(event.id),
    failure: "inline",
  });
  const [team, setTeam] = useState(identity.appleTeamId ?? "");
  const [asc, setAsc] = useState(identity.ascAppId ?? "");
  const [errors, setErrors] = useState<{ team?: string; asc?: string }>({});
  const save = useIdentitySave();
  const teamId = team.trim().toUpperCase();
  const ascId = asc.trim();
  const submitTeam = () => {
    const error = APPLE_ID.test(teamId) ? undefined : t(AI.invalid.team);
    setErrors((e) => ({ ...e, team: error }));
    if (!error) save.mutate({ appleTeamId: teamId });
  };
  // Asked for last: the app it names only exists once the person has created it.
  const submitAsc = () => {
    const error = !ascId || /^[0-9]{1,20}$/.test(ascId) ? undefined : t(AI.invalid.asc);
    setErrors((e) => ({ ...e, asc: error }));
    if (!error) save.mutate({ ascAppId: ascId || null });
  };
  return (
    <Instructions
      items={[
        { text: t(LN.connectIos.program), link: "https://developer.apple.com/programs/" },
        {
          text: t(LN.connectIos.team),
          link: "https://developer.apple.com/account",
          extra: (
            <form
              noValidate
              className="flex flex-wrap items-end gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                submitTeam();
              }}
            >
              <Field label={t(AI.appleTeamId)} error={errors.team} className="w-44">
                <Input
                  value={team}
                  disabled={!canWrite}
                  maxLength={10}
                  autoComplete="off"
                  className="font-mono uppercase"
                  data-testid="lane-team-id"
                  onChange={(e) => setTeam(e.target.value)}
                />
              </Field>
              {canWrite ? (
                <Button
                  type="submit"
                  variant="outline"
                  disabled={teamId === (identity.appleTeamId ?? "") || save.isPending}
                  data-testid="lane-team-save"
                >
                  {t(AI.save)}
                </Button>
              ) : null}
            </form>
          ),
        },
        {
          text: t(LN.connectIos.key),
          link: "https://appstoreconnect.apple.com/access/integrations/api",
          extra: <Credential kind="asc_api_key" />,
        },
        {
          text: t(LN.connectIos.register, { appId }),
          extra: can("credentials:manage") ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                disabled={
                  !identity.iosBundleId ||
                  identity.missing.ios.includes("credentials.asc_api_key") ||
                  register.isPending
                }
                onClick={() => register.mutate()}
                data-testid="lane-register-bundle-id"
              >
                {t(LN.connectIos.registerRun)}
              </Button>
              {register.data ? (
                <span className="text-success" role="status">
                  {t(
                    register.data.created
                      ? LN.connectIos.registered
                      : LN.connectIos.registeredAlready,
                  )}
                </span>
              ) : register.error ? (
                <span className="text-destructive" role="alert">
                  {errorMessage(t, register.error)}
                  {register.error instanceof OdeonApiError && register.error.details.detail
                    ? ` ${String(register.error.details.detail)}`
                    : null}
                </span>
              ) : null}
            </div>
          ) : null,
        },
        {
          text: t(LN.connectIos.record, { appId }),
          link: "https://appstoreconnect.apple.com/apps",
          strong: true,
        },
        {
          text: t(LN.connectIos.appId),
          extra: (
            <form
              noValidate
              className="flex flex-wrap items-end gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                submitAsc();
              }}
            >
              <Field label={t(AI.ascAppId)} error={errors.asc} className="w-52">
                <Input
                  value={asc}
                  disabled={!canWrite}
                  inputMode="numeric"
                  autoComplete="off"
                  className="font-mono"
                  data-testid="lane-asc-app-id"
                  onChange={(e) => setAsc(e.target.value)}
                />
              </Field>
              {canWrite ? (
                <Button
                  type="submit"
                  variant="outline"
                  disabled={ascId === (identity.ascAppId ?? "") || save.isPending}
                  data-testid="lane-asc-app-id-save"
                >
                  {t(AI.save)}
                </Button>
              ) : null}
            </form>
          ),
        },
      ]}
    />
  );
}

/** The Play signing certificates the app's links name, so that a tap opens the Android app. */
function LinksStep({ identity }: { identity: AppIdentity }) {
  const t = useT();
  const { can } = useOrg();
  const canWrite = can("settings:manage");
  const stored = identity.androidCertFingerprints.join("\n");
  const [text, setText] = useState(stored);
  const [error, setError] = useState<string>();
  const save = useIdentitySave();
  const prints = fingerprintList(text);
  const dirty = JSON.stringify(prints) !== JSON.stringify(identity.androidCertFingerprints);
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const wrong = fingerprintError(text);
        setError(wrong ? t(AI.invalid[wrong]) : undefined);
        if (!wrong) save.mutate({ androidCertFingerprints: prints });
      }}
    >
      <p className="text-muted-foreground">{t(LN.linksHelp)}</p>
      {!canWrite ? <Alert tone="info">{t(AI.readOnly)}</Alert> : null}
      <Field label={t(AI.certFingerprints)} help={t(AI.certFingerprintsHelp)} error={error}>
        <Textarea
          value={text}
          disabled={!canWrite}
          rows={2}
          autoComplete="off"
          spellCheck={false}
          placeholder="14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5" // i18n-ignore: an example fingerprint
          className="font-mono text-xs"
          onChange={(e) => {
            setText(e.target.value);
            setError(undefined);
          }}
          data-testid="lane-fingerprints"
        />
      </Field>
      {canWrite ? (
        <div>
          <Button type="submit" disabled={!dirty || save.isPending} data-testid="lane-links-save">
            {t(AI.save)}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/** The switch that says a store lists the app, which the app's link then offers. */
function Listed({ platform, identity }: { platform: Platform; identity: AppIdentity }) {
  const t = useT();
  const { can } = useOrg();
  const save = useIdentitySave();
  const key = platform === "ios" ? "iosStoreListed" : "androidStoreListed";
  const ready = platform === "ios" ? !!identity.ascAppId : !!identity.androidApplicationId;
  return (
    <Field
      inline
      label={t(platform === "ios" ? AI.iosStoreListed : AI.androidStoreListed)}
      help={t(
        platform === "android"
          ? AI.androidStoreListedHelp
          : ready
            ? AI.iosStoreListedHelp
            : AI.iosStoreListedNeeds,
      )}
    >
      <ListedSwitch
        checked={identity[key]}
        disabled={!can("settings:manage") || !ready || save.isPending}
        onCheckedChange={(on) => save.mutate({ [key]: on })}
      />
    </Field>
  );
}

function ListedSwitch(props: {
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (on: boolean) => void;
}) {
  const control = useFieldControl();
  return <Switch id={control.id} aria-describedby={control["aria-describedby"]} {...props} />;
}

/**
 * The button of a step a build makes: the platform's first build. Once the step is done it only
 * says how the build ended: the next builds are started from the builds screen.
 */
function BuildAction({
  step,
  platform,
  identity,
  builds,
  onOpen,
  label,
}: {
  step: Step;
  platform: Platform;
  identity: AppIdentity;
  builds: readonly Build[];
  onOpen: (id: StepId) => void;
  label: MessageDescriptor;
}) {
  const t = useT();
  const { can } = useOrg();
  const { event } = useEventCtx();
  const target = nextTarget(builds, platform, identity.missing[platform]);
  const appId = appIdOf(platform, identity);
  const words = {
    platform: t(platform === "ios" ? AS.ios : AS.android),
    appId,
    version: identity.version,
    build: String(nextBuildNumber(builds, platform)),
  };
  return (
    <StepAction
      step={step}
      platform={platform}
      appId={appId}
      onOpen={onOpen}
      allowed={can("builds:write") && can("builds:start")}
      label={label}
      title={LN.startTitle}
      confirmLabel={LN.startConfirm}
      started={LN.started}
      run={step.state === "done" ? null : () => startBuild(event.id, platform)}
    >
      <p>
        {target === "file"
          ? t(LN.confirmFile, words)
          : t(LN.confirmReal, { ...words, target: t(BS.where[platform]) })}
      </p>
      <p className="text-muted-foreground">{t(LN.startFreeze)}</p>
    </StepAction>
  );
}

/**
 * The button of the review step: it sends the build the store already has, and builds nothing.
 * While the store has none, it names the step that makes one instead.
 */
function ReviewAction({
  step,
  platform,
  appId,
  onOpen,
}: {
  step: Step;
  platform: Platform;
  appId: string;
  onOpen: (id: StepId) => void;
}) {
  const t = useT();
  const { can } = useOrg();
  const { source, needs } = step;
  // The build that finished the step is this one, sent: there is nothing to send again.
  const sent = step.state === "done" && !!source && step.build?.promotes === source.id;
  return (
    <>
      <StepAction
        step={step}
        platform={platform}
        appId={appId}
        onOpen={onOpen}
        allowed={can("builds:start")}
        label={LN.reviewRun}
        title={LN.reviewTitle}
        confirmLabel={LN.reviewRun}
        started={LN.reviewSent}
        run={source && !sent ? () => api.builds.promote(source.id) : null}
      >
        {source ? (
          <p>
            {t(LN.confirmReview, {
              platform: t(platform === "ios" ? AS.ios : AS.android),
              version: source.version ?? "–",
              build: String(source.buildNumber ?? "–"),
              where: t(LN.reviewAt[platform]),
            })}
          </p>
        ) : null}
      </StepAction>
      {needs && (step.state === "todo" || step.state === "failed") ? (
        <div className="flex flex-col items-start gap-2" data-testid="step-needs">
          <p>{t(LN.reviewNeeds[platform])}</p>
          <Button variant="outline" size="sm" onClick={() => onOpen(needs)}>
            {t(LN.step[needs][platform])}
            <ArrowRight aria-hidden="true" className="rtl:rotate-180" />
          </Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * What a step a build carries out shows: where its latest build is (in progress with the button
 * that cancels it, failed, or how it ended), what it still lacks with where to set it, and its
 * button, which starts `run` after a confirmation (the children say what happens). The step
 * itself then shows the build. Without a `run` the step has nothing to start and only says where
 * it stands.
 */
function StepAction({
  step,
  platform,
  appId,
  onOpen,
  allowed,
  label,
  title,
  confirmLabel,
  started,
  run,
  children,
}: {
  step: Step;
  platform: Platform;
  /** The platform's app id, for a refusal that names it. */
  appId: string;
  onOpen: (id: StepId) => void;
  /** Whether the person may start it. */
  allowed: boolean;
  label: MessageDescriptor;
  title: MessageDescriptor;
  confirmLabel: MessageDescriptor;
  /** The toast once the server took it. */
  started: MessageDescriptor;
  run: (() => Promise<Build>) | null;
  children: ReactNode;
}) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const { org } = useOrg();
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [refused, setRefused] = useState<unknown>(null);
  const reread = () => qc.invalidateQueries({ queryKey: buildKeys.lists(org.id) });
  const cancel = useWrite({
    run: (id: string) => api.builds.cancel(id),
    done: t(LN.cancelled),
    // A build that ended meanwhile is not an error to show: the step reads what it became.
    failure: (e) => {
      if (errorCode(e) !== "build_not_running")
        toast({ title: errorMessage(t, e), tone: "danger" });
      void reread();
    },
    after: reread,
  });
  if (!allowed) return <Alert tone="info">{t(LN.noStart)}</Alert>;
  const start = async () => {
    if (!run) return;
    setRefused(null);
    try {
      await run();
      // The step shows the build once the builds are read again.
      await reread();
      toast({ title: t(started), tone: "success" });
    } catch (e) {
      setRefused(e);
    }
  };
  const lacking =
    refused instanceof OdeonApiError && refused.code === "build_incomplete"
      ? ((refused.details.missing as string[] | undefined) ?? [])
      : step.blocked;
  const b = step.build;
  return (
    <>
      {b && step.state === "running" ? (
        <div
          className="flex flex-col items-start gap-2"
          data-testid="step-build"
          data-state="running"
        >
          <p className="flex items-center gap-2 font-medium">
            <Loader2 className="size-4 animate-spin text-info" aria-hidden="true" />
            {t(b.promotes && b.state === "building" ? LN.sending : BS.state[b.state])}
          </p>
          <p className="text-muted-foreground">{t(LN.runningHelp)}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCancelling(true)}
            data-testid="step-cancel"
          >
            <Ban aria-hidden="true" />
            {t(LN.cancel)}
          </Button>
        </div>
      ) : b && step.state === "failed" ? (
        <div data-testid="step-build" data-state="failed">
          <Alert tone="danger">{t(LN.failedHelp)}</Alert>
        </div>
      ) : b && step.state === "done" ? (
        <p data-testid="step-build" data-state="done">
          {b.reviewStatus ? t(BS.review[b.reviewStatus]) : t(BS.state[b.state])}
        </p>
      ) : null}
      {run && lacking.length ? (
        <Alert tone="warning" title={t(LN.notReady)}>
          <RequirementList
            platform={platform}
            missing={lacking}
            only
            onOpen={(code) => onOpen(stepSetting(platform, code))}
          />
        </Alert>
      ) : refused ? (
        <StartRefusal
          error={refused}
          platform={platform}
          appId={appId}
          stepName={(id) => t(LN.step[id][platform])}
          onOpen={onOpen}
        />
      ) : null}
      {run && step.state !== "running" ? (
        <div>
          <Button
            variant={step.state === "done" ? "outline" : "primary"}
            disabled={step.blocked.length > 0}
            onClick={() => setAsking(true)}
            data-testid={`step-run-${step.id}`}
          >
            <Play aria-hidden="true" />
            {t(label)}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t(title)}
        confirmLabel={t(confirmLabel)}
        cancelLabel={t(LN.notNow)}
        onConfirm={start}
      >
        <div className="flex flex-col gap-3 text-sm" data-testid="step-confirmation">
          {children}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t(LN.cancelTitle)}
        description={t(LN.cancelBody)}
        confirmLabel={t(LN.cancelConfirm)}
        cancelLabel={t(LN.keep)}
        destructive
        onConfirm={() => (b ? cancel.attempt(b.id) : undefined)}
      />
    </>
  );
}
