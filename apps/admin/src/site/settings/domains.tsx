/**
 * Domains, a tab of the website's settings for `settings:manage`: where the event answers, its
 * address on the install, which is made when the event is created and is not changed here, and the website's own
 * names with their status, the DNS records to create, "check again", the primary name and
 * removal. A name of one's own is connected once the website is published. The list is read again
 * every ten seconds while a name waits for DNS. HTTPS is checked by opening the name in a new tab,
 * which also makes the proxy fetch its certificate. The admin cannot check it in the page because
 * it cannot call other hosts.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { SiteDomain } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Copy, ExternalLink, Lock, Plus, RefreshCw, Star, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { api, OdeonApiError } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { appIdentityQuery, appKeys } from "../../app/queries.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT, type T } from "../../i18n/i18n.tsx";
import { LoadError, Loading } from "../../shell/page.tsx";
import { NAV_AREA_META } from "../../shell/nav.ts";
import { hasProduct, sells } from "../../shell/products.tsx";
import { sitePaths } from "../publish/paths.ts";
import { domainKeys, domainsQuery, siteStatusQuery } from "../queries.ts";
import { Panel } from "../../app/settings/shared.tsx";
import { ScreenTitle, SettingsTabs, SS } from "./shared.tsx";

/** How often the list is read again while a name is pending. */
export const POLL_MS = 10_000;

const DM = {
  forbiddenTitle: msg(
    "admin.events.settings.domains.forbidden.title",
    "Domains are managed by the organization's admins",
  ),
  forbidden: msg(
    "admin.events.settings.domains.forbidden",
    "Connecting a domain needs access to its DNS and changes where visitors arrive, so only admins and owners of the organization can see and change it here.",
  ),
  platform: msg("admin.events.settings.domains.platform", "Address on this install"),
  platformHelp: msg(
    "admin.events.settings.domains.platform_help",
    "Every event gets one. It keeps working when you connect your own domain.",
  ),
  noBase: msg(
    "admin.events.settings.domains.no_base_address",
    "This install has no base domain for events, so the event has no address on it. The operator can set one (ODEON_SITE_BASE_DOMAIN); until then, connect your own domain.",
  ),
  open: msg("admin.events.settings.domains.open", "Open {url}"),
  openHelp: msg(
    "admin.events.settings.domains.open_help",
    "Opens the address in a new tab: the page shows whether HTTPS works, and the first visit asks for the certificate.",
  ),
  custom: msg("admin.events.settings.domains.custom", "Your domains"),
  customHelp: msg(
    "admin.events.settings.domains.custom_site",
    "Optional, and can be added at any time. Add your website's address, like www.myfestival.org: adding example.org or www.example.org adds both, and the primary one receives the other's visitors.",
  ),
  customPublish: msg(
    "admin.events.settings.domains.custom_publish",
    "Publish the website first: a domain of your own leads visitors to it.",
  ),
  customPublishOpen: msg("admin.events.settings.domains.custom_publish.open", "Open the website"),
  answers: msg("admin.events.settings.domains.answers", "Where your event answers"),
  answersHelp: msg(
    "admin.events.settings.domains.answers_help",
    "One address serves everything the event has.",
  ),
  hostname: msg("admin.events.settings.domains.hostname", "Domain"),
  add: msg("admin.events.settings.domains.add", "Add the domain"),
  added: msg("admin.events.settings.domains.added", "Added {names}."),
  none: msg("admin.events.settings.domains.none", "No domain connected yet."),
  pending: msg("admin.events.settings.domains.status.pending", "Waiting for DNS"),
  verified: msg("admin.events.settings.domains.status.verified", "Connected"),
  error: msg("admin.events.settings.domains.status.error", "Problem"),
  primary: msg("admin.events.settings.domains.primary", "Primary"),
  checked: msg("admin.events.settings.domains.checked", "Checked {when}."),
  neverChecked: msg("admin.events.settings.domains.never_checked", "Not checked yet."),
  check: msg("admin.events.settings.domains.check", "Check again"),
  checking: msg("admin.events.settings.domains.checking", "Checking…"),
  checkedNow: msg("admin.events.settings.domains.checked_now", "{host}: {status}"),
  makePrimary: msg("admin.events.settings.domains.make_primary", "Make primary"),
  primaryHelp: msg(
    "admin.events.settings.domains.primary_effect",
    "The event's other addresses, this install's included, then send visitors to {host}, and the event's links use it.",
  ),
  primaryDone: msg(
    "admin.events.settings.domains.primary_done",
    "{host} is now the primary address.",
  ),
  primaryWait: msg(
    "admin.events.settings.domains.primary_wait",
    "A name can become primary once it is connected.",
  ),
  remove: msg("admin.events.settings.domains.remove", "Remove {host}"),
  removeTitle: msg("admin.events.settings.domains.remove.title", "Remove {host}?"),
  removeBody: msg(
    "admin.events.settings.domains.remove.effect",
    "The event stops answering at this address at once. You can delete its DNS records afterwards.",
  ),
  removeConfirm: msg("admin.events.settings.domains.remove.confirm", "Remove"),
  cancel: msg("admin.events.settings.domains.cancel", "Cancel"),
  removed: msg("admin.events.settings.domains.removed", "{host} was removed."),
  dns: msg("admin.events.settings.domains.dns", "DNS records to create"),
  dnsShown: msg("admin.events.settings.domains.dns_shown", "DNS records"),
  dnsSubdomain: msg(
    "admin.events.settings.domains.dns.subdomain",
    "Add this at your DNS provider, in the zone of your domain. Changes can take up to an hour to be seen.",
  ),
  dnsApex: msg(
    "admin.events.settings.domains.dns.apex",
    "Point the domain at this install's addresses, and add the TXT record that proves it is yours. A provider with ALIAS or CNAME flattening may point @ at {platform} instead.",
  ),
  dnsNoBase: msg(
    "admin.events.settings.domains.dns.ownership",
    "Add these at your DNS provider. The TXT record proves the domain is yours.",
  ),
  type: msg("admin.events.settings.domains.dns.type", "Type"),
  name: msg("admin.events.settings.domains.dns.name", "Name"),
  value: msg("admin.events.settings.domains.dns.value", "Value"),
  copy: msg("admin.events.settings.domains.copy", "Copy {what}"),
  copied: msg("admin.events.settings.domains.copied", "Copied."),
};

