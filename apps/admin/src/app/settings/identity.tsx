/**
 * The app's identity, the first tab of the app's settings: what each platform still
 * lacks for a real build as a checklist, the store identifiers, the name under the icon per locale,
 * the URL scheme and launch colour, the version builds get, the store settings with whether each
 * store lists the app and the Play signing certificates its links need, and the rollout
 * ring the operator set. Everyone reads it; `settings:manage` changes it,
 * and only an instance admin moves the app to another ring.
 */
import { msg } from "@openodeon/i18n";
import {
  androidApplicationId,
  APP_RINGS,
  appVersion,
  iosBundleId,
  urlScheme,
  type AppRing,
} from "@openodeon/schema";
import type { AppIdentity, AppIdentityInput } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  cn,
  Field,
  Input,
  Select,
  Switch,
  Textarea,
  useFieldControl,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ComponentProps, type FormEvent } from "react";
import { useWrite } from "../../api/write.ts";
import { useInstanceAdmin } from "../../auth/instance.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { EditorFieldProvider } from "../../editor/widgets/context.ts";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { useRecordDraft } from "../../forms/record-draft.ts";
import { FORM_ROWS_3XL, FormBar, SaveBar, SubmitButton } from "../../forms/save-bar.tsx";
import { LocaleSwitcher } from "../../forms/schema-form.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { appIdentityQuery, appKeys } from "../queries.ts";
import { identityApi } from "./identity-api.ts";
import { PlatformMark } from "./platform-icons.tsx";
import { RequirementList } from "./requirements.tsx";
import { APPLE_ID } from "./secrets.ts";
import { ShareApp } from "./share-app.tsx";
import { AppSettingsTabs, AS, Panel } from "./shared.tsx";

const DISPLAY_NAME_MAX = 30;

