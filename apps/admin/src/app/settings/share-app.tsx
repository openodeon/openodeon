/**
 * Share the app: the event's public app link, to copy or to scan, with what
 * it does, which stores its page offers, and which of the event's hostnames the latest uploaded
 * build of each platform claims. It is not openodeon Go, which previews the draft: this
 * link opens the event's own app, and a page with the listed stores on a phone without it. An
 * event without an app identity has no link: the dialog says so and leads to the identity.
 */
import { msg } from "@openodeon/i18n";
import type { AppIdentity } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Field,
  Input,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Copy, Share2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { LoadError, Loading } from "../../shell/page.tsx";
import { SP } from "../../site/publish/share-preview.tsx";
import { useAppPaths } from "../shell/paths.ts";
import { appIdentityQuery } from "../queries.ts";
import { AS } from "./shared.tsx";

export const SA = {
  action: msg("admin.app.share.action", "Share the app"),
  title: msg("admin.app.share.title", "Share the app"),
  description: msg(
    "admin.app.share.description",
    "The app's public link, for a mail, a post or a poster.",
  ),
  what: msg(
    "admin.app.share.what",
    "On a phone with the app, the link opens the app. Anywhere else it opens a page that offers the stores the app is listed on.",
  ),
  link: msg("admin.app.share.link", "Link"),
  qr: msg("admin.app.share.qr", "QR code of the app's link"),
  scan: msg("admin.app.share.scan", "A phone's camera opens the link from this code."),
  stores: msg("admin.app.share.stores", "Stores"),
  storesIos: msg("admin.app.share.stores_ios", "The page offers the App Store."),
  storesAndroid: msg("admin.app.share.stores_android", "The page offers Google Play."),
  storesBoth: msg("admin.app.share.stores_both", "The page offers the App Store and Google Play."),
  noStore: msg(
    "admin.app.share.no_store",
    "The page offers no store until the app is marked as listed on the App Store or Google Play in its identity.",
  ),
  openIdentity: msg("admin.app.share.open_identity", "Open the app's identity"),
  hosts: msg("admin.app.share.hosts", "Addresses"),
  hostsHelp: msg(
    "admin.app.share.hosts_help",
    "The link works on each of the event's addresses. An installed app opens it directly only on the addresses its build claims; on another one, the page shows first until a newer build is installed.",
  ),
  noHosts: msg(
    "admin.app.share.no_hosts",
    "The event has no address of its own on this install, so builds claim none and the link always shows the page first.",
  ),
  host: msg("admin.app.share.host", "Address"),
  claimed: msg("admin.app.share.claimed", "Opens the app"),
  unclaimed: msg("admin.app.share.unclaimed", "Page until the next build"),
  noBuild: msg("admin.app.share.no_build", "No build uploaded"),
  noApp: msg(
    "admin.app.share.no_app",
    "The event has no app yet, so there is no link to share. Give the app an iOS bundle id or an Android application id in its identity, and its link shows here.",
  ),
};

/** The encoder comes with the dialog: started when the dialog opens. */
const loadQr = () => import("../preview/qr-code.tsx");
const QrCode = lazy(loadQr);

/** The action and its dialog, for every role that sees the app's settings. */
export function ShareApp() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="app-share">
        <Share2 aria-hidden="true" />
        <span>{t(SA.action)}</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t(SA.title)}
        description={t(SA.description)}
      >
        {open ? <ShareBody close={() => setOpen(false)} /> : null}
      </Dialog>
    </>
  );
}

/**
 * The identity read again each time the dialog opens: the link and its hosts follow the event's
 * domains, which change on another screen. Until that read answers, the dialog shows it is loading
 * rather than a link from the cache that may be gone.
 */
function ShareBody({ close }: { close: () => void }) {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const [openedAt] = useState(() => Date.now());
  const q = useQuery({ ...appIdentityQuery(org.id, event.id), refetchOnMount: "always" });
  useEffect(() => {
    void loadQr().catch(() => {});
  }, []);
  const fresh = q.data !== undefined && q.dataUpdatedAt >= openedAt;
  if (q.error && !q.isFetching) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  if (!fresh || !q.data) return <Loading shape="form" />;
  return <Share identity={q.data} close={close} />;
}