/** `status_detail` in plain words. */
const DETAIL: Record<NonNullable<SiteDomain["statusDetail"]>, MessageDescriptor> = {
  dns_missing: msg(
    "admin.events.settings.domains.detail.dns_missing",
    "No record for this name was found yet. Add the records below; new records can take up to an hour to be seen.",
  ),
  dns_mismatch: msg(
    "admin.events.settings.domains.detail.dns_mismatch",
    "The name points somewhere else: its records do not lead to this install. Compare them with the values below.",
  ),
  txt_missing: msg(
    "admin.events.settings.domains.detail.txt_missing",
    "The name reaches this install, but the TXT record that proves it is yours was not found.",
  ),
  taken: msg(
    "admin.events.settings.domains.detail.taken",
    "Another event verified this name first. Remove it there, then check again here.",
  ),
  dns_timeout: msg(
    "admin.events.settings.domains.detail.dns_timeout",
    "Automatic checks stopped after three days without success. Fix the records, then check again.",
  ),
};

const STATUS_TEXT: Record<SiteDomain["status"], MessageDescriptor> = {
  pending: msg(
    "admin.events.settings.domains.status_text.pending",
    "Checked every minute for ten minutes, then every ten minutes for three days.",
  ),
  verified: msg(
    "admin.events.settings.domains.status_text.connected",
    "The event answers at this address.",
  ),
  error: msg(
    "admin.events.settings.domains.status_text.error",
    "The records stopped leading here for a week. The address still answers, but its certificate will not renew.",
  ),
};