export const AI = {
  checklist: msg("admin.app.identity.checklist", "Before a real build"),
  checklistHelp: msg(
    "admin.app.identity.checklist_help",
    "A dry run needs only the app's id and its name. A build for the stores needs everything below.",
  ),
  ready: msg("admin.app.identity.ready", "Ready"),
  notReady: msg(
    "admin.app.identity.not_ready",
    "{count, plural, one {# thing missing} other {# things missing}}",
  ),
  ids: msg("admin.app.identity.ids", "Identity"),
  idsHelp: msg(
    "admin.app.identity.ids_help",
    "The ids are the ones you registered with Apple and Google. Once an app is in a store, its id cannot change.",
  ),
  iosBundleId: msg("admin.app.identity.ios_bundle_id", "iOS bundle id"),
  androidApplicationId: msg("admin.app.identity.android_application_id", "Android application id"),
  appIdHelp: msg("admin.app.identity.app_id_help", "Like org.myfestival.app."),
  displayName: msg("admin.app.identity.display_name", "Name under the icon"),
  displayNameHelp: msg(
    "admin.app.identity.display_name_help",
    "At most 30 characters; phones cut it shorter, about 12 fit under an icon.",
  ),
  urlScheme: msg("admin.app.identity.url_scheme", "URL scheme"),
  urlSchemeHelp: msg(
    "admin.app.identity.url_scheme_help",
    "Links starting with this open the app: myfest gives myfest://.",
  ),
  icon: msg("admin.app.identity.icon", "Icon and launch screen"),
  iconHelp: msg(
    "admin.app.identity.icon_help",
    "They come from the app's Design, in its published version, else its draft.",
  ),
  openDesign: msg("admin.app.identity.open_design", "Open Design"),
  iconSet: msg("admin.app.identity.icon_set", "Icon chosen"),
  iconMissing: msg("admin.app.identity.icon_missing", "No icon yet"),
  splashSet: msg("admin.app.identity.splash_set", "Launch image chosen"),
  splashMissing: msg("admin.app.identity.splash_missing", "No launch image"),
  bundled: msg(
    "admin.app.identity.bundled",
    "Builds carry the published app, version {version}, so a first launch works offline.",
  ),
  notPublished: msg(
    "admin.app.identity.not_published",
    "The app is not published yet: a build would carry the festival's default app.",
  ),
  versions: msg("admin.app.identity.versions", "Version"),
  version: msg("admin.app.identity.version", "Store version"),
  versionHelp: msg(
    "admin.app.identity.version_help",
    "Three numbers, like 1.4.0: what the stores show, unless a build names another. Each build also gets a build number one higher than the last.",
  ),
  stores: msg("admin.app.identity.stores", "Stores"),
  appleTeamId: msg("admin.app.identity.apple_team_id", "Apple team id"),
  ascAppId: msg("admin.app.identity.asc_app_id", "App Store Connect app id"),
  ascAppIdHelp: msg(
    "admin.app.identity.asc_app_id_help",
    "The number in App Store Connect > App Information (Apple ID).",
  ),
  playTrack: msg("admin.app.identity.play_track", "Play track"),
  playTrackHelp: msg(
    "admin.app.identity.play_track_help",
    "Where Android builds for testers go. Builds for review go to production.",
  ),
  iosStoreListed: msg("admin.app.identity.ios_store_listed", "Listed on the App Store"),
  iosStoreListedHelp: msg(
    "admin.app.identity.ios_store_listed_help",
    "Turn this on once anyone can find the app in the App Store: the app's link then offers it to people who do not have the app.",
  ),
  iosStoreListedNeeds: msg(
    "admin.app.identity.ios_store_listed_needs",
    "Fill in the App Store Connect app id first.",
  ),
  androidStoreListed: msg("admin.app.identity.android_store_listed", "Listed on Google Play"),
  androidStoreListedHelp: msg(
    "admin.app.identity.android_store_listed_help",
    "Turn this on once anyone can find the app on Google Play: the app's link then offers it to people who do not have the app.",
  ),
  androidStoreListedNeeds: msg(
    "admin.app.identity.android_store_listed_needs",
    "Fill in the Android application id first.",
  ),
  certFingerprints: msg(
    "admin.app.identity.cert_fingerprints",
    "Play signing certificate fingerprints",
  ),
  certFingerprintsHelp: msg(
    "admin.app.identity.cert_fingerprints_help",
    "With them, a tap on the app's link opens the Android app directly, without the page in between. Copy the SHA-256 certificate fingerprint from Play Console > Test and release > App integrity > App signing. One per line, at most four.",
  ),
  track: {
    internal: msg("admin.app.identity.track.internal", "Internal testing"),
    alpha: msg("admin.app.identity.track.alpha", "Closed testing (alpha)"),
    beta: msg("admin.app.identity.track.beta", "Open testing (beta)"),
    production: msg("admin.app.identity.track.production", "Production"),
  },
  ring: msg("admin.app.identity.ring", "Rollout ring"),
  ringHelp: msg(
    "admin.app.identity.ring_help",
    "New versions of the app shell reach apps ring by ring: internal first, then canary, then everyone else. Instance admins set it.",
  ),
  ringName: {
    internal: msg("admin.app.identity.ring.internal", "Internal"),
    canary: msg("admin.app.identity.ring.canary", "Canary"),
    general: msg("admin.app.identity.ring.general", "General"),
  },
  ringSave: msg("admin.app.identity.ring_save", "Move to this ring"),
  ringSaved: msg("admin.app.identity.ring_saved", "The app is now in the {ring} ring."),
  save: msg("admin.app.identity.save", "Save"),
  saving: msg("admin.app.identity.saving", "Saving…"),
  saved: msg("admin.app.identity.saved", "Identity saved."),
  unsaved: msg("admin.app.identity.unsaved", "Unsaved changes"),
  discard: msg("admin.app.identity.discard", "Discard"),
  readOnly: msg(
    "admin.app.identity.read_only",
    "Only the organization's owners and admins can change the app's identity.",
  ),
  fix: msg("admin.app.identity.fix", "Some values need fixing before saving."),
  invalid: {
    appId: msg(
      "admin.app.identity.invalid.app_id",
      "A reverse domain name, like org.myfestival.app.",
    ),
    scheme: msg(
      "admin.app.identity.invalid.scheme",
      "Lowercase letters, digits, plus, dot and dash, starting with a letter.",
    ),
    version: msg("admin.app.identity.invalid.version", "Three numbers, like 1.4.0."),
    team: msg("admin.app.identity.invalid.team", "Ten capital letters and digits."),
    asc: msg("admin.app.identity.invalid.asc", "Digits only."),
    fingerprint: msg(
      "admin.app.identity.invalid.fingerprint",
      "Each line is a SHA-256 fingerprint: 32 pairs of hex digits separated by colons, like 14:6D:E9:…",
    ),
    fingerprints: msg("admin.app.identity.invalid.fingerprints", "At most four fingerprints."),
    fingerprintTwice: msg(
      "admin.app.identity.invalid.fingerprint_twice",
      "The same fingerprint is on two lines.",
    ),
    listed: msg(
      "admin.app.identity.invalid.listed",
      "A store can be marked as listed once the app's id there is filled in.",
    ),
    server: msg("admin.app.identity.invalid.server", "The server refused this value."),
  },
};

