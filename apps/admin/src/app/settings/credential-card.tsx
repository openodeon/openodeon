/**
 * A write-only credential (push credentials, store credentials): a card that says
 * what is configured with its public parts only, replace and remove, and a dialog to enter a new
 * one. Secrets go to the server and are never read back, so the card says so; one sealed under
 * another key of the install (`readable: false`) is explained with what to do.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Textarea,
  cn,
  useFieldControl,
} from "@openodeon/ui";
import { FileUp, KeyRound, Lock } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useWrite } from "../../api/write.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import type { SecretError } from "./secrets.ts";

export const CC = {
  configured: msg("admin.app.credentials.configured", "Ready"),
  notConfigured: msg("admin.app.credentials.not_configured", "Not set up"),
  unreadable: msg("admin.app.credentials.unreadable", "Must be entered again"),
  saved: msg("admin.app.credentials.saved", "Saved {when}"),
  writeOnly: msg(
    "admin.app.credentials.write_only",
    "The secret is stored encrypted and is never shown again, not even here. To change it, enter a new one.",
  ),
  unreadableTitle: msg(
    "admin.app.credentials.unreadable_title",
    "This install can no longer open this credential",
  ),
  unreadableBody: msg(
    "admin.app.credentials.unreadable_body",
    "It was stored under an encryption key the install no longer has: the secrets key changed, and the old one is no longer listed in ODEON_SECRETS_KEY_PREVIOUS. Nothing can use it until it is entered again. Replace it with the same file, or ask the operator to list the old key again.",
  ),
  setUp: msg("admin.app.credentials.set_up", "Set up"),
  replace: msg("admin.app.credentials.replace", "Replace"),
  remove: msg("admin.app.credentials.remove", "Remove"),
  removeTitle: msg("admin.app.credentials.remove_title", "Remove {name}?"),
  cancel: msg("admin.app.credentials.cancel", "Cancel"),
  save: msg("admin.app.credentials.save", "Save"),
  saving: msg("admin.app.credentials.saving", "Saving…"),
  savedToast: msg("admin.app.credentials.saved_toast", "{name} saved."),
  removedToast: msg("admin.app.credentials.removed_toast", "{name} removed."),
  readOnly: msg(
    "admin.app.credentials.read_only",
    "Only the organization's owners and admins can change credentials.",
  ),
  upload: msg("admin.app.credentials.upload", "Upload the file"),
  orPaste: msg("admin.app.credentials.or_paste", "or paste its content"),
  fileRead: msg("admin.app.credentials.file_read", "Read from {file}."),
  required: msg("admin.app.credentials.required", "Required."),
};

/** What each shape check means, said to the person. */
export const SECRET_ERRORS: Record<SecretError, MessageDescriptor> = {
  empty: msg("admin.app.credentials.error.empty", "Paste the file's content or upload the file."),
  not_pem: msg(
    "admin.app.credentials.error.not_pem",
    "This is not a key file: a .p8 file starts with -----BEGIN PRIVATE KEY-----.",
  ),
  not_private_key: msg(
    "admin.app.credentials.error.not_private_key",
    "This file holds a certificate or a public key, not the private key. Use the .p8 file you downloaded.",
  ),
  not_json: msg(
    "admin.app.credentials.error.not_json",
    "This is not a JSON file. Use the key file Google gave you, which ends in .json.",
  ),
  not_service_account: msg(
    "admin.app.credentials.error.not_service_account",
    "This JSON is not a service account key (its type is not service_account). A google-services.json file is not one.",
  ),
  service_account_fields: msg(
    "admin.app.credentials.error.service_account_fields",
    "This service account key misses its project, its email address or its private key. Download a new key.",
  ),
  not_keystore: msg(
    "admin.app.credentials.error.not_keystore",
    "This file is not a keystore (.jks, .keystore or .p12).",
  ),
};

export interface PublicPart {
  label: string;
  value: string;
}

export interface CredentialState {
  parts: PublicPart[];
  updatedAt: string;
  readable: boolean;
}

/**
 * A credential nobody has to enter, because something makes it when it is missing: what the card
 * says while there is none, and what its button offers.
 */
export interface OptionalCredential {
  /** The badge while there is none ("Made by the first build"). */
  badge: string;
  /** The button that enters one by hand ("Use my own"). */
  setUp: string;
}

/** The badge of a credential's state. */
export function CredentialBadge({
  state,
  optional,
}: {
  state: CredentialState | null;
  optional?: OptionalCredential;
}) {
  const t = useT();
  if (!state) return <Badge tone="neutral">{optional?.badge ?? t(CC.notConfigured)}</Badge>;
  if (!state.readable) return <Badge tone="warning">{t(CC.unreadable)}</Badge>;
  return <Badge tone="success">{t(CC.configured)}</Badge>;
}

