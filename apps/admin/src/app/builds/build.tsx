/**
 * One app build. A draft is edited here (platform, shell version, store version and build
 * number with the number a start would take, release notes per language, where it goes),
 * and started by a signed-in person with `builds:start` after a confirmation that names what is
 * built and where it is uploaded. A started build shows its timeline of states, its live log, its
 * artifacts, the frozen manifest in words with the raw JSON behind a disclosure, why it failed in
 * words, and the store's review status once uploaded. A draft an AI agent prepared says so.
 */
import { msg } from "@openodeon/i18n";
import type { AuditLogEntry, Build, BuildManifest } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Select,
  Switch,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  cn,
  useFieldControl,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Ban, Bot, Check, Circle, Play, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorCode, OdeonApiError } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { EditorFieldProvider } from "../../editor/widgets/context.ts";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { useRecordDraft } from "../../forms/record-draft.ts";
import { FORM_ROWS_3XL, FormBar, SaveBar, SubmitButton } from "../../forms/save-bar.tsx";
import { LocaleSwitcher } from "../../forms/schema-form.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { LeaveGuard } from "../../shell/leave-guard.tsx";
import { LoadError, Loading, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { useMemberNames } from "../../site/publish/versions.tsx";
import { appIdentityQuery } from "../queries.ts";
import { AI } from "../settings/identity.tsx";
import { PlatformMark } from "../settings/platform-icons.tsx";
import { RequirementList } from "../settings/requirements.tsx";
import { AS, Panel } from "../settings/shared.tsx";
import { SC } from "../settings/store.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { ArtifactDownload } from "./artifact.tsx";
import { LN } from "./lanes.tsx";
import { ApiDomainRefusal } from "./list.tsx";
import { BuildLog } from "./logs.tsx";
import {
  draftErrors,
  draftInput,
  draftUpdate,
  draftValues,
  emptyDraft,
  isCancellable,
  isFinal,
  LOG_POLL_MS,
  nextBuildNumber,
  timeline,
  type DraftValues,
  type Step,
} from "./model.ts";
import { lane } from "./steps.ts";
import {
  buildKeys,
  buildManifestQuery,
  buildOriginQuery,
  buildQuery,
  latestBuildsQuery,
} from "./queries.ts";
import { BS, BuildStateBadge, useFailureText } from "./strings.tsx";

export const BB = {
  newTitle: msg("admin.app.builds.new_title", "New build"),
  title: msg("admin.app.builds.title", "{platform} {version}"),
  titleDraft: msg("admin.app.builds.title_draft", "{platform} build"),
  what: msg("admin.app.builds.what", "What to build"),
  platform: msg("admin.app.builds.platform", "Platform"),
  shellVersion: msg("admin.app.builds.shell_version", "App shell version"),
  shellHelp: msg(
    "admin.app.builds.shell_help",
    "The release of the openodeon app the build names, like 0.4.0. Empty: the release this install runs.",
  ),
  version: msg("admin.app.builds.version", "Store version"),
  versionHelp: msg("admin.app.builds.version_help", "Empty: {version}, from Identity."),
  buildNumber: msg("admin.app.builds.build_number", "Build number"),
  buildNumberHelp: msg(
    "admin.app.builds.build_number_help",
    "Empty: {next}, one more than the last build for the stores. A number you choose must be higher.",
  ),
  where: msg("admin.app.builds.where", "Where it goes"),
  advanced: msg("admin.app.builds.advanced", "Versions and build number"),
  advancedHelp: msg(
    "admin.app.builds.advanced_help",
    "Each has a default that suits most builds. Change one only when a store asks for it.",
  ),
  nextStep: msg("admin.app.builds.next_step", "Next step: {step}"),
  allSteps: msg("admin.app.builds.all_steps", "Every step of {platform} is done."),
  toSteps: msg("admin.app.builds.to_steps", "Back to the steps"),
  fileReady: msg(
    "admin.app.builds.file_ready",
    "The signed file is ready. Download it and upload it in the store's console.",
  ),
  target: msg("admin.app.builds.target", "Upload to"),
  dryRun: msg("admin.app.builds.dry_run_field", "Dry run"),
  dryRunHelp: msg(
    "admin.app.builds.dry_run_help",
    "Builds without signing and uploads nothing: no store account needed. The way to check the app builds with your content.",
  ),
  notes: msg("admin.app.builds.notes", "Release notes"),
  notesLabel: msg("admin.app.builds.notes_label", "What is new"),
  notesHelp: msg(
    "admin.app.builds.notes_help",
    "Shown by TestFlight and the stores, in each language you write.",
  ),
  save: msg("admin.app.builds.save", "Save"),
  create: msg("admin.app.builds.create", "Create the draft"),
  saving: msg("admin.app.builds.saving", "Saving…"),
  saved: msg("admin.app.builds.saved", "Draft saved."),
  created: msg("admin.app.builds.created", "Draft created."),
  unsaved: msg("admin.app.builds.unsaved", "Unsaved changes"),
  discard: msg("admin.app.builds.discard", "Discard"),
  delete: msg("admin.app.builds.delete", "Delete"),
  deleteTitle: msg("admin.app.builds.delete_title", "Delete this draft?"),
  deleted: msg("admin.app.builds.deleted", "Draft deleted."),
  keep: msg("admin.app.builds.keep", "Keep it"),
  notNow: msg("admin.app.builds.not_now", "Not now"),
  start: msg("admin.app.builds.start", "Start the build…"),
  startTitle: msg("admin.app.builds.start_title", "Start this build?"),
  startReal: msg(
    "admin.app.builds.start_real",
    "A build machine builds {platform} version {version} ({build}) of the app {appId} from shell {shell}, signs it with your store account and uploads it to {target}.",
  ),
  startDry: msg(
    "admin.app.builds.start_dry",
    "A build machine builds {platform} version {version} of the app {appId} from shell {shell}, without signing. Nothing is uploaded.",
  ),
  startFreeze: msg(
    "admin.app.builds.start_freeze",
    "The build takes the app, its design and content as published now. Later changes need a new build.",
  ),
  startConfirm: msg("admin.app.builds.start_confirm", "Start"),
  startConfirmDry: msg("admin.app.builds.start_confirm_dry", "Start the dry run"),
  started: msg("admin.app.builds.started", "Build started: it waits for a build machine."),
  notReady: msg("admin.app.builds.not_ready", "This build cannot start yet. Still needed:"),
  noStart: msg(
    "admin.app.builds.no_start",
    "Only the organization's owners and admins start builds, from a signed-in session.",
  ),
  fromAgent: msg(
    "admin.app.builds.from_agent",
    "Prepared by an AI agent ({client}) for {person}, {when}. It waits for a person to check it and start it.",
  ),
  fromApi: msg(
    "admin.app.builds.from_api",
    "Prepared through the API by {client} for {person}, {when}. It waits for a person to start it.",
  ),
  someone: msg("admin.app.builds.someone", "someone"),
  numberTaken: msg(
    "admin.app.builds.number_taken",
    "Build number taken: the highest so far is {highest}. Clear the field or choose a higher one.",
  ),
  cancel: msg("admin.app.builds.cancel", "Cancel the build"),
  cancelTitle: msg("admin.app.builds.cancel_title", "Cancel this build?"),
  cancelBody: msg(
    "admin.app.builds.cancel_body",
    "The build machine stops at its next step. Nothing it built is uploaded.",
  ),
  cancelConfirm: msg("admin.app.builds.cancel_confirm", "Cancel it"),
  cancelled: msg("admin.app.builds.cancelled", "Build cancelled."),
  progress: msg("admin.app.builds.progress", "Progress"),
  step: {
    draft: msg("admin.app.builds.step.draft", "Prepared"),
    requested: msg("admin.app.builds.step.requested", "Started"),
    claimed: msg("admin.app.builds.step.claimed", "Taken by {agent}"),
    claimedAny: msg("admin.app.builds.step.claimed_any", "Taken by a build machine"),
    building: msg("admin.app.builds.step.building", "Building"),
  },
  attempts: msg("admin.app.builds.attempts", "Attempt {count}"),
  failure: msg("admin.app.builds.failure", "Why it failed"),
  failureCode: msg("admin.app.builds.failure_code", "Code: {code}"),
  review: msg("admin.app.builds.review", "Store review"),
  reviewUpdated: msg("admin.app.builds.review_updated", "Updated {when}"),
  reviewWaiting: msg(
    "admin.app.builds.review_waiting",
    "Uploaded. The store's review status shows here once the store reports it.",
  ),
  artifacts: msg("admin.app.builds.artifacts", "What it built"),
  artifactsHelp: msg(
    "admin.app.builds.artifacts_help",
    "The files stay on the build machine or in the store, and their fingerprints are kept here. A build made as a file to download keeps its store file here too.",
  ),
  noArtifacts: msg("admin.app.builds.no_artifacts", "Nothing yet."),
  colName: msg("admin.app.builds.col.name", "File"),
  colKind: msg("admin.app.builds.col.kind", "Kind"),
  colSize: msg("admin.app.builds.col.size", "Size"),
  colSha: msg("admin.app.builds.col.sha", "SHA-256"),
  manifest: msg("admin.app.builds.manifest", "What went into it"),
  manifestHelp: msg(
    "admin.app.builds.manifest_help",
    "Frozen when the build started, so the same build can be made again later. It names credentials, never their values.",
  ),
  m: {
    app: msg("admin.app.builds.m.app", "App"),
    names: msg("admin.app.builds.m.names", "Name under the icon"),
    versionBuild: msg("admin.app.builds.m.version_build", "Version"),
    api: msg("admin.app.builds.m.api", "Syncs from"),
    content: msg("admin.app.builds.m.content", "Content"),
    contentLine: msg(
      "admin.app.builds.m.content_line",
      "{locales}; app version {version}; {files, plural, one {# file} other {# files}}, {size}",
    ),
    contentLineDefault: msg(
      "admin.app.builds.m.content_line_default",
      "{locales}; the festival's default app; {files, plural, one {# file} other {# files}}, {size}",
    ),
    assets: msg("admin.app.builds.m.assets", "Images"),
    icon: msg("admin.app.builds.m.icon", "icon"),
    splash: msg("admin.app.builds.m.splash", "launch image"),
    credentials: msg("admin.app.builds.m.credentials", "Credentials"),
    noCredentials: msg("admin.app.builds.m.no_credentials", "None (a dry run)"),
    credentialLine: msg("admin.app.builds.m.credential_line", "{name}, saved {when}"),
    store: msg("admin.app.builds.m.store", "Store"),
    toolchain: msg("admin.app.builds.m.toolchain", "Tools"),
    ring: msg("admin.app.builds.m.ring", "Ring"),
    fingerprint: msg("admin.app.builds.m.fingerprint", "Fingerprint"),
    raw: msg("admin.app.builds.m.raw", "The manifest as JSON"),
  },
  invalid: {
    shell: msg("admin.app.builds.invalid.shell", "Three numbers, like 0.4.0."),
    version: msg("admin.app.builds.invalid.version", "Three numbers, like 1.4.0."),
    number: msg("admin.app.builds.invalid.number", "A whole number above zero."),
  },
};

const NOTES_FIELD: FieldDesc = {
  name: "releaseNotes",
  kind: "text",
  label: BB.notesLabel,
  help: BB.notesHelp,
  translatable: true,
  required: false,
  multiple: false,
  maxLength: 4000,
  widget: "paragraph",
};

export function BuildScreen({ id }: { id: string }) {
  if (id === "new") return <BuildPage build={null} />;
  return <StoredBuild id={id} />;
}

function StoredBuild({ id }: { id: string }) {
  const { org } = useOrg();
  const q = useQuery({
    ...buildQuery(org.id, id),
    refetchInterval: (query) => {
      const s = query.state.data?.state;
      if (!s || s === "draft") return false;
      if (!isFinal(s)) return LOG_POLL_MS;
      // Uploaded: the store's review status comes later.
      return s === "uploaded" && query.state.data?.reviewStatus !== "live" ? 60_000 : false;
    },
  });
  if (q.isLoading) return <Loading shape="form" />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return <BuildPage build={q.data} />;
}

function useBuildTitle() {
  const t = useT();
  return (b: Build | null) => {
    if (!b) return t(BB.newTitle);
    const platform = t(b.platform === "ios" ? AS.ios : AS.android);
    if (b.version)
      return t(BB.title, {
        platform,
        version: b.buildNumber !== null ? `${b.version} (${b.buildNumber})` : b.version,
      });
    return t(BB.titleDraft, { platform });
  };
}

function useOrigin(id: string | undefined) {
  const { org, can } = useOrg();
  return useQuery({
    ...buildOriginQuery(org.id, id),
    enabled: !!id && can("audit:read"),
  });
}

function Origin({ entry }: { entry: AuditLogEntry }) {
  const t = useT();
  const f = useFormat();
  if (entry.source !== "mcp" && entry.source !== "api") return null;
  return (
    <Alert tone="info" data-testid="build-origin">
      <span className="flex items-start gap-2">
        <Bot className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t(entry.source === "mcp" ? BB.fromAgent : BB.fromApi, {
          client: entry.clientName ?? "?",
          person: entry.actor?.name ?? t(BB.someone),
          when: f.dateTime(entry.createdAt),
        })}
      </span>
    </Alert>
  );
}

