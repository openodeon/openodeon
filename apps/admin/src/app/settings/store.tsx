/**
 * Store accounts, a tab of the app's settings for `credentials:manage`: the App Store
 * Connect API key, the Apple distribution certificate, the Android upload keystore with its
 * passwords, and the Play service account, each a write-only card like the push credentials. Only
 * a real build's agent ever receives them. They are grouped by platform; the builds screen shows
 * the same cards inside each platform's steps.
 *
 * The distribution certificate and the Android upload keystore are the ones nobody has to enter:
 * the first real build of the platform makes it and stores it, and its card then shows which one
 * the builds sign with. A person may store their own instead.
 */
import { msg } from "@openodeon/i18n";
import type { StoreCredentials } from "@openodeon/sdk";
import { Button, Field, Input } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { F } from "../../forms/schema-form.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import {
  CC,
  CredentialCard,
  CredentialForm,
  PasteOrUpload,
  SECRET_ERRORS,
} from "./credential-card.tsx";
import { appKeys, storeCredentialsQuery } from "../queries.ts";
import { identityApi, type StoreCredentialKind } from "./identity-api.ts";
import { PlatformMark } from "./platform-icons.tsx";
import { PC, ServiceAccountForm } from "./push.tsx";
import {
  APPLE_ID,
  checkKeystore,
  checkP8,
  isUuid,
  keyIdFromFileName,
  sha256Hex,
  toBase64,
} from "./secrets.ts";
import { ShareApp } from "./share-app.tsx";
import { AppSettingsTabs, AS, CredentialsForbidden } from "./shared.tsx";

export const SC = {
  ascName: msg("admin.app.store_credentials.asc", "App Store Connect API key"),
  ascHelp: msg(
    "admin.app.store_credentials.asc_help",
    "A team key with the App Manager role, from App Store Connect > Users and Access > Integrations. It signs the app and uploads it to TestFlight or for review.",
  ),
  issuerId: msg("admin.app.store_credentials.issuer_id", "Issuer id"),
  issuerHelp: msg(
    "admin.app.store_credentials.issuer_help",
    "Shown above the list of keys in App Store Connect.",
  ),
  issuerInvalid: msg(
    "admin.app.store_credentials.issuer_invalid",
    "An issuer id looks like 57246542-96fe-1a63-e053-0824d011072a.",
  ),
  certName: msg("admin.app.store_credentials.cert", "Apple distribution certificate"),
  certHelp: msg(
    "admin.app.store_credentials.cert_help",
    "Signs the iOS app. The first build makes one with the App Store Connect API key and keeps it here for the builds that follow. Apple allows a team only a few: if yours already has them all, store one of your own. Removing it here does not revoke it at Apple.",
  ),
  certAuto: msg("admin.app.store_credentials.cert_auto", "Made by the first build"),
  certOwn: msg("admin.app.store_credentials.cert_own", "Use my own"),
  certLabel: msg("admin.app.store_credentials.cert_name", "Certificate"),
  certSerial: msg("admin.app.store_credentials.cert_serial", "Serial number"),
  certExpires: msg("admin.app.store_credentials.cert_expires", "Expires"),
  certExpired: msg(
    "admin.app.store_credentials.cert_expired",
    "{when}, expired: the next build makes a new one",
  ),
  certSource: msg("admin.app.store_credentials.cert_source", "Origin"),
  certFromBuild: msg("admin.app.store_credentials.cert_from_build", "Made by a build"),
  certFromUpload: msg("admin.app.store_credentials.cert_from_upload", "Stored by hand"),
  certFileSha: msg("admin.app.store_credentials.cert_file_sha", "File SHA-256"),
  p12: msg("admin.app.store_credentials.p12", "Certificate file (.p12)"),
  p12Help: msg(
    "admin.app.store_credentials.p12_help",
    "An Apple Distribution certificate exported with its private key from Keychain Access.",
  ),
  p12Pick: msg("admin.app.store_credentials.p12_pick", "Choose the .p12 file"),
  p12Invalid: msg(
    "admin.app.store_credentials.p12_invalid",
    "This file is not a .p12 certificate export.",
  ),
  p12Password: msg("admin.app.store_credentials.p12_password", "Export password"),
  p12PasswordHelp: msg(
    "admin.app.store_credentials.p12_password_help",
    "The password you chose when you exported it. Leave empty if you set none.",
  ),
  uploadName: msg("admin.app.store_credentials.upload_key", "Android upload key"),
  uploadHelp: msg(
    "admin.app.store_credentials.upload_key_help",
    "Signs what is uploaded to Google Play. The first build makes one and keeps it here for the builds that follow. If the app is already on Google Play, store the upload keystore it was set up with instead.",
  ),
  keystore: msg("admin.app.store_credentials.keystore", "Keystore file"),
  keystorePick: msg("admin.app.store_credentials.keystore_pick", "Choose the keystore"),
  keystoreRead: msg("admin.app.store_credentials.keystore_read", "{file}, {size}. SHA-256 {sha}…"),
  keystoreNone: msg("admin.app.store_credentials.keystore_none", "No file chosen."),
  storePassword: msg("admin.app.store_credentials.store_password", "Keystore password"),
  keyAlias: msg("admin.app.store_credentials.key_alias", "Key alias"),
  keyPassword: msg("admin.app.store_credentials.key_password", "Key password"),
  keyPasswordHelp: msg(
    "admin.app.store_credentials.key_password_help",
    "Often the same as the keystore's.",
  ),
  keystoreSha: msg("admin.app.store_credentials.keystore_sha", "Keystore SHA-256"),
  playName: msg("admin.app.store_credentials.play", "Play service account"),
  playHelp: msg(
    "admin.app.store_credentials.play_help",
    "A Google Cloud service account invited to the Play Console with release rights. The first upload of a new app is made by hand in the Play Console.",
  ),
};

