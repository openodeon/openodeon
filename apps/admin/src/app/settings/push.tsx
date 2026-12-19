/**
 * Push credentials, a tab of the app's settings for `credentials:manage`: the event's own
 * APNs key and Firebase service account, each a write-only card. The public parts show (key id,
 * team id, bundle id; the project and the service account's address), the secrets never.
 */
import { msg } from "@openodeon/i18n";
import type { PushCredentials } from "@openodeon/sdk";
import { Field, Input } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { F } from "../../forms/schema-form.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import {
  CredentialCard,
  CredentialForm,
  PasteOrUpload,
  SECRET_ERRORS,
} from "./credential-card.tsx";
import { appIdentityQuery, appKeys, pushCredentialsQuery } from "../queries.ts";
import {
  APP_ID,
  APPLE_ID,
  checkP8,
  isSecretError,
  keyIdFromFileName,
  readServiceAccount,
} from "./secrets.ts";
import { ShareApp } from "./share-app.tsx";
import { AppSettingsTabs, AS, CredentialsForbidden } from "./shared.tsx";
import { PlatformMark } from "./platform-icons.tsx";

export const PC = {
  apnsName: msg("admin.app.push_credentials.apns", "Apple Push Notification key"),
  apnsHelp: msg(
    "admin.app.push_credentials.apns_help",
    "A .p8 key with the Apple Push Notifications service enabled, from Certificates, Identifiers & Profiles > Keys in your Apple developer account. When Apple asks, choose the environment Sandbox & Production and the key restriction Team Scoped (All Topics). One key serves every app of the team.",
  ),
  fcmName: msg("admin.app.push_credentials.fcm", "Firebase service account"),
  fcmHelp: msg(
    "admin.app.push_credentials.fcm_help",
    "The key of a service account of your Firebase project, from Project settings > Service accounts > Generate new private key.",
  ),
  keyId: msg("admin.app.push_credentials.key_id", "Key id"),
  teamId: msg("admin.app.push_credentials.team_id", "Team id"),
  bundleId: msg("admin.app.push_credentials.bundle_id", "Bundle id"),
  bundleHelp: msg(
    "admin.app.push_credentials.bundle_help",
    "The iOS app's bundle id, which notifications are addressed to.",
  ),
  p8: msg("admin.app.push_credentials.p8", "Key file (.p8)"),
  p8Help: msg(
    "admin.app.push_credentials.p8_help",
    "Apple lets you download it once. Uploading AuthKey_….p8 fills in the key id.",
  ),
  googleServices: msg(
    "admin.app.push_credentials.google_services",
    "App configuration (google-services.json)",
  ),
  googleServicesHelp: msg(
    "admin.app.push_credentials.google_services_help",
    "From Project settings > Your apps in Firebase, for the Android app with this event's application id. Android builds need it to receive notifications. Leave it empty to keep the one already stored.",
  ),
  firebaseApp: msg("admin.app.push_credentials.firebase_app", "Android app"),
  firebaseAppMissing: msg(
    "admin.app.push_credentials.firebase_app_missing",
    "No app configuration: Android builds get no notifications",
  ),
  project: msg("admin.app.push_credentials.project", "Project"),
  account: msg("admin.app.push_credentials.account", "Service account"),
  serviceAccount: msg("admin.app.push_credentials.service_account", "Service account key (.json)"),
  serviceAccountRead: msg(
    "admin.app.push_credentials.service_account_read",
    "Project {project}, service account {email}.",
  ),
  appleId: msg(
    "admin.app.push_credentials.apple_id",
    "Ten capital letters and digits, as Apple shows it.",
  ),
  appId: msg(
    "admin.app.push_credentials.app_id",
    "A reverse domain name, like org.myfestival.app.",
  ),
};

export function PushCredentialsScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(AS.tabPush));
  return (
    <>
      <PageHeader title={t(AS.title)} actions={<ShareApp />} />
      <AppSettingsTabs current="push" />
      {can("credentials:manage") ? <PushCredentialCards /> : <CredentialsForbidden />}
    </>
  );
}

function PushCredentialCards() {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const q = useQuery(pushCredentialsQuery(org.id, event.id));
  if (q.isLoading) return <Loading shape="cards" count={2} />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <PushCredentialCard platform="ios" c={q.data} />
      <PushCredentialCard platform="android" c={q.data} />
    </div>
  );
}