function BuildPage({ build: b }: { build: Build | null }) {
  const t = useT();
  const paths = useAppPaths();
  const title = useBuildTitle()(b);
  useDocumentTitle(title);
  const origin = useOrigin(b?.id);
  return (
    <>
      <PageHeader
        title={title}
        back={{ to: paths.builds, label: t(BS.title) }}
        badge={
          b ? (
            <span className="flex items-center gap-1.5">
              <BuildStateBadge state={b.state} />
              {b.dryRun ? <Badge tone="neutral">{t(BS.dryRun)}</Badge> : null}
              {b.promotes ? <Badge tone="neutral">{t(BS.promotion)}</Badge> : null}
            </span>
          ) : undefined
        }
      />
      {origin.data &&
      b?.state === "draft" &&
      (origin.data.source === "mcp" || origin.data.source === "api") ? (
        <div className="mb-4">
          <Origin entry={origin.data} />
        </div>
      ) : null}
      {!b || b.state === "draft" ? (
        <BuildDraft key={b?.id ?? "new"} build={b} />
      ) : (
        <BuildView b={b} />
      )}
    </>
  );
}

function BuildDraft({ build: b }: { build: Build | null }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const identity = useQuery(appIdentityQuery(org.id, ctx.event.id));
  const all = useQuery(latestBuildsQuery(org.id, ctx.event.id));
  const latestShell = all.data?.items.find((x) => x.state !== "draft")?.shellVersion;
  const d = useRecordDraft(b, {
    toDraft: (it) => (it ? draftValues(it) : emptyDraft()),
    // A new draft is sent whole, changed or not.
    toPatch: (from, v) => (b ? draftUpdate(from, v) : draftInput(v)),
    send: (patch, base): Promise<Build> =>
      base
        ? api.builds.updateDraft(base.id, patch as never)
        : api.builds.prepare(patch as ReturnType<typeof draftInput>, { event: ctx.event.id }),
    done: (_saved, was) => t(was ? BB.saved : BB.created),
    invalidates: [buildKeys.lists(org.id)],
    after: async (saved, was) => {
      qc.setQueryData(buildKeys.one(org.id, saved!.id), saved);
      if (!was) await navigate({ to: paths.build(saved!.id), replace: true });
    },
    failure: "inline",
  });
  const { draft: v, setDraft: setV, dirty } = d;
  // A new draft starts from the shell of the latest started build, once the list has loaded.
  const prefilled = useRef(false);
  useEffect(() => {
    if (b || prefilled.current || !latestShell) return;
    prefilled.current = true;
    setV((x) => (x.shellVersion ? x : { ...x, shellVersion: latestShell }));
  }, [b, latestShell, setV]);
  const [locale, setLocale] = useState(ctx.defaultLocale);
  const [errors, setErrors] = useState<ReturnType<typeof draftErrors>>({});
  /** A start the server refused, until the draft is saved or started again. */
  const [startError, setStartError] = useState<unknown>(null);
  const serverError = d.error ?? startError;
  const [starting, setStarting] = useState(false);
  // A draft that names its own version or number shows them.
  const [advanced, setAdvanced] = useState(!!b && (b.version !== null || b.buildNumber !== null));
  const [deleting, setDeleting] = useState(false);
  const canWrite = can("builds:write");
  const next = nextBuildNumber(all.data?.items ?? [], v.platform);
  const set = <K extends keyof DraftValues>(k: K, value: DraftValues[K]) => {
    setV((x) => ({ ...x, [k]: value }));
    setErrors(({ [k]: _gone, ...rest }) => rest);
  };
  const check = () => {
    const e = draftErrors(v);
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const save = async () => {
    const r = await d.save();
    if (r.status === "saved") setStartError(null);
    return r;
  };
  const remove = useWrite({
    run: (id: string) => api.builds.deleteDraft(id),
    done: t(BB.deleted),
    after: async () => {
      // The list reads again behind the navigation, which does not wait for it.
      void qc.invalidateQueries({ queryKey: buildKeys.lists(org.id) });
      await navigate({ to: paths.builds });
    },
  });
  const start = async () => {
    setStartError(null);
    const saved = await save();
    if (saved.status !== "saved") return;
    try {
      const r = await api.builds.start(saved.record!.id);
      qc.setQueryData(buildKeys.one(org.id, r.id), r);
      void qc.invalidateQueries({ queryKey: buildKeys.lists(org.id) });
      toast({ title: t(BB.started), tone: "success" });
    } catch (e) {
      setStartError(e);
    }
  };
  const missing = identity.data
    ? identity.data.missing[v.platform].filter(
        (m) =>
          (!v.dryRun || ["iosBundleId", "androidApplicationId", "displayName"].includes(m)) &&
          // A file to download is signed and uploaded nowhere: no Play account.
          !(v.target === "file" && m === "credentials.play_service_account"),
      )
    : [];
  const appId =
    (v.platform === "ios" ? identity.data?.iosBundleId : identity.data?.androidApplicationId) ??
    "–";
  const version = v.version.trim() || identity.data?.version || "";
  const platformName = t(v.platform === "ios" ? AS.ios : AS.android);
  const serverMissing =
    serverError instanceof OdeonApiError && serverError.code === "build_incomplete"
      ? ((serverError.details.missing as string[] | undefined) ?? [])
      : null;
  const taken =
    serverError instanceof OdeonApiError && serverError.code === "build_number_taken"
      ? serverError.details.highest
      : undefined;
  const err = (k: keyof DraftValues) => (errors[k] ? t(BB.invalid[errors[k]!]) : undefined);
  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (check()) void save();
        }}
        className={cn("flex flex-col gap-5", FORM_ROWS_3XL)}
      >
        {b && canWrite && !can("builds:start") ? <Alert tone="info">{t(BB.noStart)}</Alert> : null}
        <FormBar>
          <LocaleSwitcher
            locales={ctx.locales}
            value={locale}
            onChange={setLocale}
            missing={(l) =>
              l !== ctx.defaultLocale && v.releaseNotes[ctx.defaultLocale] && !v.releaseNotes[l]
                ? 1
                : 0
            }
          />
          {b && (canWrite || can("builds:start")) ? (
            <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
              {canWrite ? (
                <Button type="button" variant="ghost" onClick={() => setDeleting(true)}>
                  <Trash2 aria-hidden="true" />
                  {t(BB.delete)}
                </Button>
              ) : null}
              {can("builds:start") ? (
                <Button onClick={() => check() && setStarting(true)} data-testid="build-start">
                  <Play aria-hidden="true" />
                  {t(BB.start)}
                </Button>
              ) : null}
            </div>
          ) : null}
        </FormBar>
        {serverMissing ? (
          <Alert tone="warning" title={t(BB.notReady)}>
            <RequirementList platform={v.platform} missing={serverMissing} />
          </Alert>
        ) : taken !== undefined ? (
          <Alert tone="danger">{t(BB.numberTaken, { highest: String(taken) })}</Alert>
        ) : serverError instanceof OdeonApiError &&
          serverError.code === "api_domain_unreachable" ? (
          <ApiDomainRefusal details={serverError.details} />
        ) : serverError ? (
          <Alert tone="danger">{errorMessage(t, serverError)}</Alert>
        ) : null}

        <Panel title={t(BB.what)}>
          <div className="flex flex-wrap items-start gap-4">
            <Field label={t(BB.platform)} className="w-40">
              <Select
                value={v.platform}
                disabled={!canWrite}
                onChange={(e) => set("platform", e.target.value as DraftValues["platform"])}
              >
                <option value="ios">{t(AS.ios)}</option>
                <option value="android">{t(AS.android)}</option>
              </Select>
            </Field>
          </div>
        </Panel>

        <Panel title={t(BB.where)}>
          {/* Only a draft the API made as a dry run shows the switch, to turn it off. */}
          {b?.dryRun ? (
            <Field label={t(BB.dryRun)} help={t(BB.dryRunHelp)} inline>
              <FieldSwitch
                checked={v.dryRun}
                disabled={!canWrite}
                onCheckedChange={(c) => set("dryRun", c)}
              />
            </Field>
          ) : null}
          {!v.dryRun ? (
            <Field label={t(BB.target)} className="max-w-md">
              <Select
                value={v.target}
                disabled={!canWrite}
                className="w-auto"
                onChange={(e) => set("target", e.target.value as DraftValues["target"])}
              >
                {(["internal", "store", "file"] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(BS.targetLong[v.platform][k])}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </Panel>

        <Panel title={t(BB.notes)}>
          <EditorFieldProvider
            value={{
              locales: ctx.locales,
              defaultLocale: ctx.defaultLocale,
              locale,
              access: canWrite ? "edit" : "read",
            }}
          >
            <EditorFieldRow
              field={NOTES_FIELD}
              value={v.releaseNotes}
              onChange={(x) => set("releaseNotes", (x ?? {}) as Record<string, string>)}
            />
          </EditorFieldProvider>
        </Panel>
        <details
          className="rounded-lg border bg-surface"
          open={advanced || !!(errors.shellVersion || errors.version || errors.buildNumber)}
          onToggle={(e) => setAdvanced(e.currentTarget.open)}
          data-testid="build-advanced"
        >
          <summary className="cursor-pointer px-4 py-3 text-base font-semibold select-none sm:px-6">
            {t(BB.advanced)}
          </summary>
          <div className="flex flex-col gap-5 border-t p-4 sm:p-6">
            <p className="text-sm text-muted-foreground">{t(BB.advancedHelp)}</p>
            <div className="flex flex-wrap items-start gap-4">
              <Field
                label={t(BB.version)}
                help={t(BB.versionHelp, { version: identity.data?.version ?? "–" })}
                error={err("version")}
                className="min-w-56 flex-1"
              >
                <Input
                  value={v.version}
                  disabled={!canWrite}
                  inputMode="decimal"
                  placeholder={identity.data?.version}
                  className="w-32 font-mono"
                  onChange={(e) => set("version", e.target.value)}
                />
              </Field>
              <Field
                label={t(BB.buildNumber)}
                help={t(BB.buildNumberHelp, { next: String(next) })}
                error={err("buildNumber")}
                className="min-w-56 flex-1"
              >
                <Input
                  value={v.buildNumber}
                  disabled={!canWrite}
                  inputMode="numeric"
                  placeholder={String(next)}
                  className="w-32 font-mono"
                  data-testid="build-number"
                  onChange={(e) => set("buildNumber", e.target.value)}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-start gap-4">
              <Field
                label={t(BB.shellVersion)}
                help={t(BB.shellHelp)}
                error={err("shellVersion")}
                className="min-w-56 flex-1"
              >
                <Input
                  value={v.shellVersion}
                  disabled={!canWrite}
                  inputMode="decimal"
                  placeholder="0.4.0"
                  className="w-32 font-mono"
                  onChange={(e) => set("shellVersion", e.target.value)}
                />
              </Field>
            </div>
          </div>
        </details>
        <LeaveGuard unsaved={() => !!b && dirty && !d.saving} />
        {canWrite ? (
          <SaveBar
            dirty={dirty && !!b}
            unsaved={t(BB.unsaved)}
            discard={t(BB.discard)}
            onDiscard={d.discard}
          >
            <SubmitButton
              pending={d.saving}
              creating={!b}
              disabled={d.saving || (!!b && !dirty)}
              data-testid="build-save"
            >
              {d.saving ? t(BB.saving) : b ? t(BB.save) : t(BB.create)}
            </SubmitButton>
          </SaveBar>
        ) : null}
      </form>
      {b ? (
        <>
          <ConfirmDialog
            open={starting}
            onOpenChange={setStarting}
            title={t(BB.startTitle)}
            confirmLabel={t(v.dryRun ? BB.startConfirmDry : BB.startConfirm)}
            cancelLabel={t(BB.notNow)}
            onConfirm={start}
          >
            <div className="flex flex-col gap-3 text-sm" data-testid="build-start-confirmation">
              <p>
                {v.dryRun
                  ? t(BB.startDry, {
                      platform: platformName,
                      version,
                      appId,
                      shell: v.shellVersion,
                    })
                  : t(BB.startReal, {
                      platform: platformName,
                      version,
                      build: v.buildNumber.trim() || String(next),
                      appId,
                      shell: v.shellVersion,
                      target: t(BS.targetLong[v.platform][v.target]),
                    })}
              </p>
              <p className="text-muted-foreground">{t(BB.startFreeze)}</p>
              {missing.length ? (
                <Alert tone="warning" title={t(BB.notReady)}>
                  <RequirementList platform={v.platform} missing={missing} />
                </Alert>
              ) : null}
            </div>
          </ConfirmDialog>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={t(BB.deleteTitle)}
            confirmLabel={t(BB.delete)}
            cancelLabel={t(BB.keep)}
            destructive
            onConfirm={() => remove.attempt(b.id)}
          />
        </>
      ) : null}
    </>
  );
}

/** A switch named by the `Field` around it. */
function FieldSwitch(props: {
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (c: boolean) => void;
}) {
  const control = useFieldControl();
  return (
    <Switch
      id={control.id}
      aria-describedby={control["aria-describedby"]}
      data-testid="build-dry-run"
      {...props}
    />
  );
}

function BuildView({ b }: { b: Build }) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const failureText = useFailureText();
  const memberName = useMemberNames();
  const [cancelling, setCancelling] = useState(false);
  const cancel = useWrite({
    run: async () => {
      const r = await api.builds.cancel(b.id);
      qc.setQueryData(buildKeys.one(org.id, b.id), r);
    },
    done: t(BB.cancelled),
    // A build that ended meanwhile is not an error to show: the page reads what it became.
    failure: (e) => {
      if (errorCode(e) !== "build_not_running")
        toast({ title: errorMessage(t, e), tone: "danger" });
      void qc.invalidateQueries({ queryKey: buildKeys.one(org.id, b.id) });
    },
  });
  const canCancel = isCancellable(b.state) && can("builds:start");
  const steps = timeline(b);
  const who = memberName(b.requestedBy);
  const stepLabel = (s: Step) => {
    if (s === "end") return t(BS.state[b.state]);
    if (s === "claimed")
      return b.agent ? t(BB.step.claimed, { agent: b.agent.name }) : t(BB.step.claimedAny);
    return t(BB.step[s]);
  };
  return (
    <>
      {/* What acts on the build: a bar of the page, as above a draft's fields. */}
      {canCancel ? (
        <FormBar className="mb-5 justify-end">
          <Button
            variant="destructive"
            onClick={() => setCancelling(true)}
            data-testid="build-cancel"
          >
            <Ban aria-hidden="true" />
            {t(BB.cancel)}
          </Button>
        </FormBar>
      ) : null}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <NextStep b={b} />
          {b.state === "failed" && b.error ? (
            <Alert tone="danger" title={t(BB.failure)} data-testid="build-failure">
              <p>{failureText(b.error) ?? t(BB.failureCode, { code: b.error })}</p>
              {failureText(b.error) ? (
                <p className="mt-1 font-mono text-xs opacity-80">
                  {t(BB.failureCode, { code: b.error })}
                </p>
              ) : null}
            </Alert>
          ) : null}
          {b.state === "cancelled" && b.error && failureText(b.error) ? (
            <Alert tone="info">{failureText(b.error)}</Alert>
          ) : null}
          {b.state === "uploaded" ? (
            <Panel title={t(BB.review)} testId="build-review">
              {b.reviewStatus ? (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge
                    tone={
                      b.reviewStatus === "rejected"
                        ? "danger"
                        : b.reviewStatus === "live" || b.reviewStatus === "approved"
                          ? "success"
                          : "info"
                    }
                  >
                    {t(BS.review[b.reviewStatus])}
                  </Badge>
                  {b.reviewUpdatedAt ? (
                    <span className="text-muted-foreground">
                      {t(BB.reviewUpdated, { when: f.dateTime(b.reviewUpdatedAt) })}
                    </span>
                  ) : null}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">{t(BB.reviewWaiting)}</p>
              )}
            </Panel>
          ) : null}
          <BuildLog id={b.id} />
          <Artifacts b={b} />
          <ManifestPanel b={b} />
        </div>
        <aside
          className={cn("flex flex-col gap-4 lg:sticky", canCancel ? "lg:top-28" : "lg:top-20")}
        >
          <Panel title={t(BB.progress)} testId="build-timeline">
            <ol className="flex flex-col gap-0">
              {steps.map((s, i) => (
                <li
                  key={s.step}
                  className="relative flex gap-3 pb-4 last:pb-0"
                  data-reached={s.reached || undefined}
                >
                  {i < steps.length - 1 ? (
                    <span
                      className={cn(
                        "absolute start-[0.6875rem] top-6 bottom-0 w-px",
                        steps[i + 1]!.reached ? "bg-success" : "bg-border",
                      )}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span
                    className={cn(
                      "relative z-[1] flex size-6 shrink-0 items-center justify-center rounded-full border",
                      s.reached
                        ? s.step === "end" && (b.state === "failed" || b.state === "cancelled")
                          ? "border-destructive bg-destructive text-destructive-foreground"
                          : "border-success bg-success-soft text-success"
                        : "bg-surface text-muted-foreground",
                    )}
                    aria-hidden="true"
                  >
                    {s.reached ? (
                      s.step === "end" && (b.state === "failed" || b.state === "cancelled") ? (
                        <Ban className="size-3.5" />
                      ) : (
                        <Check className="size-3.5" />
                      )
                    ) : (
                      <Circle className="size-2" />
                    )}
                  </span>
                  <div className="min-w-0 text-sm">
                    <p className={cn("font-medium", !s.reached && "text-muted-foreground")}>
                      {s.step === "end" && !s.reached ? t(BS.state.built) : stepLabel(s.step)}
                    </p>
                    {s.at && s.reached ? (
                      <p className="text-xs text-muted-foreground">
                        {f.dateTime(s.at, ctx.timeZone)}
                        {s.step === "requested" && who ? ` · ${who}` : null}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
            {b.attempts > 1 ? (
              <p className="text-xs text-muted-foreground">
                {t(BB.attempts, { count: b.attempts })}
              </p>
            ) : null}
          </Panel>
        </aside>
      </div>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t(BB.cancelTitle)}
        description={t(BB.cancelBody)}
        confirmLabel={t(BB.cancelConfirm)}
        cancelLabel={t(BB.keep)}
        destructive
        onConfirm={() => cancel.attempt()}
      />
    </>
  );
}

/**
 * What follows a build that went through: the next step of its platform's lane, and for a build
 * made as a file, the file to upload by hand.
 */
function NextStep({ b }: { b: Build }) {
  const t = useT();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const paths = useAppPaths();
  const done = b.state === "built" || b.state === "uploaded";
  const identity = useQuery({ ...appIdentityQuery(org.id, event.id), enabled: done });
  const builds = useQuery({ ...latestBuildsQuery(org.id, event.id), enabled: done });
  if (!done || !identity.data || !builds.data) return null;
  // The list may be older than this build's end: the build itself is read with it.
  const items = [b, ...builds.data.items.filter((x) => x.id !== b.id)];
  const next = lane(b.platform, identity.data, items, null).next;
  const file = b.target === "file" ? b.artifacts.find((a) => a.stored) : undefined;
  return (
    <Alert
      tone="success"
      title={
        next
          ? t(BB.nextStep, { step: t(LN.step[next][b.platform]) })
          : t(BB.allSteps, { platform: t(b.platform === "ios" ? AS.ios : AS.android) })
      }
      action={
        <Button asChild size="sm" variant="outline">
          <Link to={paths.lane(b.platform)}>{t(BB.toSteps)}</Link>
        </Button>
      }
      data-testid="build-next-step"
    >
      {file ? (
        <div className="flex flex-col items-start gap-2">
          <p>{t(BB.fileReady)}</p>
          <ArtifactDownload build={b} name={file.name} />
        </div>
      ) : null}
    </Alert>
  );
}

function Artifacts({ b }: { b: Build }) {
  const t = useT();
  const f = useFormat();
  return (
    <Panel title={t(BB.artifacts)} description={t(BB.artifactsHelp)} testId="build-artifacts">
      {b.artifacts.length ? (
        <Table>
          <THead>
            <Tr>
              <Th>{t(BB.colName)}</Th>
              <Th>{t(BB.colKind)}</Th>
              <Th className="text-end">{t(BB.colSize)}</Th>
              <Th className="hidden md:table-cell">{t(BB.colSha)}</Th>
              <Th />
            </Tr>
          </THead>
          <TBody>
            {b.artifacts.map((a) => (
              <Tr key={a.sha256 + a.name}>
                <Td className="font-mono text-xs break-all">{a.name}</Td>
                <Td>
                  <Badge>{a.kind}</Badge>
                </Td>
                <Td className="text-end whitespace-nowrap tabular-nums">{f.bytes(a.size)}</Td>
                <Td className="hidden font-mono text-xs md:table-cell" title={a.sha256}>
                  {a.sha256.slice(0, 16)}…
                </Td>
                <Td className="text-end">
                  {a.stored ? <ArtifactDownload build={b} name={a.name} /> : null}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <p className="text-sm text-muted-foreground">{t(BB.noArtifacts)}</p>
      )}
    </Panel>
  );
}

function ManifestPanel({ b }: { b: Build }) {
  const t = useT();
  const { org } = useOrg();
  const q = useQuery({
    ...buildManifestQuery(org.id, b.id),
    enabled: !!b.manifestSha256,
  });
  return (
    <Panel title={t(BB.manifest)} description={t(BB.manifestHelp)} testId="build-manifest">
      {q.isLoading ? (
        <Loading shape="text" />
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(t, q.error)}</Alert>
      ) : q.data ? (
        <>
          <ManifestSummary m={q.data.manifest} sha={q.data.sha256} />
          <details className="rounded-md border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium select-none">
              {t(BB.m.raw)}
            </summary>
            <pre className="max-h-96 overflow-auto border-t bg-muted/40 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-all">
              {JSON.stringify(q.data.manifest, null, 2)}
            </pre>
          </details>
        </>
      ) : null}
    </Panel>
  );
}

const CREDENTIAL_NAMES = {
  asc_api_key: SC.ascName,
  android_upload_key: SC.uploadName,
  play_service_account: SC.playName,
  apple_dist_cert: SC.certName,
};

export function ManifestSummary({ m, sha }: { m: BuildManifest; sha: string }) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const size = m.content.files.reduce((s, x) => s + x.size, 0);
  const rows: [string, ReactNode][] = [
    [
      t(BB.m.app),
      <span key="app" className="flex flex-wrap items-center gap-2">
        <PlatformMark platform={m.platform} />
        <code className="font-mono text-xs">{m.identity.appId}</code>
      </span>,
    ],
    [
      t(BB.m.names),
      Object.entries(m.identity.displayName)
        .map(([l, n]) => `${n} (${languageName(l, ui)})`)
        .join(" · "),
    ],
    [
      t(BB.m.versionBuild),
      `${m.version} (${m.buildNumber}) · ${m.dryRun ? t(BS.dryRun) : t(BS.targetLong[m.platform][m.target])}`,
    ],
    [t(BB.m.api), `${m.api.baseUrl} · ${m.api.event}`],
    [
      t(BB.m.content),
      t(m.content.appVersion === null ? BB.m.contentLineDefault : BB.m.contentLine, {
        locales: f.list(m.content.locales.map((l) => languageName(l, ui))),
        version: String(m.content.appVersion),
        files: m.content.files.length,
        size: f.bytes(size),
      }),
    ],
    [
      t(BB.m.assets),
      m.assets.length
        ? m.assets
            .map((a) => `${t(a.role === "icon" ? BB.m.icon : BB.m.splash)} ${f.bytes(a.size)}`)
            .join(" · ")
        : "–",
    ],
    [
      t(BB.m.credentials),
      m.credentials.length
        ? m.credentials
            .map((c) =>
              t(BB.m.credentialLine, {
                name: t(CREDENTIAL_NAMES[c.kind]),
                when: f.dateTime(c.updatedAt),
              }),
            )
            .join(" · ")
        : t(BB.m.noCredentials),
    ],
    [
      t(BB.m.store),
      m.store.ios
        ? `${t(AI.appleTeamId)} ${m.store.ios.teamId}${m.store.ios.ascAppId ? ` · ${t(AI.ascAppId)} ${m.store.ios.ascAppId}` : ""}`
        : m.store.android
          ? `${m.store.android.packageName} · ${t(AI.track[m.store.android.track])}`
          : "–",
    ],
    [t(BB.m.ring), t(AI.ringName[m.ring])],
    [
      t(BB.m.toolchain),
      Object.entries(m.toolchain)
        .filter(([, x]) => x)
        .map(([k, x]) => `${k} ${x}`)
        .join(" · "),
    ],
    [
      t(BB.m.fingerprint),
      <code key="sha" className="font-mono text-xs break-all">
        {sha}
      </code>,
    ],
  ];
  return (
    <dl
      className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm"
      data-testid="manifest-summary"
    >
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
