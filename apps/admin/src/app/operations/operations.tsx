/**
 * The app's operations: the emergency levers that are not part of the draft and apply
 * as soon as they are written, for `app:publish` only. Maintenance mode with its message per
 * locale, and the minimum and recommended build per platform, each picked among the event's
 * uploaded builds, and whether the app asks for the notification permission when it starts. Kill
 * switches are set through the API: the block types they turn off show in
 * a card of their own while one is on, where they are turned back on. Each card is applied on its
 * own, after a dialog that says it reaches phones at once, with the controls' `updatedAt` as
 * `If-Match`. A rollback of the app never touches them.
 */
import { msg } from "@openodeon/i18n";
import {
  APP_NOTIFICATIONS_AT_LAUNCH,
  AppControls,
  blockRegistry,
  killedBlockTypes,
  type AppNotificationsAtLaunch,
} from "@openodeon/schema";
import type { AppControlsResource } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  Select,
  Switch,
  cn,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, BellRing, Smartphone, Wrench } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { api, errorCode } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useContentLocale } from "../../editor/state.tsx";
import { EditorFieldProvider, type EditorFieldContext } from "../../editor/widgets/context.ts";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { PathPart } from "../../editor/widgets/translation-path.tsx";
import { ControlsOutdatedScope } from "../shell/outdated.tsx";
import { describeZodField } from "../../forms/describe.ts";
import { useRecordDraft } from "../../forms/record-draft.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { DEFAULT_RANGE_DAYS, lastDays } from "../../insights/model.ts";
import { insightsQuery } from "../../insights/queries.ts";
import { IN } from "../../insights/strings.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, PageHeader, useDocumentTitle, Loading } from "../../shell/page.tsx";
import { Section } from "../../site/settings/shared.tsx";
import { uploadedBuildsQuery } from "../builds/queries.ts";
import { BS } from "../builds/strings.tsx";
import { appControlsQuery } from "../queries.ts";
import { AppLocaleBar } from "../shell/shared.tsx";
import { useAppControls } from "./controls.ts";

