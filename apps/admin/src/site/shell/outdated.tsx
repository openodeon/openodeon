/**
 * The outdated translations of the document a site or app screen edits: one request to the
 * translation view's units per document and locale, kept by TanStack Query and read again after a
 * save, which can make a translation current or another one outdated.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useSaveState } from "../draft/context.tsx";
import { OutdatedProvider, type OutdatedUnits } from "../../editor/widgets/translation-path.tsx";
import { useSitePaths } from "../publish/paths.ts";
import { useContentLocale } from "../../editor/state.tsx";
import { outdatedUnitsQuery, siteKeys } from "../queries.ts";

/** A page, the site document, the app document or the app controls, as the view names them. */
export interface TranslatedDoc {
  entityType: "page" | "site" | "app" | "app_controls";
  /** Left out for a type an event has one of at most (the app controls). */
  id?: string;
}

export interface OutdatedSource {
  /** The status of the draft store that saves the document: `saved` reads the units again. */
  saveStatus?: string;
  /** Changes with every write of a document saved without a draft store. */
  version?: string | null;
  /** The translation view's path. */
  translations: string;
}

/** The paths of `doc` whose translation into the content locale is outdated; null while unknown. */
export function useOutdatedUnitsOf(
  doc: TranslatedDoc | null,
  source: OutdatedSource,
): OutdatedUnits | null {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const [locale] = useContentLocale();
  const qc = useQueryClient();
  const enabled = !!doc && locale !== ctx.defaultLocale;
  const query = useQuery({
    ...outdatedUnitsQuery(org.id, ctx.event.id, doc, locale, source.version),
    enabled,
  });
  // A save changes which translations are outdated.
  const saveStatus = source.saveStatus;
  const last = useRef(saveStatus);
  useEffect(() => {
    if (saveStatus === "saved" && last.current !== "saved")
      void qc.invalidateQueries({ queryKey: siteKeys.outdated(org.id) });
    last.current = saveStatus;
  }, [saveStatus, qc, org.id]);
  const data = enabled ? query.data : undefined;
  const entity = doc?.id ?? data?.entityId ?? null;
  const translations = source.translations;
  return useMemo(
    () =>
      data
        ? {
            paths: data.paths,
            link: { to: translations, search: { ...(entity ? { entity } : {}), locale } },
          }
        : null,
    [data, entity, translations, locale],
  );
}

/** The same for a document of the website, saved by the site's draft store. */
function useOutdatedUnits(doc: TranslatedDoc | null): OutdatedUnits | null {
  const paths = useSitePaths();
  const save = useSaveState();
  return useOutdatedUnitsOf(doc, { saveStatus: save.status, translations: paths.translations });
}

/** Marks the outdated translations of `doc` in the fields inside. */
export function OutdatedScope({
  doc,
  children,
}: {
  doc: TranslatedDoc | null;
  children: ReactNode;
}) {
  return <OutdatedProvider units={useOutdatedUnits(doc)}>{children}</OutdatedProvider>;
}
