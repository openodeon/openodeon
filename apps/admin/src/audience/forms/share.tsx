/**
 * Share a form, in a dialog the form's screen opens from its "Share" button: the address of its
 * own page (`GET /v1/forms/{id}/link`) to copy or open, and its QR code to download for a poster.
 * The page shows the form while it is public; for a draft or a scheduled form the dialog says the
 * link does not work yet. An install that knows no address for the website (neither a base domain
 * nor a site URL) gives no link, and the dialog says so.
 */
import { msg } from "@openodeon/i18n";
import { isPublic } from "@openodeon/schema";
import { Alert, Button, Dialog, Field, Input, Spinner } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Download, ExternalLink } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { formLinkQuery } from "./queries.ts";
import { useOrg } from "../../auth/session.tsx";
import type { Resource } from "../../content/resources.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading } from "../../shell/page.tsx";

export const SH = {
  button: msg("admin.forms.share.button", "Share"),
  title: msg("admin.forms.share.title", "Share this form"),
  what: msg(
    "admin.forms.share.what",
    "The link opens the form on a page of its own, with the event's name and logo and nothing else. It works whether or not the event has a website or an app: put it in a mail or a post, or print the QR code on a poster.",
  ),
  link: msg("admin.forms.share.link", "Link"),
  copy: msg("admin.forms.share.copy", "Copy the link"),
  copied: msg("admin.forms.share.copied", "Copied"),
  open: msg("admin.forms.share.open", "Open the page"),
  qr: msg("admin.forms.share.qr", "QR code of the form's link"),
  scan: msg("admin.forms.share.scan", "A phone's camera opens the form from this code."),
  svg: msg("admin.forms.share.svg", "Download SVG"),
  svgHelp: msg("admin.forms.share.svg_help", "For print: it stays sharp at any size."),
  png: msg("admin.forms.share.png", "Download PNG"),
  notPublic: msg(
    "admin.forms.share.not_public",
    "This form is not published yet: the link answers “not found” until you publish it. You can already copy it or print its code.",
  ),
  noLink: msg(
    "admin.forms.share.no_link",
    "This installation has no web address for the event's pages yet, so the form has no link to share. Whoever runs the installation sets one (a base domain for events, or the website's address); the link shows here then.",
  ),
};

/** The encoder comes with the dialog. */
const loadQr = () => import("../../app/preview/qr-code.tsx");
const QrCode = lazy(loadQr);

/** Saves a file under `name`. */
function save(name: string, blob: Blob) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function ShareDialog({
  form,
  open,
  onOpenChange,
}: {
  form: Resource;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const t = useT();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(SH.title)}
      description={t(SH.what)}
      size="lg"
    >
      {open ? <SharePanel form={form} /> : null}
    </Dialog>
  );
}

function SharePanel({ form }: { form: Resource }) {
  const t = useT();
  const { org } = useOrg();
  const q = useQuery(formLinkQuery(org.id, form.id, String(form.key ?? "")));
  useEffect(() => {
    void loadQr().catch(() => {});
  }, []);
  return (
    <div className="flex flex-col gap-4" data-testid="form-share">
      {q.isLoading ? (
        <Loading shape="form" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : q.data?.url ? (
        <>
          {isPublic(form as { status?: string; publishedAt?: string }) ? null : (
            <Alert tone="warning">{t(SH.notPublic)}</Alert>
          )}
          <Shared url={q.data.url} fileName={`form-${String(form.key ?? form.id)}`} />
        </>
      ) : (
        <div data-testid="form-share-no-link">
          <Alert tone="info">{t(SH.noLink)}</Alert>
        </div>
      )}
    </div>
  );
}

function Shared({ url, fileName }: { url: string; fileName: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The field is selectable: the person copies it themselves.
    }
  };
  const download = async (type: "svg" | "png") => {
    setError(null);
    try {
      const { qrFile } = await loadQr();
      save(`${fileName}.${type}`, await qrFile(url, type));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Field label={t(SH.link)}>
          <Input
            readOnly
            value={url}
            className="font-mono text-xs"
            onFocus={(e) => e.currentTarget.select()}
            data-testid="form-share-link"
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" type="button" onClick={() => void copy()}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? t(SH.copied) : t(SH.copy)}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={url} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />
              {t(SH.open)}
            </a>
          </Button>
          <span role="status" className="sr-only">
            {copied ? t(SH.copied) : ""}
          </span>
        </div>
      </div>
      <figure className="flex w-full max-w-48 flex-col items-center gap-2 self-center sm:self-start">
        <div className="w-full overflow-hidden rounded-xl bg-white ring-1 ring-border">
          <Suspense
            fallback={
              <div className="flex aspect-square w-full items-center justify-center">
                <Spinner />
              </div>
            }
          >
            <QrCode value={url} label={t(SH.qr)} testId="form-share-qr" />
          </Suspense>
        </div>
        <figcaption className="text-center text-xs text-muted-foreground">{t(SH.scan)}</figcaption>
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            size="sm"
            variant="outline"
            type="button"
            title={t(SH.svgHelp)}
            onClick={() => void download("svg")}
          >
            <Download aria-hidden="true" />
            {t(SH.svg)}
          </Button>
          <Button size="sm" variant="outline" type="button" onClick={() => void download("png")}>
            <Download aria-hidden="true" />
            {t(SH.png)}
          </Button>
        </div>
        {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      </figure>
    </div>
  );
}
