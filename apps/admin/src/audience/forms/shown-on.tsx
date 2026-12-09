/**
 * Where a form is shown (`GET /v1/forms/{id}/usage`): the pages and app screens whose Form block
 * names it, and the links that open it, in a page's blocks, the website's navigation, an app
 * screen, the app's navigation or a banner. Drafts count: what editors edit. Each entry opens where
 * it is edited. The screen's top bar says in how many places; the places are behind that button.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Badge, Button, Popover, PopoverContent, PopoverTrigger } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MapPin } from "lucide-react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { formUsageQuery } from "./queries.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useBasePath } from "../../routes/content.tsx";
import { sitePartPath, sitePaths } from "../../site/publish/paths.ts";
import { LoadError } from "../../shell/page.tsx";

const SO = {
  shownOn: msg("admin.forms.shown_on", "Shown on:"),
  places: msg(
    "admin.forms.shown_on_places",
    "{count, plural, one {Shown in # place} other {Shown in # places}}",
  ),
  nowhere: msg("admin.forms.shown_on_nowhere", "Not shown yet"),
  none: msg(
    "admin.forms.shown_on_none",
    "Nothing shows or links to this form yet. Add a Form block to a page or an app screen, link to it from a button or a banner, or share its own link.",
  ),
  page: msg("admin.forms.shown_on.page", "Page"),
  screen: msg("admin.forms.shown_on.screen", "App screen"),
  site: msg("admin.forms.shown_on.site", "Website"),
  app: msg("admin.forms.shown_on.app", "App"),
  promo: msg("admin.forms.shown_on.promo", "Banner"),
  link: msg("admin.forms.shown_on.link", "link"),
  locales: msg("admin.forms.shown_on.locales", "in {languages}"),
  draft: msg("enum.PublicationStatus.draft", "Draft"),
};

type Use = Awaited<ReturnType<typeof api.forms.listUsage>>["items"][number];

const KIND: Record<Use["in"], MessageDescriptor> = {
  page: SO.page,
  screen: SO.screen,
  site: SO.site,
  app: SO.app,
  promo: SO.promo,
};

/** Where an entry is edited. */
export function usageTarget(
  u: Use,
  base: string,
  site: ReturnType<typeof sitePaths>,
): { to: string; search?: Record<string, string> } {
  switch (u.in) {
    case "page":
      return site.page(u.id!, u.blockId);
    case "screen":
      return {
        to: `${base}/app/screens`,
        search: { screen: u.id!, ...(u.blockId ? { block: u.blockId } : {}) },
      };
    case "site":
      return { to: sitePartPath(site, u.part ?? "") };
    case "app":
      return { to: `${base}/app/navigation` };
    default:
      return { to: `${base}/promos/${u.id}` };
  }
}

export function ShownOn({ formId }: { formId: string }) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const site = sitePaths(org.slug, ctx.event.slug, ctx.edition?.id ?? "");
  const q = useQuery(formUsageQuery(org.id, formId, ctx.defaultLocale));
  const items = q.data?.items ?? [];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" disabled={q.isLoading} data-testid="form-shown-on">
          <MapPin aria-hidden="true" />
          {/* Counted once the places are known; the button keeps its place meanwhile. */}
          <span className={q.isLoading ? "invisible" : undefined}>
            {items.length ? t(SO.places, { count: items.length }) : t(SO.nowhere)}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 text-sm" data-testid="form-shown-on-places">
        {q.error ? (
          <LoadError error={q.error} retry={() => void q.refetch()} />
        ) : items.length ? (
          <>
            <p className="mb-2 text-muted-foreground">{t(SO.shownOn)}</p>
            <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
              {items.map((u, i) => {
                const target = usageTarget(u, base, site);
                const name = u.label ?? t(KIND[u.in]);
                return (
                  <li
                    key={`${u.in}:${u.id ?? ""}:${u.blockId ?? u.part ?? i}`}
                    className="flex flex-wrap items-baseline gap-x-1 text-muted-foreground"
                  >
                    <span>{t(KIND[u.in])}</span>
                    <Link
                      to={target.to}
                      search={target.search}
                      className="font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      <bdi>{name}</bdi>
                    </Link>
                    {u.kind === "link" ? <span>({t(SO.link)})</span> : null}
                    {u.locales.length && u.locales.length < ctx.locales.length ? (
                      <span>
                        {t(SO.locales, {
                          languages: f.list(u.locales.map((l) => languageName(l, ui))),
                        })}
                      </span>
                    ) : null}
                    {u.draft ? <Badge tone="neutral">{t(SO.draft)}</Badge> : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="text-muted-foreground">{t(SO.none)}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