export const OP = {
  title: msg("admin.app.operations.title", "Operations"),
  intro: msg("admin.app.operations.intro", "Applies to phones immediately, without publishing."),
  changed: msg("admin.app.operations.changed", "Last changed {when}"),
  never: msg(
    "admin.app.operations.never",
    "Never changed: every build is supported, nothing is switched off.",
  ),
  noPermission: msg(
    "admin.app.operations.no_permission",
    "Only people who can publish the app can use the operations.",
  ),
  apply: msg("admin.app.operations.apply", "Apply now"),
  applying: msg("admin.app.operations.applying", "Applying…"),
  reset: msg("admin.app.operations.reset", "Discard"),
  applied: msg("admin.app.operations.applied", "Applied. Phones get it within seconds."),
  conflict: msg(
    "admin.app.operations.conflict",
    "Someone else changed the operations meanwhile. What they set is shown now: check it and apply again.",
  ),
  confirmTitle: msg("admin.app.operations.confirm_title", "Apply to phones now?"),
  confirmBody: msg(
    "admin.app.operations.confirm_body",
    "This takes effect at once on every phone with the app, without a publish: {change}",
  ),
  confirm: msg("admin.app.operations.confirm", "Apply now"),
  cancel: msg("admin.app.operations.cancel", "Cancel"),
  // Maintenance
  maintenance: msg("admin.app.operations.maintenance", "Maintenance mode"),
  maintenanceHelp: msg(
    "admin.app.operations.maintenance_help",
    "While it is on, the app shows only this message instead of its screens.",
  ),
  maintenanceOn: msg("admin.app.operations.maintenance_on", "On: phones show the message"),
  maintenanceOff: msg("admin.app.operations.maintenance_off", "Off"),
  changeMaintenanceOn: msg(
    "admin.app.operations.change.maintenance_on",
    "the app shows only the maintenance message.",
  ),
  changeMaintenanceOff: msg(
    "admin.app.operations.change.maintenance_off",
    "the app shows its screens again.",
  ),
  changeMessage: msg("admin.app.operations.change.message", "the maintenance message changes."),
  // Builds
  builds: msg("admin.app.operations.builds", "App versions on phones"),
  buildsHelp: msg(
    "admin.app.operations.builds_help",
    "Picked among the builds uploaded to the stores. Pick one only once its store offers it to everyone.",
  ),
  minimum: msg("admin.app.operations.minimum", "Minimum build"),
  minimumHelp: msg(
    "admin.app.operations.minimum_help",
    "Older builds show a screen that asks to update and nothing else.",
  ),
  recommended: msg("admin.app.operations.recommended", "Recommended build"),
  recommendedHelp: msg(
    "admin.app.operations.recommended_help",
    "Older builds suggest updating and keep working.",
  ),
  ios: msg("admin.app.operations.ios", "iOS"),
  android: msg("admin.app.operations.android", "Android"),
  buildNone: msg("admin.app.operations.build_none", "No limit"),
  buildOption: msg("admin.app.operations.build_option", "{version} ({build}), {target}"),
  buildOther: msg("admin.app.operations.build_other", "Build {build}"),
  buildsEmpty: msg("admin.app.operations.builds_empty", "No build uploaded yet."),
  buildBelow: msg(
    "admin.app.operations.build_below",
    "Older than the minimum: no build would get the suggestion.",
  ),
  changeBuilds: msg(
    "admin.app.operations.change.builds",
    "phones with an older build than the ones set are asked to update.",
  ),
  // Notifications
  notifications: msg("admin.app.operations.notifications", "Asking for notifications"),
  notificationsHelp: msg(
    "admin.app.operations.notifications_help",
    "The app asks by itself when someone saves a first favorite or gets a first ticket, and shows a reminder on those screens while notifications are off. It can also ask when it starts.",
  ),
  notificationsAtLaunch: msg("admin.app.operations.notifications_at_launch", "When the app starts"),
  notificationsOption: {
    off: msg("admin.app.operations.notifications.off", "Do not ask"),
    first: msg("admin.app.operations.notifications.first", "Ask at the first launch"),
    every: msg("admin.app.operations.notifications.every", "Ask at every launch"),
  },
  notificationsDoes: {
    off: msg(
      "admin.app.operations.notifications.off_does",
      "The app asks only at the first favorite and the first ticket.",
    ),
    first: msg(
      "admin.app.operations.notifications.first_does",
      "The app also asks once, the first time it starts.",
    ),
    every: msg(
      "admin.app.operations.notifications.every_does",
      'The app asks each time it starts until notifications are on. People can always answer "Not now": neither Apple nor Google lets an app require notifications.',
    ),
  },
  notificationsOn: msg(
    "admin.app.operations.notifications_on",
    "Notifications are on for {count} of {total, plural, one {# install} other {# installs}} ({share}).",
  ),
  notificationsNoInstalls: msg(
    "admin.app.operations.notifications_no_installs",
    "No install of the app yet.",
  ),
  notificationsAsked: msg(
    "admin.app.operations.notifications_asked",
    "In the last {days} days the app asked {shown, plural, one {# time} other {# times}}: allowed {allowed} ({share}), put off {later}.",
  ),
  notificationsNotAsked: msg(
    "admin.app.operations.notifications_not_asked",
    "In the last {days} days the app's question was not counted once.",
  ),
  changeNotifications: {
    off: msg(
      "admin.app.operations.change.notifications_off",
      "the app no longer asks for notifications when it starts.",
    ),
    first: msg(
      "admin.app.operations.change.notifications_first",
      "the app asks for notifications the first time it starts.",
    ),
    every: msg(
      "admin.app.operations.change.notifications_every",
      "the app asks for notifications each time it starts, until they are on.",
    ),
  },
  // Kill switches
  switches: msg("admin.app.operations.switches", "Block types switched off"),
  switchesHelp: msg(
    "admin.app.operations.switches_help",
    "Switched off through the API. A block type switched off is left out of every screen on phones; a section shows its blocks without its frame.",
  ),
  off: msg("admin.app.operations.off", "Off on phones"),
  changeSwitches: msg(
    "admin.app.operations.change.switches",
    "{count, plural, one {# block type shows on phones again} other {# block types show on phones again}}.",
  ),
};