const HOSTNAME_REASON: Record<string, MessageDescriptor> = {
  empty: msg(
    "admin.events.settings.domains.reason.empty",
    "Type a domain, like www.myfestival.org.",
  ),
  invalid: msg(
    "admin.events.settings.domains.reason.invalid",
    "This is not a domain name. Use letters, digits, dashes and dots, like www.myfestival.org.",
  ),
  ip: msg("admin.events.settings.domains.reason.ip", "Use a domain name, not an IP address."),
  single_label: msg(
    "admin.events.settings.domains.reason.single_label",
    "A domain needs at least two parts, like myfestival.org.",
  ),
  reserved: msg(
    "admin.events.settings.domains.reason.reserved",
    "This name belongs to the install itself and cannot be used.",
  ),
  too_long: msg("admin.events.settings.domains.reason.too_long", "This name is too long."),
};

const CODES: Record<string, MessageDescriptor> = {
  hostname_exists: msg(
    "admin.events.settings.domains.error.hostname_exists",
    "This event already has this name.",
  ),
  platform_domain: msg(
    "admin.events.settings.domains.error.platform_domain",
    "The install's own address cannot be removed or made primary.",
  ),
  not_verified: msg(
    "admin.events.settings.domains.error.not_verified",
    "This name is not connected yet. It can become primary once its DNS checks pass.",
  ),
};

const LIMITS: Record<string, MessageDescriptor> = {
  custom_domains: msg(
    "admin.events.settings.domains.limit.custom_domains",
    "Your organization has used all the custom domains its plan allows (a domain and its www count once). Remove one, or ask for a higher limit under Usage and limits.",
  ),
  event_domains: msg(
    "admin.events.settings.domains.limit.event_domains",
    "An event holds at most 20 addresses. Remove one to add another.",
  ),
};

/** The words for a refused domain operation. */
export function domainError(t: T, err: unknown): string {
  if (err instanceof OdeonApiError) {
    const details = err.details as Record<string, unknown>;
    if (err.code === "invalid_hostname") {
      const reason = HOSTNAME_REASON[String(details.reason)];
      return t(reason ?? HOSTNAME_REASON.invalid!);
    }
    if (err.code === "limit_reached") {
      const limit = LIMITS[String(details.limit)];
      if (limit) return t(limit);
    }
    const m = CODES[err.code];
    if (m) return t(m);
  }
  return errorMessage(t, err);
}

export function DomainsScreen() {
  const t = useT();
  const { can } = useOrg();
  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={SS.tabDomains} headingTitle={SS.title} />
      <SettingsTabs current="domains" />
      <div className="flex max-w-4xl flex-col gap-5">
        {can("settings:manage") ? (
          <Domains />
        ) : (
          <EmptyState
            icon={<Lock aria-hidden="true" />}
            title={t(DM.forbiddenTitle)}
            description={t(DM.forbidden)}
          />
        )}
      </div>
    </section>
  );
}

function Domains() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const list = useQuery({
    ...domainsQuery(org.id, ctx.event.id),
    // Pending names are checked by the server every minute at first: follow them.
    refetchInterval: (q) =>
      q.state.data?.items.some((d) => d.status === "pending") ? POLL_MS : false,
  });
  if (list.isLoading) return <Loading shape="form" />;
  if (list.error || !list.data)
    return <LoadError error={list.error} retry={() => void list.refetch()} />;
  const items = list.data.items;
  const platform = items.find((d) => d.kind === "platform");
  const custom = items.filter((d) => d.kind === "custom");
  return (
    <>
      <AnswersSection rows={items} />
      {platform ? <PlatformSection row={platform} /> : null}
      <CustomSection rows={custom} platformHost={platform?.host ?? null} />
    </>
  );
}

/**
 * What a change of the event's names makes stale: the names, and the app identity with them: its
 * link and the hosts a build would claim follow the names.
 */
/**
 * The address the event answers at (its primary name while it is connected and not in `error`,
 * else its address on the install) and what it serves there: a row per product the event has, and
 * its forms, which need none, each named as its section of the sidebar is.
 */