/** A platform's push credential as a card: what is stored, and the form that sets or replaces it. */
export function PushCredentialCard({
  platform,
  c,
}: {
  platform: "ios" | "android";
  c: PushCredentials;
}) {
  const t = useT();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const qc = useQueryClient();
  const identity = useQuery(appIdentityQuery(org.id, event.id));
  const set = (next: PushCredentials) =>
    qc.setQueryData(appKeys.pushCredentials(org.id, event.id), next);
  const refresh = () =>
    qc.invalidateQueries({ queryKey: appKeys.pushCredentials(org.id, event.id) });
  if (platform === "ios")
    return (
      <CredentialCard
        testId="push-credential-ios"
        name={t(PC.apnsName)}
        icon={<PlatformMark platform="ios" />}
        description={t(PC.apnsHelp)}
        canManage
        state={
          c.ios
            ? {
                updatedAt: c.ios.updatedAt,
                readable: c.ios.readable,
                parts: [
                  { label: t(PC.keyId), value: c.ios.keyId },
                  { label: t(PC.teamId), value: c.ios.teamId },
                  { label: t(PC.bundleId), value: c.ios.bundleId },
                ],
              }
            : null
        }
        renderForm={(done) => (
          <ApnsForm
            initial={{
              keyId: c.ios?.keyId ?? "",
              teamId: c.ios?.teamId ?? identity.data?.appleTeamId ?? "",
              bundleId: c.ios?.bundleId ?? identity.data?.iosBundleId ?? "",
            }}
            onSaved={set}
            done={done}
          />
        )}
        onRemove={async () => {
          await api.pushCredentials.delete("ios", { event: event.id });
          await refresh();
        }}
      />
    );
  return (
    <CredentialCard
      testId="push-credential-android"
      name={t(PC.fcmName)}
      icon={<PlatformMark platform="android" />}
      description={t(PC.fcmHelp)}
      canManage
      state={
        c.android
          ? {
              updatedAt: c.android.updatedAt,
              readable: c.android.readable,
              parts: [
                { label: t(PC.project), value: c.android.projectId },
                { label: t(PC.account), value: c.android.clientEmail },
                { label: t(PC.firebaseApp), value: c.android.appId ?? t(PC.firebaseAppMissing) },
              ],
            }
          : null
      }
      renderForm={(done) => (
        <FcmForm
          save={async (serviceAccount, googleServices) =>
            set(
              await api.pushCredentials.put(
                "android",
                { serviceAccount, ...(googleServices ? { googleServices } : {}) },
                { event: event.id },
              ),
            )
          }
          done={done}
        />
      )}
      onRemove={async () => {
        await api.pushCredentials.delete("android", { event: event.id });
        await refresh();
      }}
    />
  );
}