const MAINTENANCE_FIELDS =
  describeZodField("maintenance", AppControls.shape.maintenance)?.fields ?? [];
const MESSAGE_FIELD = MAINTENANCE_FIELDS.find((f) => f.name === "message")!;

type Patch = Partial<
  Pick<
    AppControlsResource,
    | "minSupportedBuild"
    | "recommendedBuild"
    | "maintenance"
    | "killSwitches"
    | "notificationsAtLaunch"
  >
>;

export function AppOperationsScreen() {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const { can } = useOrg();
  useDocumentTitle(t(OP.title));
  const q = useAppControls();
  const allowed = can("app:publish");
  const controls = q.data;
  return (
    <>
      <PageHeader heading="h2" title={<span id="app-operations-title">{t(OP.title)}</span>} />
      <section aria-labelledby="app-operations-title" className="flex max-w-3xl flex-col gap-4">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>{t(OP.intro)}</span>
          {controls ? (
            <span className="text-xs" data-testid="app-controls-changed">
              {controls.updatedAt
                ? t(OP.changed, { when: f.dateTime(controls.updatedAt, ctx.timeZone) })
                : t(OP.never)}
            </span>
          ) : null}
        </p>
        {!allowed ? (
          <Alert tone="info">{t(OP.noPermission)}</Alert>
        ) : q.isLoading ? (
          <Loading shape="form" />
        ) : q.error ? (
          <LoadError error={q.error} retry={() => void q.refetch()} />
        ) : controls ? (
          <>
            <MaintenanceCard controls={controls} />
            <BuildsCard controls={controls} />
            <NotificationsCard controls={controls} />
            {controls.killSwitches.length ? <SwitchesCard controls={controls} /> : null}
          </>
        ) : null}
      </section>
    </>
  );
}

/**
 * The draft of one card: its part of the controls, saved with their `If-Match`. A save refused
 * because the controls changed elsewhere shows what they hold now, for every card.
 */
function useControlsDraft<D extends object>(
  controls: AppControlsResource,
  toDraft: (c: AppControlsResource) => D,
  toPatch: (from: D, draft: D) => Patch,
) {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const query = appControlsQuery(org.id, ctx.event.id);
  const d = useRecordDraft(controls, {
    toDraft,
    toPatch,
    send: (patch, base) =>
      api.appControls.update(patch as never, {
        event: ctx.event.id,
        ...(base.updatedAt ? { ifMatch: base.updatedAt } : {}),
      }),
    read: () => qc.fetchQuery({ ...query, staleTime: 0 }),
    after: (next) => qc.setQueryData(query.queryKey, next),
    failure: "inline",
  });
  /** Applies the draft; answers the error of a refusal, or null. */
  const apply = async () => {
    const r = await d.save();
    if (r.status === "conflict") await d.resolve("theirs");
    return r.status === "saved" ? null : r.error;
  };
  return { ...d, apply };
}