const DISPLAY_NAME_FIELD: FieldDesc = {
  name: "displayName",
  kind: "text",
  label: AI.displayName,
  help: AI.displayNameHelp,
  translatable: true,
  required: false,
  multiple: false,
  maxLength: DISPLAY_NAME_MAX,
};

interface Values {
  iosBundleId: string;
  androidApplicationId: string;
  displayName: Record<string, string>;
  urlScheme: string;
  version: string;
  appleTeamId: string;
  ascAppId: string;
  playTrack: AppIdentity["playTrack"];
  iosStoreListed: boolean;
  androidStoreListed: boolean;
  /** One fingerprint per line, as typed or pasted. */
  androidCertFingerprints: string;
}

const valuesOf = (i: AppIdentity): Values => ({
  iosBundleId: i.iosBundleId ?? "",
  androidApplicationId: i.androidApplicationId ?? "",
  displayName: { ...i.displayName },
  urlScheme: i.urlScheme ?? "",
  version: i.version,
  appleTeamId: i.appleTeamId ?? "",
  ascAppId: i.ascAppId ?? "",
  playTrack: i.playTrack,
  iosStoreListed: i.iosStoreListed,
  androidStoreListed: i.androidStoreListed,
  androidCertFingerprints: i.androidCertFingerprints.join("\n"),
});

/** Signing certificates the server takes at most. */
const FINGERPRINTS_MAX = 4;
/** A SHA-256 fingerprint as the server takes it: 32 uppercase hex pairs joined by `:`. */
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** 32 bytes as hex pairs, each pair after the first preceded by `:`, `-`, white space or nothing. */
const PASTED_FINGERPRINT = /^[0-9A-F]{2}((?::|-|\s+)?[0-9A-F]{2}){31}$/;

/**
 * The fingerprints of the field, one per non-empty line, in the server's form. What people copy is
 * accepted: Play Console's form, keytool's with its `SHA256:` or `SHA-256:` label, pairs separated
 * by spaces or dashes or by nothing, lower case, a trailing comma or semicolon. A line that is not
 * 32 bytes stays as written, for the check to refuse.
 */
export function fingerprintList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) =>
      l
        .trim()
        .toUpperCase()
        .replace(/^SHA-?256\s*:\s*/, "")
        .replace(/[,;]$/, "")
        .trim(),
    )
    .filter(Boolean)
    .map((l) =>
      PASTED_FINGERPRINT.test(l)
        ? l
            .replace(/[\s:-]/g, "")
            .match(/../g)!
            .join(":")
        : l,
    );
}

const NULLABLE = [
  "iosBundleId",
  "androidApplicationId",
  "urlScheme",
  "appleTeamId",
  "ascAppId",
] as const;

/** The patch from the stored identity to the form's values: only what changed. */
export function identityPatch(stored: Values, v: Values): AppIdentityInput {
  const patch: AppIdentityInput = {};
  for (const k of NULLABLE) {
    const next = v[k].trim();
    if (next !== stored[k]) (patch as Record<string, unknown>)[k] = next || null;
  }
  if (v.version.trim() !== stored.version) patch.version = v.version.trim();
  if (v.playTrack !== stored.playTrack) patch.playTrack = v.playTrack;
  if (v.iosStoreListed !== stored.iosStoreListed) patch.iosStoreListed = v.iosStoreListed;
  if (v.androidStoreListed !== stored.androidStoreListed)
    patch.androidStoreListed = v.androidStoreListed;
  const prints = fingerprintList(v.androidCertFingerprints);
  if (JSON.stringify(prints) !== JSON.stringify(fingerprintList(stored.androidCertFingerprints)))
    patch.androidCertFingerprints = prints;
  const names = Object.fromEntries(
    Object.entries(v.displayName)
      .map(([l, s]) => [l, s.trim()] as const)
      .filter(([, s]) => s),
  );
  if (JSON.stringify(names) !== JSON.stringify(stored.displayName)) patch.displayName = names;
  return patch;
}