function AnswersSection({ rows }: { rows: SiteDomain[] }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const app = hasProduct(ctx.event, "app");
  const identity = useQuery({ ...appIdentityQuery(org.id, ctx.event.id), enabled: app });
  const primary = rows.find((d) => d.kind === "custom" && d.isPrimary && d.status === "verified");
  const host = primary?.hostname ?? rows.find((d) => d.kind === "platform")?.host ?? null;
  if (!host) return null;
  const base = `https://${host}`;
  // Built from the names, not read from the identity: its cached link is the old one for a moment
  // after the primary name changes.
  const hasApp = app && Boolean(identity.data?.appLink.url);
  const served: { label: string; url: string; link: boolean }[] = [
    ...(hasProduct(ctx.event, "site")
      ? [{ label: t(NAV_AREA_META.site.label), url: base, link: true }]
      : []),
    ...(hasApp ? [{ label: t(NAV_AREA_META.app.label), url: `${base}/app`, link: true }] : []),
    ...(sells(ctx.event)
      ? [{ label: t(NAV_AREA_META.tickets.label), url: `${base}/tickets`, link: true }]
      : []),
    // i18n-ignore: an address, the form's key standing where the dots are
    { label: t(NAV_AREA_META.forms.label), url: `${base}/form/…`, link: false },
  ];
  return (
    <Panel title={t(DM.answers)} description={t(DM.answersHelp)} testId="domains-answers">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {served.map((row) => (
          <div key={row.url} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 break-all font-mono">
              {row.link ? (
                <a href={row.url} target="_blank" rel="noopener noreferrer" className="ui-link">
                  {row.url}
                </a>
              ) : (
                row.url
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function useDomainsChanged() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return [domainKeys.list(org.id, ctx.event.id), appKeys.identity(org.id, ctx.event.id)];
}

/** Puts a changed row into the cached list; the app identity is read again. */
function useReplaceRow() {
  const qc = useQueryClient();
  const { org } = useOrg();
  const ctx = useEventCtx();
  return (row: SiteDomain) => {
    qc.setQueryData(domainsQuery(org.id, ctx.event.id).queryKey, (old) =>
      old ? { ...old, items: old.items.map((d) => (d.id === row.id ? row : d)) } : old,
    );
    void qc.invalidateQueries({ queryKey: appKeys.identity(org.id, ctx.event.id) });
  };
}

/** The event's address on the install: made when the event is created, shown and not changed here. */
function PlatformSection({ row }: { row: SiteDomain }) {
  const t = useT();
  return (
    <Panel title={t(DM.platform)} description={t(DM.platformHelp)}>
      {row.host ? (
        <div className="flex flex-wrap items-center gap-2">
          <code className="font-mono text-sm">{`https://${row.host}`}</code>
          <Badge tone="success">
            <Check aria-hidden="true" />
            {t(DM.verified)}
          </Badge>
          {row.isPrimary ? <Badge tone="primary">{t(DM.primary)}</Badge> : null}
          <OpenLink host={row.host} />
        </div>
      ) : (
        <Alert tone="info">{t(DM.noBase)}</Alert>
      )}
    </Panel>
  );
}

/** Opens the name over HTTPS in a new tab: the browser shows whether the certificate works. */
function OpenLink({ host }: { host: string }) {
  const t = useT();
  const url = `https://${host}`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={t(DM.openHelp)}
      className="inline-flex items-center gap-1 text-sm ui-link"
    >
      <ExternalLink className="size-3.5" aria-hidden="true" />
      {t(DM.open, { url })}
    </a>
  );
}

function CustomSection({
  rows,
  platformHost,
}: {
  rows: SiteDomain[];
  platformHost: string | null;
}) {
  const t = useT();
  const changed = useDomainsChanged();
  const ctx = useEventCtx();
  const { org } = useOrg();
  const f = useFormat();
  const id = useId();
  const [hostname, setHostname] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A name of one's own is the website's: it is connected once the site is published.
  const status = useQuery(siteStatusQuery(org.id, ctx.event.id));
  const published = status.data?.from != null;
  const add = useWrite({
    run: async () => {
      const res = await api.siteDomains.create(
        { hostname: hostname.trim() },
        { event: ctx.event.id },
      );
      setHostname("");
      setError(null);
      return res;
    },
    done: (res) => t(DM.added, { names: f.list(res.items.map((d) => d.hostname)) }),
    invalidates: changed,
    failure: (err) => setError(domainError(t, err)),
  });
  return (
    <Panel title={t(DM.custom)} description={t(DM.customHelp)}>
      {published ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (hostname.trim()) add.mutate();
          }}
        >
          <Field id={id} label={t(DM.hostname)} error={error ?? undefined}>
            <div className="flex flex-wrap gap-2">
              <Input
                value={hostname}
                onChange={(e) => {
                  setHostname(e.target.value);
                  setError(null);
                }}
                placeholder="www.myfestival.org" // i18n-ignore: an example address
                inputMode="url"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                className="w-auto min-w-0 max-w-md flex-1 basis-64 font-mono text-sm"
              />
              <Button type="submit" disabled={!hostname.trim() || add.isPending}>
                <Plus aria-hidden="true" />
                {t(DM.add)}
              </Button>
            </div>
          </Field>
        </form>
      ) : status.isFetched ? (
        <Alert
          tone="info"
          action={
            <Button asChild size="sm" variant="outline">
              <Link to={sitePaths(org.slug, ctx.event.slug, ctx.edition?.id ?? "").pages}>
                {t(DM.customPublishOpen)}
              </Link>
            </Button>
          }
        >
          {t(DM.customPublish)}
        </Alert>
      ) : null}
      {rows.length === 0 ? (
        published ? (
          <p className="text-sm text-muted-foreground">{t(DM.none)}</p>
        ) : null
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <DomainRow key={row.id} row={row} platformHost={platformHost} website={published} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function StatusBadge({ row }: { row: SiteDomain }) {
  const t = useT();
  if (row.status === "verified")
    return (
      <Badge tone="success">
        <Check aria-hidden="true" />
        {t(DM.verified)}
      </Badge>
    );
  if (row.status === "error") return <Badge tone="danger">{t(DM.error)}</Badge>;
  return (
    <Badge tone="warning">
      <Spinner className="[&_svg]:size-3" label={t(DM.pending)} />
      {t(DM.pending)}
    </Badge>
  );
}

function DomainRow({
  row,
  platformHost,
  website,
}: {
  row: SiteDomain;
  platformHost: string | null;
  /** The event's website is published: a name becomes primary only then. */
  website: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const changed = useDomainsChanged();
  const replace = useReplaceRow();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = row.host ?? row.hostname;
  const statusWord = (s: SiteDomain["status"]) =>
    t(s === "verified" ? DM.verified : s === "error" ? DM.error : DM.pending);
  const failure = (err: unknown) => setError(domainError(t, err));
  const verify = useWrite({
    run: async () => {
      const updated = await api.siteDomains.verify(row.id);
      replace(updated);
      setError(null);
      return updated;
    },
    done: (updated) => ({ title: t(DM.checkedNow, { host, status: statusWord(updated.status) }) }),
    failure,
  });
  const primary = useWrite({
    run: async () => {
      await api.siteDomains.primary(row.id);
      setError(null);
    },
    done: t(DM.primaryDone, { host }),
    // The previous primary changed too.
    invalidates: changed,
    failure,
  });
  const remove = useWrite({
    run: () => api.siteDomains.delete(row.id),
    done: { title: t(DM.removed, { host }) },
    invalidates: changed,
    failure,
  });
  const done = row.status === "verified";
  return (
    <li
      className="flex flex-col gap-3 rounded-md border p-3"
      data-testid="custom-domain"
      data-hostname={row.hostname}
    >
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all font-mono text-sm font-medium">{row.hostname}</code>
        <StatusBadge row={row} />
        {row.isPrimary ? (
          <Badge tone="primary">
            <Star aria-hidden="true" />
            {t(DM.primary)}
          </Badge>
        ) : null}
        <div className="ms-auto flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={verify.isPending}
            onClick={() => verify.mutate()}
          >
            <RefreshCw
              className={verify.isPending ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            {verify.isPending ? t(DM.checking) : t(DM.check)}
          </Button>
          {!row.isPrimary ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!done || !website || primary.isPending}
              title={done ? t(DM.primaryHelp, { host }) : t(DM.primaryWait)}
              onClick={() => primary.mutate()}
            >
              <Star aria-hidden="true" />
              {t(DM.makePrimary)}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t(DM.remove, { host: row.hostname })}
            title={t(DM.remove, { host: row.hostname })}
            className="text-muted-foreground hover:text-destructive"
            onClick={() => setConfirm(true)}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <p className={row.status === "error" ? "text-destructive" : undefined}>
          {row.statusDetail && !done ? t(DETAIL[row.statusDetail]) : t(STATUS_TEXT[row.status])}
        </p>
        {row.statusDetail && row.status === "error" ? (
          <p className="text-muted-foreground">{t(STATUS_TEXT.error)}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {row.checkedAt ? t(DM.checked, { when: f.relative(row.checkedAt) }) : t(DM.neverChecked)}
        </p>
        {!done ? <p className="text-xs text-muted-foreground">{t(DM.primaryWait)}</p> : null}
        <div>
          <OpenLink host={host} />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {row.dns ? (
        done ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t(DM.dnsShown)}</summary>
            <div className="mt-2">
              <DnsRecords dns={row.dns} platformHost={platformHost} />
            </div>
          </details>
        ) : (
          <div className="flex flex-col gap-2">
            <h4 className="text-sm font-medium">{t(DM.dns)}</h4>
            <DnsRecords dns={row.dns} platformHost={platformHost} />
          </div>
        )
      ) : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t(DM.removeTitle, { host: row.hostname })}
        description={t(DM.removeBody)}
        confirmLabel={t(DM.removeConfirm)}
        cancelLabel={t(DM.cancel)}
        destructive
        onConfirm={async () => {
          await remove.attempt();
          setConfirm(false);
        }}
      />
    </li>
  );
}

function DnsRecords({
  dns,
  platformHost,
}: {
  dns: NonNullable<SiteDomain["dns"]>;
  platformHost: string | null;
}) {
  const t = useT();
  const explain =
    dns.kind === "apex"
      ? t(DM.dnsApex, { platform: platformHost ?? "" })
      : dns.records.some((r) => r.type === "CNAME")
        ? t(DM.dnsSubdomain)
        : t(DM.dnsNoBase);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        {dns.kind === "apex" && !platformHost ? t(DM.dnsNoBase) : explain}
      </p>
      <div>
        <Table className="table-fixed">
          <THead>
            <Tr>
              <Th className="w-20">{t(DM.type)}</Th>
              <Th className="w-[35%]">{t(DM.name)}</Th>
              <Th>{t(DM.value)}</Th>
            </Tr>
          </THead>
          <TBody>
            {dns.records.map((r) => (
              <Tr key={`${r.type}-${r.name}-${r.value}`}>
                <Td className="font-mono text-xs font-semibold">{r.type}</Td>
                <Td>
                  <CopyValue value={r.name} what={t(DM.name)} />
                </Td>
                <Td>
                  <CopyValue value={r.value} what={t(DM.value)} />
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </div>
  );
}

function CopyValue({ value, what }: { value: string; what: string }) {
  const t = useT();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex min-w-0 items-start justify-between gap-1">
      <code
        className="min-w-0 break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
        title={value}
      >
        {value}
      </code>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7 shrink-0 text-muted-foreground"
        aria-label={t(DM.copy, { what: `${what} ${value}` })}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            toast({ title: t(DM.copied) });
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </Button>
    </span>
  );
}