export function StoreCredentialsScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(AS.tabStore));
  return (
    <>
      <PageHeader title={t(AS.title)} actions={<ShareApp />} />
      <AppSettingsTabs current="store" />
      {can("credentials:manage") ? <StoreCredentialCards /> : <CredentialsForbidden />}
    </>
  );
}

function StoreCredentialCards() {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const t = useT();
  const q = useQuery(storeCredentialsQuery(org.id, event.id));
  if (q.isLoading) return <Loading shape="cards" count={3} />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const c = q.data;
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {(["ios", "android"] as const).map((platform) => (
        <section key={platform} className="flex flex-col gap-3" data-testid={`store-${platform}`}>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            {t(platform === "ios" ? AS.ios : AS.android)}
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {STORE_CARDS[platform].map((kind) => (
              <StoreCredentialCard key={kind} kind={kind} c={c} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The store credentials of each platform, in the order a person sets them. */
const STORE_CARDS: Record<"ios" | "android", StoreCredentialKind[]> = {
  ios: ["asc_api_key", "apple_dist_cert"],
  android: ["android_upload_key", "play_service_account"],
};

/** One store credential"s card: what is stored, and the form that sets or replaces it. */
export function StoreCredentialCard({
  kind,
  c,
}: {
  kind: StoreCredentialKind;
  c: StoreCredentials;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const qc = useQueryClient();
  // When the card opened: what an expiry date is compared with.
  const [now] = useState(() => Date.now());
  const set = (next: StoreCredentials) => {
    qc.setQueryData(appKeys.storeCredentials(org.id, event.id), next);
    // What a build still lacks changed with it.
    void qc.invalidateQueries({ queryKey: appKeys.identity(org.id, event.id) });
  };
  const remove = async (k: StoreCredentialKind) => {
    await identityApi.deleteCredential(event.id, k);
    await qc.invalidateQueries({ queryKey: appKeys.storeCredentials(org.id, event.id) });
    await qc.invalidateQueries({ queryKey: appKeys.identity(org.id, event.id) });
  };
  if (kind === "asc_api_key")
    return (
      <CredentialCard
        testId="store-credential-asc"
        name={t(SC.ascName)}
        icon={<PlatformMark platform="ios" />}
        description={t(SC.ascHelp)}
        canManage
        state={
          c.ascApiKey
            ? {
                updatedAt: c.ascApiKey.updatedAt,
                readable: c.ascApiKey.readable,
                parts: [
                  { label: t(SC.issuerId), value: c.ascApiKey.issuerId },
                  { label: t(PC.keyId), value: c.ascApiKey.keyId },
                ],
              }
            : null
        }
        renderForm={(done) => (
          <AscForm
            initial={{ issuerId: c.ascApiKey?.issuerId ?? "", keyId: c.ascApiKey?.keyId ?? "" }}
            onSaved={set}
            done={done}
          />
        )}
        onRemove={() => remove("asc_api_key")}
      />
    );
  if (kind === "apple_dist_cert")
    return (
      <CredentialCard
        testId="store-credential-dist-cert"
        name={t(SC.certName)}
        icon={<PlatformMark platform="ios" />}
        description={t(SC.certHelp)}
        canManage
        optional={{ badge: t(SC.certAuto), setUp: t(SC.certOwn) }}
        state={
          c.appleDistCert
            ? {
                updatedAt: c.appleDistCert.updatedAt,
                readable: c.appleDistCert.readable,
                parts: [
                  {
                    label: t(SC.certSource),
                    value: t(
                      c.appleDistCert.source === "agent" ? SC.certFromBuild : SC.certFromUpload,
                    ),
                  },
                  ...(c.appleDistCert.name
                    ? [{ label: t(SC.certLabel), value: c.appleDistCert.name }]
                    : []),
                  ...(c.appleDistCert.serial
                    ? [{ label: t(SC.certSerial), value: c.appleDistCert.serial }]
                    : []),
                  ...(c.appleDistCert.expiresAt
                    ? [
                        {
                          label: t(SC.certExpires),
                          value:
                            Date.parse(c.appleDistCert.expiresAt) < now
                              ? t(SC.certExpired, { when: f.date(c.appleDistCert.expiresAt) })
                              : f.date(c.appleDistCert.expiresAt),
                        },
                      ]
                    : []),
                  ...(c.appleDistCert.fileSha256
                    ? [{ label: t(SC.certFileSha), value: c.appleDistCert.fileSha256 }]
                    : []),
                ],
              }
            : null
        }
        renderForm={(done) => <DistCertForm onSaved={set} done={done} />}
        onRemove={() => remove("apple_dist_cert")}
      />
    );
  if (kind === "android_upload_key")
    return (
      <CredentialCard
        testId="store-credential-upload-key"
        name={t(SC.uploadName)}
        icon={<PlatformMark platform="android" />}
        description={t(SC.uploadHelp)}
        canManage
        optional={{ badge: t(SC.certAuto), setUp: t(SC.certOwn) }}
        state={
          c.androidUploadKey
            ? {
                updatedAt: c.androidUploadKey.updatedAt,
                readable: c.androidUploadKey.readable,
                parts: [
                  {
                    label: t(SC.certSource),
                    value: t(
                      c.androidUploadKey.source === "agent" ? SC.certFromBuild : SC.certFromUpload,
                    ),
                  },
                  { label: t(SC.keyAlias), value: c.androidUploadKey.keyAlias },
                  { label: t(SC.keystoreSha), value: c.androidUploadKey.keystoreSha256 },
                ],
              }
            : null
        }
        renderForm={(done) => (
          <UploadKeyForm alias={c.androidUploadKey?.keyAlias ?? ""} onSaved={set} done={done} />
        )}
        onRemove={() => remove("android_upload_key")}
      />
    );
  return (
    <CredentialCard
      testId="store-credential-play"
      name={t(SC.playName)}
      icon={<PlatformMark platform="android" />}
      description={t(SC.playHelp)}
      canManage
      state={
        c.playServiceAccount
          ? {
              updatedAt: c.playServiceAccount.updatedAt,
              readable: c.playServiceAccount.readable,
              parts: [
                { label: t(PC.project), value: c.playServiceAccount.projectId },
                { label: t(PC.account), value: c.playServiceAccount.clientEmail },
              ],
            }
          : null
      }
      renderForm={(done) => (
        <ServiceAccountForm
          name={t(SC.playName)}
          save={async (text) =>
            set(
              await identityApi.putCredential(event.id, "play_service_account", {
                serviceAccount: text,
              }),
            )
          }
          done={done}
        />
      )}
      onRemove={() => remove("play_service_account")}
    />
  );
}

function AscForm({
  initial,
  onSaved,
  done,
}: {
  initial: { issuerId: string; keyId: string };
  onSaved: (c: StoreCredentials) => void;
  done: () => void;
}) {
  const t = useT();
  const { event } = useEventCtx();
  const [v, setV] = useState({ ...initial, p8: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <CredentialForm
      name={t(SC.ascName)}
      onDone={done}
      submit={async () => {
        const e: Record<string, string> = {};
        const issuerId = v.issuerId.trim().toLowerCase();
        const keyId = v.keyId.trim().toUpperCase();
        if (!isUuid(issuerId)) e.issuerId = t(SC.issuerInvalid);
        if (!APPLE_ID.test(keyId)) e.keyId = t(PC.appleId);
        const p8 = checkP8(v.p8);
        if (p8) e.p8 = t(SECRET_ERRORS[p8]);
        setErrors(e);
        if (Object.keys(e).length) return false;
        onSaved(
          await identityApi.putCredential(event.id, "asc_api_key", {
            issuerId,
            keyId,
            p8: v.p8.trim(),
          }),
        );
        return true;
      }}
    >
      <div className="flex flex-wrap gap-4">
        <Field
          label={t(SC.issuerId)}
          help={t(SC.issuerHelp)}
          error={errors.issuerId}
          requiredLabel={t(F.required)}
          className="min-w-72 flex-[2_1_20rem]"
        >
          <Input
            value={v.issuerId}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(e) => setV({ ...v, issuerId: e.target.value })}
          />
        </Field>
        <Field
          label={t(PC.keyId)}
          error={errors.keyId}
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
      </div>
      <PasteOrUpload
        label={t(PC.p8)}
        accept=".p8,text/plain"
        value={v.p8}
        error={errors.p8}
        placeholder="-----BEGIN PRIVATE KEY-----" // i18n-ignore: the first line of a key file
        onChange={(p8, file) => {
          const id = file ? keyIdFromFileName(file) : null;
          setV((x) => ({ ...x, p8, ...(id && !x.keyId ? { keyId: id } : {}) }));
        }}
      />
    </CredentialForm>
  );
}

function DistCertForm({
  onSaved,
  done,
}: {
  onSaved: (c: StoreCredentials) => void;
  done: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { event } = useEventCtx();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array; sha: string } | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>();
  return (
    <CredentialForm
      name={t(SC.certName)}
      onDone={done}
      submit={async () => {
        // A .p12 is a DER sequence; what it holds is checked by the build that imports it.
        const bad = !file
          ? t(SECRET_ERRORS.empty)
          : file.bytes.length < 32 || file.bytes[0] !== 0x30
            ? t(SC.p12Invalid)
            : undefined;
        setError(bad);
        if (bad || !file) return false;
        onSaved(
          await identityApi.putCredential(event.id, "apple_dist_cert", {
            p12: toBase64(file.bytes),
            password,
          }),
        );
        return true;
      }}
    >
      <Field
        label={t(SC.p12)}
        help={t(SC.p12Help)}
        error={error}
        requiredLabel={t(F.required)}
        group
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => input.current?.click()}>
            <FileUp aria-hidden="true" />
            {t(SC.p12Pick)}
          </Button>
          <span className="min-w-0 text-sm text-muted-foreground break-all" role="status">
            {file
              ? t(SC.keystoreRead, {
                  file: file.name,
                  size: f.bytes(file.bytes.length),
                  sha: file.sha.slice(0, 12),
                })
              : t(SC.keystoreNone)}
          </span>
          <input
            ref={input}
            type="file"
            accept=".p12,.pfx,application/x-pkcs12"
            className="sr-only"
            tabIndex={-1}
            aria-label={t(SC.p12)}
            onChange={async (e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (!picked) return;
              const bytes = new Uint8Array(await picked.arrayBuffer());
              setFile({ name: picked.name, bytes, sha: await sha256Hex(bytes) });
              setError(undefined);
            }}
          />
        </div>
      </Field>
      <Field label={t(SC.p12Password)} help={t(SC.p12PasswordHelp)} className="max-w-sm">
        <Input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
    </CredentialForm>
  );
}

function UploadKeyForm({
  alias,
  onSaved,
  done,
}: {
  alias: string;
  onSaved: (c: StoreCredentials) => void;
  done: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { event } = useEventCtx();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array; sha: string } | null>(null);
  const [v, setV] = useState({ storePassword: "", keyAlias: alias, keyPassword: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const required = t(CC.required);
  return (
    <CredentialForm
      name={t(SC.uploadName)}
      onDone={done}
      submit={async () => {
        const e: Record<string, string> = {};
        if (!file) e.keystore = t(SECRET_ERRORS.empty);
        else {
          const bad = checkKeystore(file.bytes);
          if (bad) e.keystore = t(SECRET_ERRORS[bad]);
        }
        if (!v.storePassword) e.storePassword = required;
        if (!v.keyAlias.trim()) e.keyAlias = required;
        if (!v.keyPassword) e.keyPassword = required;
        setErrors(e);
        if (Object.keys(e).length || !file) return false;
        onSaved(
          await identityApi.putCredential(event.id, "android_upload_key", {
            keystore: toBase64(file.bytes),
            storePassword: v.storePassword,
            keyAlias: v.keyAlias.trim(),
            keyPassword: v.keyPassword,
          }),
        );
        return true;
      }}
    >
      <Field label={t(SC.keystore)} error={errors.keystore} requiredLabel={t(F.required)} group>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => input.current?.click()}>
            <FileUp aria-hidden="true" />
            {t(SC.keystorePick)}
          </Button>
          <span className="min-w-0 text-sm text-muted-foreground break-all" role="status">
            {file
              ? t(SC.keystoreRead, {
                  file: file.name,
                  size: f.bytes(file.bytes.length),
                  sha: file.sha.slice(0, 12),
                })
              : t(SC.keystoreNone)}
          </span>
          <input
            ref={input}
            type="file"
            accept=".jks,.keystore,.p12,.pfx,application/octet-stream,application/x-pkcs12"
            className="sr-only"
            tabIndex={-1}
            aria-label={t(SC.keystore)}
            onChange={async (e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (!picked) return;
              const bytes = new Uint8Array(await picked.arrayBuffer());
              setFile({ name: picked.name, bytes, sha: await sha256Hex(bytes) });
              setErrors(({ keystore: _gone, ...rest }) => rest);
            }}
          />
        </div>
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field
          label={t(SC.storePassword)}
          error={errors.storePassword}
          requiredLabel={t(F.required)}
          className="min-w-48 flex-1"
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={v.storePassword}
            onChange={(e) => setV({ ...v, storePassword: e.target.value })}
          />
        </Field>
        <Field
          label={t(SC.keyAlias)}
          error={errors.keyAlias}
          requiredLabel={t(F.required)}
          className="min-w-40 flex-1"
        >
          <Input
            value={v.keyAlias}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(e) => setV({ ...v, keyAlias: e.target.value })}
          />
        </Field>
        <Field
          label={t(SC.keyPassword)}
          help={t(SC.keyPasswordHelp)}
          error={errors.keyPassword}
          requiredLabel={t(F.required)}
          className="min-w-48 flex-1"
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={v.keyPassword}
            onChange={(e) => setV({ ...v, keyPassword: e.target.value })}
          />
        </Field>
      </div>
    </CredentialForm>
  );
}