function ApnsForm({
  initial,
  onSaved,
  done,
}: {
  initial: { keyId: string; teamId: string; bundleId: string };
  onSaved: (c: PushCredentials) => void;
  done: () => void;
}) {
  const t = useT();
  const { event } = useEventCtx();
  const [v, setV] = useState({ ...initial, p8: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const err = (k: string) => errors[k];
  return (
    <CredentialForm
      name={t(PC.apnsName)}
      onDone={done}
      submit={async () => {
        const e: Record<string, string> = {};
        const keyId = v.keyId.trim().toUpperCase();
        const teamId = v.teamId.trim().toUpperCase();
        const bundleId = v.bundleId.trim();
        if (!APPLE_ID.test(keyId)) e.keyId = t(PC.appleId);
        if (!APPLE_ID.test(teamId)) e.teamId = t(PC.appleId);
        if (!APP_ID.test(bundleId)) e.bundleId = t(PC.appId);
        const p8 = checkP8(v.p8);
        if (p8) e.p8 = t(SECRET_ERRORS[p8]);
        setErrors(e);
        if (Object.keys(e).length) return false;
        onSaved(
          await api.pushCredentials.put(
            "ios",
            { keyId, teamId, bundleId, p8: v.p8.trim() },
            { event: event.id },
          ),
        );
        return true;
      }}
    >
      <div className="flex flex-wrap gap-4">
        <Field
          label={t(PC.keyId)}
          error={err("keyId")}
          requiredLabel={t(F.required)}
          className="w-40"
        >
          <Input
            value={v.keyId}
            maxLength={10}
            autoComplete="off"
            className="font-mono uppercase"
            onChange={(e) => setV({ ...v, keyId: e.target.value })}
          />
        </Field>
        <Field
          label={t(PC.teamId)}
          error={err("teamId")}
          requiredLabel={t(F.required)}
          className="w-40"
        >
          <Input
            value={v.teamId}
            maxLength={10}
            autoComplete="off"
            className="font-mono uppercase"
            onChange={(e) => setV({ ...v, teamId: e.target.value })}
          />
        </Field>
        <Field
          label={t(PC.bundleId)}
          help={t(PC.bundleHelp)}
          error={err("bundleId")}
          requiredLabel={t(F.required)}
          className="min-w-56 flex-1"
        >
          <Input
            value={v.bundleId}
            autoComplete="off"
            spellCheck={false}
            placeholder="org.myfestival.app" // i18n-ignore: an example bundle id
            className="font-mono"
            onChange={(e) => setV({ ...v, bundleId: e.target.value })}
          />
        </Field>
      </div>
      <PasteOrUpload
        label={t(PC.p8)}
        help={t(PC.p8Help)}
        accept=".p8,text/plain"
        value={v.p8}
        error={err("p8")}
        placeholder="-----BEGIN PRIVATE KEY-----" // i18n-ignore: the first line of a key file
        onChange={(p8, file) => {
          const id = file ? keyIdFromFileName(file) : null;
          setV((x) => ({ ...x, p8, ...(id && !x.keyId ? { keyId: id } : {}) }));
        }}
      />
    </CredentialForm>
  );
}

/** A Google service account key, read in the browser to show which account it is before saving. */
/** The Firebase service account key and, for Android builds, the app's `google-services.json`. */
function FcmForm({
  save,
  done,
}: {
  save: (serviceAccount: string, googleServices?: string) => Promise<unknown>;
  done: () => void;
}) {
  const t = useT();
  const [key, setKey] = useState("");
  const [client, setClient] = useState("");
  const [errors, setErrors] = useState<{ key?: string; client?: string }>({});
  const read = key.trim() ? readServiceAccount(key) : null;
  return (
    <CredentialForm
      name={t(PC.fcmName)}
      onDone={done}
      submit={async () => {
        const e: typeof errors = {};
        const r = readServiceAccount(key);
        if (isSecretError(r)) e.key = t(SECRET_ERRORS[r]);
        if (client.trim() && !isJsonObject(client)) e.client = t(SECRET_ERRORS.not_json);
        setErrors(e);
        if (Object.keys(e).length) return false;
        await save(key.trim(), client.trim() || undefined);
        return true;
      }}
    >
      <PasteOrUpload
        label={t(PC.serviceAccount)}
        accept=".json,application/json"
        value={key}
        rows={8}
        placeholder='{ "type": "service_account", … }' // i18n-ignore: the start of a key file
        error={errors.key}
        onChange={(v) => {
          setKey(v);
          setErrors((e) => ({ ...e, key: undefined }));
        }}
      />
      {read && !isSecretError(read) ? (
        <p className="text-sm" role="status">
          {t(PC.serviceAccountRead, { project: read.projectId, email: read.clientEmail })}
        </p>
      ) : null}
      <PasteOrUpload
        label={t(PC.googleServices)}
        help={t(PC.googleServicesHelp)}
        accept=".json,application/json"
        value={client}
        rows={6}
        placeholder='{ "project_info": { … }, "client": [ … ] }' // i18n-ignore: the start of the file
        error={errors.client}
        onChange={(v) => {
          setClient(v);
          setErrors((e) => ({ ...e, client: undefined }));
        }}
      />
    </CredentialForm>
  );
}

function isJsonObject(text: string): boolean {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v);
  } catch {
    return false;
  }
}

export function ServiceAccountForm({
  name,
  save,
  done,
  label,
  help,
}: {
  name: string;
  save: (text: string) => Promise<unknown>;
  done: () => void;
  label?: string;
  help?: string;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const read = text.trim() ? readServiceAccount(text) : null;
  return (
    <CredentialForm
      name={name}
      onDone={done}
      submit={async () => {
        const r = readServiceAccount(text);
        if (isSecretError(r)) {
          setError(t(SECRET_ERRORS[r]));
          return false;
        }
        await save(text.trim());
        return true;
      }}
    >
      <PasteOrUpload
        label={label ?? t(PC.serviceAccount)}
        help={help}
        accept=".json,application/json"
        value={text}
        rows={8}
        placeholder='{ "type": "service_account", … }' // i18n-ignore: the start of a key file
        error={error}
        onChange={(v) => {
          setText(v);
          setError(undefined);
        }}
      />
      {read && !isSecretError(read) ? (
        <p className="text-sm" role="status">
          {t(PC.serviceAccountRead, { project: read.projectId, email: read.clientEmail })}
        </p>
      ) : null}
    </CredentialForm>
  );
}
