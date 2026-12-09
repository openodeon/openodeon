/**
 * The actions in the site header: View site when the site's address is known,
 * Share preview (`site:write`), the versions, the published state the header hands it, and Publish
 * (`site:publish`), which opens the publish dialog. Roles without the permission do not see the
 * action. On a narrow window (below `sm`) View site, Share preview and the versions are the items of
 * one "More actions" menu beside Publish. Also keeps the header's live version right when someone
 * else publishes.
 */
import { msg } from "@openodeon/i18n";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tooltip,
} from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, History, MoreHorizontal, Rocket, Share2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { MORE_ACTIONS } from "../../shell/page.tsx";
import { useDraftStore, useSiteDraft } from "../draft/context.tsx";
import { siteStatusQuery } from "../queries.ts";
import { setStoreLive } from "./live.ts";
import { useSitePaths } from "./paths.ts";
import { PublishDialog } from "./publish-dialog.tsx";
import { useSiteOrigin } from "./origin.ts";
import { SharePreviewDialog } from "./share-preview.tsx";

const PA = {
  publish: msg("admin.site.publish.action", "Publish"),
  share: msg("admin.site.publish.share.action", "Share preview"),
  versions: msg("admin.site.publish.versions.action", "Versions"),
  view: msg("admin.site.publish.view", "View site"),
  noSite: msg(
    "admin.site.publish.no_site",
    "The website has no settings yet: give it a name and a home page under Settings first.",
  ),
};

/** Someone else published, rolled back or unpublished: the diff's `from` is the live version. */
function useLiveFollow() {
  const store = useDraftStore();
  const { org } = useOrg();
  const ctx = useEventCtx();
  // The header's query (`usePublishedState`): the same key, so one request serves both.
  const diff = useQuery(siteStatusQuery(org.id, ctx.event.id));
  const from = diff.data && diff.data.to === null ? diff.data.from : undefined;
  useEffect(() => {
    if (from !== undefined) setStoreLive(store, from);
  }, [from, store]);
}

export function SitePublishActions({ status }: { status?: ReactNode }) {
  const t = useT();
  const { can } = useOrg();
  const store = useDraftStore();
  const paths = useSitePaths();
  const [publishing, setPublishing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const hasSite = useSyncExternalStore(
    store.subscribe,
    () => store.site() !== null,
    () => store.site() !== null,
  );
  const canShare = can("site:write");
  return (
    <>
      {hasSite ? <LiveFollower /> : null}
      <span className="flex items-center gap-2 max-sm:hidden">
        {hasSite ? <ViewSite /> : null}
        <Tooltip content={t(PA.versions)}>
          <Button size="icon-sm" variant="ghost" asChild>
            <Link to={paths.versions} aria-label={t(PA.versions)}>
              <History aria-hidden="true" />
            </Link>
          </Button>
        </Tooltip>
        {canShare ? (
          <Button size="sm" variant="outline" onClick={() => setSharing(true)}>
            <Share2 aria-hidden="true" />
            <span className="max-xl:sr-only">{t(PA.share)}</span>
          </Button>
        ) : null}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" className="sm:hidden" aria-label={t(MORE_ACTIONS)}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {hasSite ? <ViewSiteItem /> : null}
          <DropdownMenuItem asChild>
            <Link to={paths.versions}>
              <History aria-hidden="true" />
              {t(PA.versions)}
            </Link>
          </DropdownMenuItem>
          {canShare ? (
            <DropdownMenuItem onSelect={() => setSharing(true)}>
              <Share2 aria-hidden="true" />
              {t(PA.share)}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* The site's published state, beside the button that changes it. */}
      {status}
      {can("site:publish") ? (
        hasSite ? (
          <Button size="sm" onClick={() => setPublishing(true)} data-testid="site-publish">
            <Rocket aria-hidden="true" />
            <span>{t(PA.publish)}</span>
          </Button>
        ) : (
          <Tooltip content={t(PA.noSite)}>
            {/* A disabled button gets no pointer events: the wrapper carries the tooltip. */}
            <span tabIndex={0} aria-label={`${t(PA.publish)}: ${t(PA.noSite)}`}>
              <Button size="sm" disabled tabIndex={-1}>
                <Rocket aria-hidden="true" />
                <span>{t(PA.publish)}</span>
              </Button>
            </span>
          </Tooltip>
        )
      ) : null}
      <PublishDialog open={publishing} onOpenChange={setPublishing} />
      <SharePreviewDialog open={sharing} onOpenChange={setSharing} />
    </>
  );
}

function LiveFollower() {
  useLiveFollow();
  return null;
}

function ViewSite() {
  const t = useT();
  const href = useLiveSiteHref();
  if (!href) return null;
  return (
    <Button size="sm" variant="ghost" asChild>
      <a href={href} target="_blank" rel="noreferrer noopener">
        <ExternalLink aria-hidden="true" />
        <span className="max-xl:sr-only">{t(PA.view)}</span>
      </a>
    </Button>
  );
}

function ViewSiteItem() {
  const t = useT();
  const href = useLiveSiteHref();
  if (!href) return null;
  return (
    <DropdownMenuItem asChild>
      <a href={href} target="_blank" rel="noreferrer noopener">
        <ExternalLink aria-hidden="true" />
        {t(PA.view)}
      </a>
    </DropdownMenuItem>
  );
}

/** The site's address once a version of it is live. */
function useLiveSiteHref(): string | null {
  const site = useSiteDraft();
  const origin = useSiteOrigin();
  return origin && site.liveVersion ? origin : null;
}
