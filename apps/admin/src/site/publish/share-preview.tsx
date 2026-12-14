/**
 * Share preview: a link to the draft website for someone
 * without an account, with an expiry and a moment. The link shows the draft layout over published
 * data, and cannot be revoked before it expires.
 */
import { msg } from "@openodeon/i18n";
import type { SitePreviewLink } from "@openodeon/sdk";
import { Alert, Button, Dialog, Field, Input, Select } from "@openodeon/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api, errorCode } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { useOrg } from "../../auth/session.tsx";
import { isVenue, useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDraftActions } from "../draft/context.tsx";
import { siteKeys } from "../queries.ts";
import { PD } from "./publish-dialog.tsx";

export const SP = {
  title: msg("admin.site.publish.share.title", "Share a preview"),
  description: msg(
    "admin.site.publish.share.description",
    "A link to the website as it is in the editor now, for someone without an account: a partner, a sponsor, a colleague on their phone.",
  ),
  what: msg(
    "admin.site.publish.share.what",
    "It shows the draft layout (pages, menu, theme) over the published program and content: items that are not published do not show.",
  ),
  expiry: msg("admin.site.publish.share.expiry", "Works for"),
  hour: msg("admin.site.publish.share.expiry.hour", "1 hour"),
  day: msg("admin.site.publish.share.expiry.day", "1 day"),
  days3: msg("admin.site.publish.share.expiry.days3", "3 days"),
  week: msg("admin.site.publish.share.expiry.week", "7 days"),
  moment: msg("admin.site.publish.share.moment", "Show the site as"),
  momentAuto: msg("admin.site.publish.share.moment.auto", "At the time it is opened"),
  before: msg("admin.site.publish.share.moment.before", "Before the edition"),
  during: msg("admin.site.publish.share.moment.during", "During the edition"),
  after: msg("admin.site.publish.share.moment.after", "After the edition"),
  create: msg("admin.site.publish.share.create", "Create the link"),
  creating: msg("admin.site.publish.share.creating", "Creating…"),
  link: msg("admin.site.publish.share.link", "Preview link"),
  copy: msg("admin.site.publish.share.copy", "Copy"),
  copied: msg("admin.site.publish.share.copied", "Copied"),
  open: msg("admin.site.publish.share.open", "Open"),
  expires: msg("admin.site.publish.share.expires", "Works until {when}."),
  noRevoke: msg(
    "admin.site.publish.share.no_revoke",
    "A link cannot be taken back: anyone who has it sees the draft until it expires. Choose the shortest time that works.",
  ),
  another: msg("admin.site.publish.share.another", "Create another link"),
  urlMissing: msg(
    "admin.site.publish.share.url_missing",
    "This install does not know the website's address yet, so it cannot make a link. An administrator can give the event a domain under Event settings › Domains, or set the site's address in the server's configuration (ODEON_SITE_URL).",
  ),
};

/** The lifetimes, shortest first (a link cannot be taken back, so short ones come first). */
const EXPIRIES = [
  { seconds: 3_600, label: SP.hour },
  { seconds: 86_400, label: SP.day },
  { seconds: 259_200, label: SP.days3 },
  { seconds: 604_800, label: SP.week },
] as const;

/** How long a new link works, in seconds. */
export function ExpiryField({
  value,
  onChange,
}: {
  value: number;
  onChange: (seconds: number) => void;
}) {
  const t = useT();
  return (
    <Field label={t(SP.expiry)}>
      <Select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-auto min-w-32"
      >
        {EXPIRIES.map((x) => (
          <option key={x.seconds} value={x.seconds}>
            {t(x.label)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/**
 * A link to copy: its address, selected on focus, and Copy, which says it copied for two seconds.
 * `children` go beside Copy.
 */
export function CopyLink({
  label,
  url,
  testId,
  children,
}: {
  label: string;
  url: string;
  testId?: string;
  children?: ReactNode;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The field is selectable: the person copies it themselves.
    }
  };
  return (
    <>
      <Field label={label}>
        <Input
          readOnly
          value={url}
          className="font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
          data-testid={testId}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void copy()}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? t(SP.copied) : t(SP.copy)}
        </Button>
        {children}
        <span role="status" className="sr-only">
          {copied ? t(SP.copied) : ""}
        </span>
      </div>
    </>
  );
}

const MOMENTS = ["", "before", "during", "after"] as const;
type MomentChoice = (typeof MOMENTS)[number];

/** Where the website answers, once a preview link named it: for "View site". */

/** The link with the chosen moment: the site keeps `?as=` on every internal link. */
export function withMoment(url: string, moment: MomentChoice): string {
  if (!moment) return url;
  const u = new URL(url);
  u.searchParams.set("as", moment);
  return u.toString();
}

export function SharePreviewDialog({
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
      title={t(SP.title)}
      description={t(SP.description)}
    >
      {open ? <ShareForm close={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function ShareForm({ close }: { close: () => void }) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const { flush } = useDraftActions();
  const [expiresIn, setExpiresIn] = useState<number>(86_400);
  const [moment, setMoment] = useState<MomentChoice>("");
  const [link, setLink] = useState<SitePreviewLink | null>(null);

  const creating = useWrite({
    run: async () => {
      // The link reads the draft from the server: send what waits first.
      await flush();
      const l = await api.site.createPreviewLink({ expiresIn }, { event: ctx.event.id });
      setLink(l);
      qc.setQueryData(siteKeys.origin(org.id, ctx.event.id), new URL(l.url).origin);
    },
    failure: "inline",
  });
  const busy = creating.isPending;
  const error = creating.error;
  const create = () => creating.mutate();
  const url = link ? withMoment(link.url, moment) : "";

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t(SP.what)}</p>
      {link ? (
        <>
          <CopyLink label={t(SP.link)} url={url} testId="preview-link">
            <Button size="sm" variant="outline" asChild>
              <a href={url} target="_blank" rel="noreferrer noopener">
                <ExternalLink aria-hidden="true" />
                {t(SP.open)}
              </a>
            </Button>
          </CopyLink>
          <p className="text-sm">{t(SP.expires, { when: f.dateTime(link.expiresAt) })}</p>
          <Alert tone="warning">{t(SP.noRevoke)}</Alert>
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => setLink(null)}>
              {t(SP.another)}
            </Button>
          </div>
        </>
      ) : (
        <>
          {/* Each select is as wide as its choices; they share a row when both fit, else stack. */}
          <div className="flex flex-wrap gap-4">
            <ExpiryField value={expiresIn} onChange={setExpiresIn} />
            {/* A venue is always open: its link has no moment to choose. */}
            {isVenue(ctx.event) ? null : (
              <Field label={t(SP.moment)} className="min-w-56 flex-1">
                <Select value={moment} onChange={(e) => setMoment(e.target.value as MomentChoice)}>
                  {MOMENTS.map((m) => (
                    <option key={m} value={m}>
                      {t(m ? SP[m] : SP.momentAuto)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t(SP.noRevoke)}</p>
          {error ? (
            <Alert tone={errorCode(error) === "site_url_missing" ? "info" : "danger"}>
              {errorCode(error) === "site_url_missing" ? t(SP.urlMissing) : errorMessage(t, error)}
            </Alert>
          ) : null}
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