/** The form's checks, by field: the same patterns the server applies. */
export function identityErrors(v: Values): Partial<Record<keyof Values, keyof typeof AI.invalid>> {
  const e: Partial<Record<keyof Values, keyof typeof AI.invalid>> = {};
  const has = (s: string) => s.trim() !== "";
  if (has(v.iosBundleId) && !iosBundleId.safeParse(v.iosBundleId.trim()).success)
    e.iosBundleId = "appId";
  if (
    has(v.androidApplicationId) &&
    !androidApplicationId.safeParse(v.androidApplicationId.trim()).success
  )
    e.androidApplicationId = "appId";
  if (has(v.urlScheme) && !urlScheme.safeParse(v.urlScheme.trim()).success) e.urlScheme = "scheme";
  if (!appVersion.safeParse(v.version.trim()).success) e.version = "version";
  if (has(v.appleTeamId) && !APPLE_ID.test(v.appleTeamId.trim())) e.appleTeamId = "team";
  if (has(v.ascAppId) && !/^[0-9]{1,20}$/.test(v.ascAppId.trim())) e.ascAppId = "asc";
  if (v.iosStoreListed && !has(v.ascAppId)) e.iosStoreListed = "listed";
  if (v.androidStoreListed && !has(v.androidApplicationId)) e.androidStoreListed = "listed";
  const prints = fingerprintList(v.androidCertFingerprints);
  if (prints.some((p) => !FINGERPRINT.test(p))) e.androidCertFingerprints = "fingerprint";
  else if (prints.length > FINGERPRINTS_MAX) e.androidCertFingerprints = "fingerprints";
  else if (new Set(prints).size !== prints.length) e.androidCertFingerprints = "fingerprintTwice";
  return e;
}

export function AppIdentityScreen() {
  const t = useT();
  const { org } = useOrg();
  const { event } = useEventCtx();
  useDocumentTitle(t(AS.tabIdentity));
  const q = useQuery(appIdentityQuery(org.id, event.id));
  return (
    <>
      <PageHeader title={t(AS.title)} actions={<ShareApp />} />
      <AppSettingsTabs current="identity" />
      {q.isLoading ? (
        <Loading shape="form" />
      ) : q.error || !q.data ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : (
        <IdentityForm key={event.id} identity={q.data} />
      )}
    </>
  );
}

