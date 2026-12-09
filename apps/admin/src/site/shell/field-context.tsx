/**
 * What the site's widgets read (`editor/widgets/context.ts`) on every site screen: the content
 * locale, what the role may change, the draft's pages for links and the site's detail pages. The
 * page editor and the navigation screen give the same context, so a link's label is translated in
 * place and a link that will not show says why on both.
 */
import type { DataQuery } from "@openodeon/schema";
import { useMemo, type ReactNode } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { usePagesDraft } from "../draft/context.tsx";
import { useEditAccess } from "../../editor/announce.tsx";
import { useSiteOrNull } from "../editor/site-doc.ts";
import { EditorFieldProvider, type EditorFieldContext } from "../../editor/widgets/context.ts";
import { useReadyEngine } from "../../editor/preview/context.tsx";
import { useContentLocale } from "../../editor/state.tsx";

export function useSiteFieldContext(): EditorFieldContext {
  const ctx = useEventCtx();
  const pages = usePagesDraft();
  const site = useSiteOrNull();
  const access = useEditAccess();
  const [locale] = useContentLocale();
  const engine = useReadyEngine();
  return useMemo<EditorFieldContext>(
    () => ({
      locales: ctx.locales,
      defaultLocale: ctx.defaultLocale,
      locale,
      access,
      pages: pages.map((p) => ({
        id: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        publishedAt: p.publishedAt,
      })),
      detailPages: (site?.detailPages as Record<string, unknown> | undefined) ?? {},
      ...(engine?.count ? { count: (q: DataQuery) => engine.count!(locale, q) } : {}),
    }),
    [ctx.locales, ctx.defaultLocale, locale, access, pages, site?.detailPages, engine],
  );
}

export function SiteFieldProvider({ children }: { children: ReactNode }) {
  return <EditorFieldProvider value={useSiteFieldContext()}>{children}</EditorFieldProvider>;
}
