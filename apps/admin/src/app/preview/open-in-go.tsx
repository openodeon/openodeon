/**
 * Open in openodeon Go: beside the phone frame, a link to the app's draft
 * for the preview app on a real phone, as a QR code to scan from the screen and as text to copy.
 * Like the site's share preview, the link shows the draft layout over
 * published content, has a lifetime, and cannot be revoked before it expires. Only `app:write`
 * makes one (the operation's permission); other roles do not see the action.
 */
import { msg } from "@openodeon/i18n";
import type { AppPreviewLink } from "@openodeon/sdk";
import { Alert, Button, Dialog, Field, Input, Select, Spinner, Tooltip } from "@openodeon/ui";
import { Check, Copy, QrCode as QrIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { PD } from "../../site/publish/publish-dialog.tsx";
import { SP } from "../../site/publish/share-preview.tsx";
import { useAppStore } from "../draft/context.tsx";

export const GO = {
  action: msg("admin.app.go.action", "openodeon Go"),
  title: msg("admin.app.go.title", "Open in openodeon Go"),
  description: msg(
    "admin.app.go.description",
    "See the draft of the app on a phone, drawn by iOS or Android as the real app is: scan the code with the phone's camera, or send the link to the phone.",
  ),
  what: msg(
    "admin.app.go.what",
    "It shows the draft layout (screens, tabs, theme) over the published program and content: items that are not published do not show.",
  ),
  live: msg(
    "admin.app.go.live",
    "The phone follows the draft: your edits show there a moment after they are saved.",
  ),
  install: msg("admin.app.go.install", "The phone needs the openodeon Go app installed."),
  qr: msg("admin.app.go.qr", "QR code of the link for openodeon Go"),
  scan: msg(
    "admin.app.go.scan",
    "Scan it with the phone's camera, or with the scanner in openodeon Go.",
  ),
  link: msg("admin.app.go.link", "Link"),
  unsaved: msg(
    "admin.app.go.unsaved",
    "Some edits are not saved yet, so the phone does not show them. They show once they are saved.",
  ),
};

/**
 * The lifetimes, shortest first (a link cannot be taken back, so short ones come first).
 * The default is a day, the server's own: the person's own phone beside the laptop for a day of
 * editing, without Go saying "expired" in the middle of it. A link for someone else can be shorter.
 */
const EXPIRIES = [
  { seconds: 3_600, label: SP.hour },
  { seconds: 86_400, label: SP.day },
  { seconds: 259_200, label: SP.days3 },
  { seconds: 604_800, label: SP.week },
] as const;
const DEFAULT_EXPIRY = 86_400;

/** The encoder comes with the dialog, not with the phone: started when the dialog opens. */
const loadQr = () => import("./qr-code.tsx");
const QrCode = lazy(loadQr);

/** The action in the phone's toolbar, with its dialog; nothing for a role without `app:write`. */
export function OpenInGo() {
  const t = useT();
  const { can } = useOrg();
  const [open, setOpen] = useState(false);
  if (!can("app:write")) return null;
  return (
    <>
      <Tooltip content={t(GO.title)}>
        <Button
          size="sm"
          variant="outline"
          className="ms-auto"
          aria-label={t(GO.title)}
          onClick={() => setOpen(true)}
          data-testid="app-open-in-go"
        >
          <QrIcon aria-hidden="true" />
          <span>{t(GO.action)}</span>
        </Button>
      </Tooltip>
      <OpenInGoDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function OpenInGoDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(GO.title)}
      description={t(GO.description)}
    >
      {open ? <GoForm close={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function GoForm({ close }: { close: () => void }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const store = useAppStore();
  const [expiresIn, setExpiresIn] = useState<number>(DEFAULT_EXPIRY);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<AppPreviewLink | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // Ready by the time the link is: the code shows with it, without a second wait.
    void loadQr().catch(() => {});
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      // The phone reads the draft from the server: send what waits first. A save that stops (a
      // conflict, a refusal) still lets the link be made, and the dialog says the phone lacks it.
      await store.flush();
      const l = await api.app.createPreviewLink({ expiresIn }, { event: ctx.event.id });
      setUnsaved(store.hasUnsaved());
      setLink(l);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The field is selectable: the person copies it themselves.
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {link ? (
        <>
          {/* Large enough to scan from a phone held at arm's length; narrower dialogs shrink it. */}
          <figure className="mx-auto flex w-full max-w-64 flex-col items-center gap-2">
            <div className="w-full overflow-hidden rounded-xl bg-white ring-1 ring-border">
              <Suspense
                fallback={
                  <div className="flex aspect-square w-full items-center justify-center">
                    <Spinner />
                  </div>
                }
              >
                <QrCode value={link.url} label={t(GO.qr)} />
              </Suspense>
            </div>
            <figcaption className="text-center text-xs text-muted-foreground">
              {t(GO.scan)}
            </figcaption>
          </figure>
          <Field label={t(GO.link)}>
            <Input
              readOnly
              value={link.url}
              className="font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
              data-testid="go-link"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void copy()}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? t(SP.copied) : t(SP.copy)}
            </Button>
            <span role="status" className="sr-only">
              {copied ? t(SP.copied) : ""}
            </span>
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <p>{t(SP.expires, { when: f.dateTime(link.expiresAt) })}</p>
            <p className="text-muted-foreground">
              {t(GO.live)} {t(GO.install)}
            </p>
          </div>
          {unsaved ? <Alert tone="warning">{t(GO.unsaved)}</Alert> : null}
          <Alert tone="warning">{t(SP.noRevoke)}</Alert>
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => setLink(null)}>
              {t(SP.another)}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            <p>{t(GO.what)}</p>
            <p>{t(GO.live)}</p>
            <p>{t(GO.install)}</p>
          </div>
          <Field label={t(SP.expiry)}>
            <Select
              value={expiresIn}
              onChange={(e) => setExpiresIn(Number(e.target.value))}
              className="w-auto min-w-32"
            >
              {EXPIRIES.map((x) => (
                <option key={x.seconds} value={x.seconds}>
                  {t(x.label)}
                </option>
              ))}
            </Select>
          </Field>
          <p className="text-xs text-muted-foreground">{t(SP.noRevoke)}</p>
          {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={busy}>
              {t(PD.cancel)}
            </Button>
            <Button onClick={() => void create()} disabled={busy}>
              {busy ? t(SP.creating) : t(SP.create)}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