/** A card of the operations: its fields, then Apply and Discard, the outcome and the confirmation. */
function ControlCard({
  title,
  description,
  icon,
  status,
  dirty,
  valid = true,
  change,
  onApply,
  onReset,
  testId,
  children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  status?: ReactNode;
  dirty: boolean;
  valid?: boolean;
  /** What applying does, for the confirmation: the end of its sentence. */
  change: string;
  onApply(): Promise<unknown>;
  onReset(): void;
  testId: string;
  children: ReactNode;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: true } | { error: unknown } | null>(null);
  useEffect(() => {
    if (dirty) setOutcome((o) => (o && "ok" in o ? null : o));
  }, [dirty]);
  return (
    <Section
      title={title}
      description={description}
      actions={
        <span className="flex items-center gap-2 text-muted-foreground [&_svg]:size-4">
          {status}
          {icon}
        </span>
      }
      className="scroll-mt-20"
    >
      <div data-testid={testId} className="flex flex-col gap-4">
        {children}
        {outcome && "error" in outcome ? (
          <Alert tone="danger">
            {errorCode(outcome.error) === "version_mismatch"
              ? t(OP.conflict)
              : errorMessage(t, outcome.error)}
          </Alert>
        ) : outcome ? (
          <p role="status" className="text-sm text-success">
            {t(OP.applied)}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <Button variant="ghost" disabled={!dirty || busy} onClick={onReset}>
            {t(OP.reset)}
          </Button>
          <Button
            disabled={!dirty || !valid || busy}
            onClick={() => setConfirming(true)}
            data-testid={`${testId}-apply`}
          >
            {busy ? t(OP.applying) : t(OP.apply)}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t(OP.confirmTitle)}
        description={t(OP.confirmBody, { change })}
        confirmLabel={t(OP.confirm)}
        cancelLabel={t(OP.cancel)}
        onConfirm={async () => {
          setBusy(true);
          const error = await onApply();
          setBusy(false);
          setOutcome(error ? { error } : { ok: true });
        }}
      />
    </Section>
  );
}

function MaintenanceCard({ controls }: { controls: AppControlsResource }) {
  const t = useT();
  const ctx = useEventCtx();
  const [locale] = useContentLocale();
  const id = useId();
  const saved = controls.maintenance;
  const d = useControlsDraft(
    controls,
    (c) => ({ enabled: c.maintenance.enabled, message: c.maintenance.message }),
    (from, v) =>
      v.enabled === from.enabled &&
      JSON.stringify(v.message ?? {}) === JSON.stringify(from.message ?? {})
        ? {}
        : {
            maintenance: {
              enabled: v.enabled,
              ...(v.message && Object.keys(v.message).length ? { message: v.message } : {}),
            },
          },
  );
  const { enabled, message } = d.draft;
  const setEnabled = (on: boolean) => d.setDraft((v) => ({ ...v, enabled: on }));
  const setMessage = (m: Record<string, string> | undefined) =>
    d.setDraft((v) => ({ ...v, message: m }));
  const field = useMemo<EditorFieldContext>(
    () => ({ locales: ctx.locales, defaultLocale: ctx.defaultLocale, locale, access: "edit" }),
    [ctx.locales, ctx.defaultLocale, locale],
  );
  const change =
    enabled !== saved.enabled
      ? t(enabled ? OP.changeMaintenanceOn : OP.changeMaintenanceOff)
      : t(OP.changeMessage);
  return (
    <ControlCard
      title={t(OP.maintenance)}
      description={t(OP.maintenanceHelp)}
      icon={<Wrench aria-hidden="true" />}
      status={
        <Badge tone={saved.enabled ? "warning" : "neutral"}>
          {t(saved.enabled ? OP.maintenanceOn : OP.maintenanceOff)}
        </Badge>
      }
      dirty={d.dirty}
      change={change}
      testId="app-maintenance"
      onReset={d.discard}
      onApply={d.apply}
    >
      <div className="flex items-center gap-3">
        <Switch
          id={id}
          checked={enabled}
          onCheckedChange={setEnabled}
          data-testid="app-maintenance-switch"
        />
        <label htmlFor={id} className="text-sm font-medium">
          {t(OP.maintenance)}
        </label>
      </div>
      <AppLocaleBar texts={message ? [message] : []} />
      <EditorFieldProvider value={field}>
        <ControlsOutdatedScope version={controls.updatedAt}>
          <PathPart part="maintenance">
            <EditorFieldRow
              field={MESSAGE_FIELD}
              value={message}
              onChange={(v) => {
                const value = v as Record<string, string> | undefined;
                setMessage(value && Object.keys(value).length ? value : undefined);
              }}
            />
          </PathPart>
        </ControlsOutdatedScope>
      </EditorFieldProvider>
    </ControlCard>
  );
}

type Builds = { ios?: number; android?: number };
const PLATFORMS = ["ios", "android"] as const;

/**
 * The event's uploaded builds, the ones a phone can have from a store, highest build number
 * first per platform. Dry runs are never uploaded, so none is here.
 */
function useUploadedBuilds() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useQuery(uploadedBuildsQuery(org.id, ctx.event.id));
}