function IdentityForm({ identity }: { identity: AppIdentity }) {
  const instanceAdmin = useInstanceAdmin();
  const t = useT();
  const toast = useToast();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAppPaths();
  const qc = useQueryClient();
  const canWrite = can("settings:manage");
  const [locale, setLocale] = useState(ctx.defaultLocale);
  const [errors, setErrors] = useState<Partial<Record<keyof Values, keyof typeof AI.invalid>>>({});
  const d = useRecordDraft(identity, {
    toDraft: valuesOf,
    toPatch: identityPatch,
    send: (patch) => identityApi.update(ctx.event.id, patch),
    done: t(AI.saved),
    after: (next) => qc.setQueryData(appKeys.identity(org.id, ctx.event.id), next),
    failure: "inline",
  });
  const { draft: v, setDraft: setV, dirty } = d;
  // A refusal that names a field shows on it; any other shows above the save bar.
  const refused = d.errorField;
  const serverError = refused ? null : d.error;
  const set = <K extends keyof Values>(k: K, value: Values[K]) => {
    setV((x) => {
      const next = { ...x, [k]: value };
      // A store lists an app by its id there: without the id, the app is not marked as listed.
      if (k === "ascAppId" && !next.ascAppId.trim()) next.iosStoreListed = false;
      if (k === "androidApplicationId" && !next.androidApplicationId.trim())
        next.androidStoreListed = false;
      return next;
    });
    if (errors[k]) setErrors(({ [k]: _gone, ...rest }) => rest);
    if (refused === k) d.dismissError();
  };
  const listed = (
    k: "iosStoreListed" | "androidStoreListed",
    id: "ascAppId" | "androidApplicationId",
  ) => {
    const ready = v[id].trim() !== "";
    const words =
      k === "iosStoreListed"
        ? { label: AI.iosStoreListed, help: AI.iosStoreListedHelp, needs: AI.iosStoreListedNeeds }
        : {
            label: AI.androidStoreListed,
            help: AI.androidStoreListedHelp,
            needs: AI.androidStoreListedNeeds,
          };
    return (
      <Field
        inline
        label={t(words.label)}
        help={t(ready ? words.help : words.needs)}
        error={err(k)}
        className="max-w-xl"
      >
        <FieldSwitch
          checked={v[k]}
          disabled={!canWrite || !ready}
          onCheckedChange={(on) => set(k, on)}
          testId={`identity-${k}`}
        />
      </Field>
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    d.dismissError();
    const errs = identityErrors(v);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast({ title: t(AI.fix), tone: "danger", duration: 4000 });
      return;
    }
    void d.save();
  };
  const err = (k: keyof Values) => {
    const listed = k === "iosStoreListed" || k === "androidStoreListed";
    const error = errors[k] ?? (refused === k ? (listed ? "listed" : "server") : undefined);
    return error ? t(AI.invalid[error]) : undefined;
  };
  const missingNames = (l: string) =>
    l !== ctx.defaultLocale && v.displayName[ctx.defaultLocale] && !v.displayName[l] ? 1 : 0;
  const text = (k: keyof Values, extra: Partial<ComponentProps<typeof Input>> = {}) => (
    <Input
      value={v[k] as string}
      disabled={!canWrite}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => set(k, e.target.value as never)}
      {...extra}
    />
  );
  return (
    <form noValidate onSubmit={submit} className={cn("flex flex-col gap-5", FORM_ROWS_3XL)}>
      {!canWrite ? <Alert tone="info">{t(AI.readOnly)}</Alert> : null}
      {ctx.locales.length > 1 ? (
        <FormBar>
          <LocaleSwitcher
            locales={ctx.locales}
            value={locale}
            onChange={setLocale}
            missing={missingNames}
          />
        </FormBar>
      ) : null}
      {serverError ? <Alert tone="danger">{errorMessage(t, serverError)}</Alert> : null}

      <Panel title={t(AI.checklist)} description={t(AI.checklistHelp)} testId="identity-checklist">
        <div className="grid gap-5 sm:grid-cols-2">
          {(["ios", "android"] as const).map((p) => (
            <div key={p} className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <PlatformMark platform={p} />
                {identity.missing[p].length ? (
                  <Badge tone="warning">
                    {t(AI.notReady, { count: identity.missing[p].length })}
                  </Badge>
                ) : (
                  <Badge tone="success">{t(AI.ready)}</Badge>
                )}
              </div>
              <RequirementList platform={p} missing={identity.missing[p]} here={paths.settings} />
            </div>
          ))}
        </div>
      </Panel>

      <Panel title={t(AI.ids)} description={t(AI.idsHelp)}>
        <div className="grid items-start gap-x-4 gap-y-5 sm:grid-cols-2">
          <Field label={t(AI.iosBundleId)} help={t(AI.appIdHelp)} error={err("iosBundleId")}>
            {text("iosBundleId", { className: "font-mono", placeholder: "org.myfestival.app" })}
          </Field>
          <Field
            label={t(AI.androidApplicationId)}
            help={t(AI.appIdHelp)}
            error={err("androidApplicationId")}
          >
            {text("androidApplicationId", {
              className: "font-mono",
              placeholder: "org.myfestival.app",
            })}
          </Field>
        </div>
        <EditorFieldProvider
          value={{
            locales: ctx.locales,
            defaultLocale: ctx.defaultLocale,
            locale,
            access: canWrite ? "edit" : "read",
          }}
        >
          <div className="sm:max-w-[calc(50%-0.5rem)]">
            <EditorFieldRow
              field={DISPLAY_NAME_FIELD}
              value={v.displayName}
              onChange={(next) => set("displayName", (next ?? {}) as Record<string, string>)}
            />
          </div>
        </EditorFieldProvider>
        <div className="grid items-start gap-x-4 gap-y-5 sm:grid-cols-2">
          <Field label={t(AI.urlScheme)} help={t(AI.urlSchemeHelp)} error={err("urlScheme")}>
            {text("urlScheme", { className: "font-mono", placeholder: "myfest" })}
          </Field>
        </div>
        <div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{t(AI.icon)}</span>
            <Link to={paths.theme} className="text-sm ui-link">
              {t(AI.openDesign)}
            </Link>
          </div>
          <p className="text-muted-foreground">{t(AI.iconHelp)}</p>
          <div className="flex flex-wrap gap-2">
            <Badge tone={identity.iconId ? "success" : "warning"}>
              {t(identity.iconId ? AI.iconSet : AI.iconMissing)}
            </Badge>
            <Badge tone={identity.splashId ? "success" : "neutral"}>
              {t(identity.splashId ? AI.splashSet : AI.splashMissing)}
            </Badge>
          </div>
          <p className="text-muted-foreground">
            {identity.appVersion
              ? t(AI.bundled, { version: identity.appVersion })
              : t(AI.notPublished)}
          </p>
        </div>
      </Panel>

      <Panel title={t(AI.versions)}>
        <Field
          label={t(AI.version)}
          help={t(AI.versionHelp)}
          error={err("version")}
          className="sm:max-w-[calc(50%-0.5rem)]"
        >
          {text("version", {
            className: "w-32 font-mono",
            inputMode: "decimal",
            placeholder: "1.0.0",
          })}
        </Field>
      </Panel>

      <Panel title={t(AI.stores)}>
        <div className="grid items-start gap-x-4 gap-y-5 sm:grid-cols-2">
          <Field label={t(AI.appleTeamId)} error={err("appleTeamId")}>
            {text("appleTeamId", { className: "font-mono uppercase", maxLength: 10 })}
          </Field>
          <Field label={t(AI.ascAppId)} help={t(AI.ascAppIdHelp)} error={err("ascAppId")}>
            {text("ascAppId", { className: "font-mono", inputMode: "numeric" })}
          </Field>
        </div>
        {listed("iosStoreListed", "ascAppId")}
        <Field
          label={t(AI.playTrack)}
          help={t(AI.playTrackHelp)}
          className="sm:max-w-[calc(50%-0.5rem)]"
        >
          <Select
            value={v.playTrack}
            disabled={!canWrite}
            onChange={(e) => set("playTrack", e.target.value as Values["playTrack"])}
          >
            {(["internal", "alpha", "beta", "production"] as const).map((k) => (
              <option key={k} value={k}>
                {t(AI.track[k])}
              </option>
            ))}
          </Select>
        </Field>
        {listed("androidStoreListed", "androidApplicationId")}
        <Field
          label={t(AI.certFingerprints)}
          help={t(AI.certFingerprintsHelp)}
          error={err("androidCertFingerprints")}
        >
          <Textarea
            value={v.androidCertFingerprints}
            disabled={!canWrite}
            rows={2}
            autoComplete="off"
            spellCheck={false}
            placeholder="14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5" // i18n-ignore: an example fingerprint
            className="font-mono text-xs"
            onChange={(e) => set("androidCertFingerprints", e.target.value)}
            data-testid="identity-fingerprints"
          />
        </Field>
      </Panel>

      {instanceAdmin ? <RingPanel ring={identity.ring} /> : null}
      {canWrite ? (
        <SaveBar
          dirty={dirty}
          unsaved={t(AI.unsaved)}
          discard={t(AI.discard)}
          onDiscard={() => (d.discard(), setErrors({}))}
        >
          <SubmitButton
            pending={d.saving}
            disabled={!dirty || d.saving}
            data-testid="identity-save"
          >
            {d.saving ? t(AI.saving) : t(AI.save)}
          </SubmitButton>
        </SaveBar>
      ) : null}
    </form>
  );
}