function Share({ identity, close }: { identity: AppIdentity; close: () => void }) {
  const t = useT();
  const paths = useAppPaths();
  const [copied, setCopied] = useState(false);
  const { url, hosts, claimed } = identity.appLink;
  const toIdentity = (
    <Link to={paths.settings} onClick={close} className="text-sm ui-link">
      {t(SA.openIdentity)}
    </Link>
  );
  if (!url) {
    return (
      <div className="flex flex-col gap-3" data-testid="app-share-no-app">
        <p className="text-sm">{t(SA.noApp)}</p>
        <div>{toIdentity}</div>
      </div>
    );
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The field is selectable: the person copies it themselves.
    }
  };
  const stores =
    identity.iosStoreListed && identity.androidStoreListed
      ? SA.storesBoth
      : identity.iosStoreListed
        ? SA.storesIos
        : identity.androidStoreListed
          ? SA.storesAndroid
          : null;
  // A platform shows when the app has an id there: builds of the other do not exist.
  const platforms = [
    ...(identity.iosBundleId ? [{ id: "ios" as const, label: AS.ios }] : []),
    ...(identity.androidApplicationId ? [{ id: "android" as const, label: AS.android }] : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t(SA.what)}</p>
      <figure className="mx-auto flex w-full max-w-56 flex-col items-center gap-2">
        <div className="w-full overflow-hidden rounded-xl bg-white ring-1 ring-border">
          <Suspense
            fallback={
              <div className="flex aspect-square w-full items-center justify-center">
                <Spinner />
              </div>
            }
          >
            <QrCode value={url} label={t(SA.qr)} />
          </Suspense>
        </div>
        <figcaption className="text-center text-xs text-muted-foreground">{t(SA.scan)}</figcaption>
      </figure>
      <Field label={t(SA.link)}>
        <Input
          readOnly
          value={url}
          className="font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
          data-testid="app-share-link"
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

      <section className="flex flex-col gap-1.5" data-testid="app-share-stores">
        <h3 className="text-sm font-medium">{t(SA.stores)}</h3>
        {stores ? (
          <p className="text-sm">{t(stores)}</p>
        ) : (
          <Alert tone="warning">
            <p>{t(SA.noStore)}</p>
            <p className="mt-1">{toIdentity}</p>
          </Alert>
        )}
      </section>

      <section className="flex flex-col gap-1.5" data-testid="app-share-hosts">
        <h3 className="text-sm font-medium">{t(SA.hosts)}</h3>
        {hosts.length ? (
          <>
            <p className="text-xs text-muted-foreground">{t(SA.hostsHelp)}</p>
            <Table>
              <THead>
                <Tr>
                  <Th>{t(SA.host)}</Th>
                  {platforms.map((p) => (
                    <Th key={p.id}>{t(p.label)}</Th>
                  ))}
                </Tr>
              </THead>
              <TBody>
                {hosts.map((host) => (
                  <Tr key={host} data-testid="app-share-host" data-host={host}>
                    <Td>
                      <code className="font-mono text-xs break-all">{host}</code>
                    </Td>
                    {platforms.map((p) => {
                      const list = claimed[p.id];
                      return (
                        <Td key={p.id} data-platform={p.id}>
                          {list === null ? (
                            <span className="text-xs text-muted-foreground">{t(SA.noBuild)}</span>
                          ) : list.includes(host) ? (
                            <Badge tone="success">
                              <Check aria-hidden="true" />
                              {t(SA.claimed)}
                            </Badge>
                          ) : (
                            <Badge tone="warning">{t(SA.unclaimed)}</Badge>
                          )}
                        </Td>
                      );
                    })}
                  </Tr>
                ))}
              </TBody>
            </Table>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{t(SA.noHosts)}</p>
        )}
      </section>
    </div>
  );
}