function BuildsCard({ controls }: { controls: AppControlsResource }) {
  const t = useT();
  const uploaded = useUploadedBuilds();
  const same = (a: Builds, b: Builds) => PLATFORMS.every((p) => a[p] === b[p]);
  const d = useControlsDraft(
    controls,
    (c) => ({ min: c.minSupportedBuild as Builds, rec: c.recommendedBuild as Builds }),
    (from, v) =>
      same(v.min, from.min) && same(v.rec, from.rec)
        ? {}
        : { minSupportedBuild: v.min, recommendedBuild: v.rec },
  );
  const { min, rec } = d.draft;
  const setMin = (b: Builds) => d.setDraft((v) => ({ ...v, min: b }));
  const setRec = (b: Builds) => d.setDraft((v) => ({ ...v, rec: b }));
  const rows = [
    {
      key: "min",
      label: t(OP.minimum),
      help: t(OP.minimumHelp),
      state: min,
      set: setMin,
      saved: controls.minSupportedBuild,
    },
    {
      key: "rec",
      label: t(OP.recommended),
      help: t(OP.recommendedHelp),
      state: rec,
      set: setRec,
      saved: controls.recommendedBuild,
    },
  ] as const;
  return (
    <ControlCard
      title={t(OP.builds)}
      description={t(OP.buildsHelp)}
      icon={<Smartphone aria-hidden="true" />}
      dirty={d.dirty}
      change={t(OP.changeBuilds)}
      testId="app-builds"
      onReset={d.discard}
      onApply={d.apply}
    >
      {uploaded.error ? (
        <LoadError error={uploaded.error} retry={() => void uploaded.refetch()} />
      ) : null}
      <div className="grid gap-6 md:grid-cols-2">
        {rows.map((r) => (
          <fieldset key={r.key} className="flex flex-col gap-1.5">
            <legend className="text-sm font-medium">{r.label}</legend>
            <p className="-mt-0.5 text-xs text-muted-foreground md:min-h-8">{r.help}</p>
            <div className="flex flex-col gap-3">
              {PLATFORMS.map((p) => {
                const builds = (uploaded.data ?? []).filter((b) => b.platform === p);
                const value = r.state[p];
                // A number no uploaded build has (set through the API, or a build made
                // elsewhere) stays an option, so applying another field never loses it.
                const others = [...new Set([value, r.saved[p]])].filter(
                  (n): n is number => n !== undefined && !builds.some((b) => b.buildNumber === n),
                );
                const below = r.key === "rec" && value !== undefined && value < (min[p] ?? 0);
                return (
                  <Field
                    key={p}
                    label={t(p === "ios" ? OP.ios : OP.android)}
                    help={
                      below
                        ? t(OP.buildBelow)
                        : uploaded.data && !builds.length
                          ? t(OP.buildsEmpty)
                          : undefined
                    }
                  >
                    <Select
                      value={value === undefined ? "" : String(value)}
                      disabled={uploaded.isLoading}
                      onChange={(e) => {
                        const next = { ...r.state };
                        if (e.target.value === "") delete next[p];
                        else next[p] = Number(e.target.value);
                        r.set(next);
                      }}
                      data-testid={`app-build-${r.key}-${p}`}
                    >
                      <option value="">{t(OP.buildNone)}</option>
                      {builds.map((b) => (
                        <option key={b.id} value={b.buildNumber!}>
                          {t(OP.buildOption, {
                            version: b.version ?? b.shellVersion,
                            build: b.buildNumber!,
                            target: t(BS.target[b.target]),
                          })}
                        </option>
                      ))}
                      {others.map((n) => (
                        <option key={n} value={n}>
                          {t(OP.buildOther, { build: n })}
                        </option>
                      ))}
                    </Select>
                  </Field>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </ControlCard>
  );
}

/** Whether the app asks for the notification permission when it starts. */
function NotificationsCard({ controls }: { controls: AppControlsResource }) {
  const t = useT();
  const d = useControlsDraft(
    controls,
    (c) => ({ at: c.notificationsAtLaunch as AppNotificationsAtLaunch }),
    (from, v) => (v.at === from.at ? {} : { notificationsAtLaunch: v.at }),
  );
  const { at } = d.draft;
  return (
    <ControlCard
      title={t(OP.notifications)}
      description={t(OP.notificationsHelp)}
      icon={<BellRing aria-hidden="true" />}
      dirty={d.dirty}
      change={t(OP.changeNotifications[at])}
      testId="app-notifications"
      onReset={d.discard}
      onApply={d.apply}
    >
      <Field label={t(OP.notificationsAtLaunch)} help={t(OP.notificationsDoes[at])}>
        <Select
          value={at}
          onChange={(e) => d.setDraft({ at: e.target.value as AppNotificationsAtLaunch })}
          data-testid="app-notifications-at-launch"
        >
          {APP_NOTIFICATIONS_AT_LAUNCH.map((v) => (
            <option key={v} value={v}>
              {t(OP.notificationsOption[v])}
            </option>
          ))}
        </Select>
      </Field>
      <NotificationNumbers />
    </ControlCard>
  );
}

/**
 * What the choice is judged by, for who may read the insights: the installs with notifications
 * on now, and what people answered to the app's question in the last days.
 */
function NotificationNumbers() {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const { org, can } = useOrg();
  const q = useQuery({
    ...insightsQuery(
      org.id,
      { eventId: ctx.event.id },
      "overview",
      lastDays(ctx.timeZone, DEFAULT_RANGE_DAYS),
    ),
    enabled: can("insights:read"),
  });
  const o = q.data?.overview;
  if (!o) return null;
  const { total, notificationsEnabled: on } = o.installs;
  const asks = o.notificationAsks;
  const pct = (v: number | null) => (v === null ? t(IN.noValue) : f.percent(v));
  return (
    <div
      className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground"
      data-testid="app-notifications-numbers"
    >
      <p>
        {total
          ? t(OP.notificationsOn, { count: f.number(on), total, share: pct(on / total) })
          : t(OP.notificationsNoInstalls)}
      </p>
      <p>
        {asks.shown
          ? t(OP.notificationsAsked, {
              days: DEFAULT_RANGE_DAYS,
              shown: asks.shown,
              allowed: f.number(asks.allowed),
              share: pct(asks.allowedShare),
              later: f.number(asks.later),
            })
          : t(OP.notificationsNotAsked, { days: DEFAULT_RANGE_DAYS })}
      </p>
    </div>
  );
}

/**
 * The block types kill switches turn off, shown while one is on: unticking one and applying
 * turns it back on. Switching a block type off is done through the API.
 */
function SwitchesCard({ controls }: { controls: AppControlsResource }) {
  const t = useT();
  const d = useControlsDraft(
    controls,
    (c) => ({ on: [...c.killSwitches].sort() }),
    (from, v) => (v.on.join() === from.on.join() ? {} : { killSwitches: v.on }),
  );
  const on = new Set(d.draft.on);
  const back = controls.killSwitches.filter((s) => !on.has(s)).length;
  return (
    <ControlCard
      title={t(OP.switches)}
      description={t(OP.switchesHelp)}
      icon={<Ban aria-hidden="true" />}
      status={<Badge tone="danger">{controls.killSwitches.length}</Badge>}
      dirty={d.dirty}
      change={t(OP.changeSwitches, { count: back })}
      testId="app-switches"
      onReset={d.discard}
      onApply={d.apply}
    >
      <div className="grid gap-1 sm:grid-cols-2">
        {controls.killSwitches.map((key) => {
          const [type] = killedBlockTypes([key]);
          const label = type ? blockRegistry.get(type)?.label : undefined;
          return (
            <label
              key={key}
              className={cn(
                "flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-muted",
                on.has(key) && "bg-destructive/5",
              )}
            >
              <Checkbox
                className="mt-0.5"
                checked={on.has(key)}
                onChange={(e) =>
                  d.setDraft((v) => ({
                    on: e.target.checked
                      ? [...new Set([...v.on, key])].sort()
                      : v.on.filter((k) => k !== key),
                  }))
                }
                data-testid={`app-switch-${key}`}
              />
              <span className="flex min-w-0 flex-col">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {label ? t(label) : key}
                  {on.has(key) ? <Badge tone="danger">{t(OP.off)}</Badge> : null}
                </span>
                {label ? <code className="text-[11px] text-muted-foreground">{key}</code> : null}
              </span>
            </label>
          );
        })}
      </div>
    </ControlCard>
  );
}