/** A switch inside a `Field`, named by its label and described by its help and error. */
function FieldSwitch({
  checked,
  disabled,
  onCheckedChange,
  testId,
}: {
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (on: boolean) => void;
  testId: string;
}) {
  const control = useFieldControl();
  return (
    <Switch
      id={control.id}
      aria-describedby={control["aria-describedby"]}
      aria-invalid={control["aria-invalid"]}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      data-testid={testId}
    />
  );
}

/** The rollout ring, which an instance admin sets: other members do not see it. */
function RingPanel({ ring }: { ring: AppRing }) {
  const t = useT();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const [next, setNext] = useState<AppRing>(ring);
  useEffect(() => setNext(ring), [ring]);
  const move = useWrite({
    run: () => identityApi.setRing(event.id, next),
    done: (r) => t(AI.ringSaved, { ring: t(AI.ringName[r.ring]) }),
    invalidates: [appKeys.identity(org.id, event.id)],
  });
  return (
    <Panel
      title={t(AI.ring)}
      description={t(AI.ringHelp)}
      actions={<Badge tone={ring === "general" ? "neutral" : "info"}>{t(AI.ringName[ring])}</Badge>}
      testId="identity-ring"
    >
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t(AI.ring)}>
          <Select
            value={next}
            className="w-auto"
            onChange={(e) => setNext(e.target.value as AppRing)}
          >
            {APP_RINGS.map((r) => (
              <option key={r} value={r}>
                {t(AI.ringName[r])}
              </option>
            ))}
          </Select>
        </Field>
        <Button
          type="button"
          variant="outline"
          disabled={next === ring || move.isPending}
          onClick={() => move.mutate()}
        >
          {t(AI.ringSave)}
        </Button>
      </div>
    </Panel>
  );
}