export function CredentialCard({
  name,
  icon,
  description,
  state,
  canManage,
  optional,
  renderForm,
  onRemove,
  testId,
}: {
  /** What the credential is, in a few words ("Apple Push Notification key"). */
  name: string;
  icon?: ReactNode;
  description: ReactNode;
  state: CredentialState | null;
  canManage: boolean;
  /** Set for a credential that is made when missing: the card then asks for nothing. */
  optional?: OptionalCredential;
  /** The form of a new value; `done` closes the dialog after a save. */
  renderForm: (done: () => void) => ReactNode;
  onRemove: () => Promise<unknown>;
  testId?: string;
}) {
  const t = useT();
  const f = useFormat();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const remove = useWrite({ run: onRemove, done: t(CC.removedToast, { name }) });
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="flex flex-col gap-3 rounded-lg border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 text-muted-foreground [&_svg]:size-5" aria-hidden="true">
            {icon ?? <KeyRound />}
          </span>
          <div className="min-w-0">
            <h3 id={headingId} className="text-base leading-tight font-semibold">
              {name}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        <CredentialBadge state={state} optional={optional} />
      </div>
      {state ? (
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          {state.parts.map((p) => (
            <div key={p.label} className="contents">
              <dt className="text-muted-foreground">{p.label}</dt>
              <dd className="font-mono text-xs leading-5 break-all">{p.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {state && !state.readable ? (
        <Alert tone="warning" title={t(CC.unreadableTitle)}>
          {t(CC.unreadableBody)}
        </Alert>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {state ? `${t(CC.saved, { when: f.dateTime(state.updatedAt) })}. ` : null}
            {t(CC.writeOnly)}
          </span>
        </p>
        {canManage ? (
          <div className="flex gap-2">
            {state ? (
              <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
                {t(CC.remove)}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={(state ? state.readable : optional) ? "outline" : "primary"}
              onClick={() => setEditing(true)}
            >
              {state ? t(CC.replace) : (optional?.setUp ?? t(CC.setUp))}
            </Button>
          </div>
        ) : null}
      </div>
      <Dialog open={editing} onOpenChange={setEditing} title={name} size="lg">
        {editing ? renderForm(() => setEditing(false)) : null}
      </Dialog>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t(CC.removeTitle, { name })}
        confirmLabel={t(CC.remove)}
        cancelLabel={t(CC.cancel)}
        destructive
        onConfirm={() => remove.attempt()}
      />
    </section>
  );
}

/**
 * The frame of a credential's form in its dialog: the fields, the server's error, and Save and
 * Cancel. `submit` throws to keep the dialog open.
 */
export function CredentialForm({
  name,
  children,
  submit,
  onDone,
}: {
  name: string;
  children: ReactNode;
  /** Checks and sends; answers false when a field is not valid. */
  submit: () => Promise<boolean>;
  onDone: () => void;
}) {
  const t = useT();
  const save = useWrite({
    run: submit,
    done: (sent) => (sent ? t(CC.savedToast, { name }) : null),
    after: (sent) => sent && onDone(),
    failure: "inline",
  });
  const busy = save.isPending;
  const error = save.error;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {children}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        {t(CC.writeOnly)}
      </p>
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          {t(CC.cancel)}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? t(CC.saving) : t(CC.save)}
        </Button>
      </div>
    </form>
  );
}

/**
 * A secret file's content, pasted or read from the file: a text area in monospace with an upload
 * button in its label row. `onFile` gets the file's name too (a `.p8` names its key id).
 */
export function PasteOrUpload({
  label,
  help,
  value,
  onChange,
  accept,
  error,
  rows = 6,
  placeholder,
}: {
  label: string;
  help?: ReactNode;
  value: string;
  onChange: (text: string, fileName?: string) => void;
  accept: string;
  error?: string | undefined;
  rows?: number;
  placeholder?: string;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  return (
    <Field
      label={label}
      help={help}
      error={error}
      aside={
        <span className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()}>
            <FileUp aria-hidden="true" />
            {t(CC.upload)}
          </Button>
          <input
            ref={input}
            type="file"
            accept={accept}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={async (e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (!picked) return;
              setFile(picked.name);
              onChange(await picked.text(), picked.name);
            }}
          />
        </span>
      }
    >
      <SecretTextarea
        value={value}
        rows={rows}
        placeholder={placeholder ?? t(CC.orPaste)}
        onChange={(v) => {
          setFile(null);
          onChange(v);
        }}
      />
      {file ? (
        <p className="text-xs text-muted-foreground" role="status">
          {t(CC.fileRead, { file })}
        </p>
      ) : null}
    </Field>
  );
}

function SecretTextarea({
  value,
  rows,
  placeholder,
  onChange,
}: {
  value: string;
  rows: number;
  placeholder: string;
  onChange: (v: string) => void;
}) {
  const control = useFieldControl();
  return (
    <Textarea
      {...control}
      value={value}
      rows={rows}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      placeholder={placeholder}
      className={cn("font-mono text-xs")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
