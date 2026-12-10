/**
 * Where to fix what the publish dialog and the versions screen point at: the site screens, the
 * page editor at a block, a form, the translation view. Paths under `/admin`, for `<Link to>`.
 */
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";

/** A link's destination: a path, the search of the page editor's route, a part of the screen. */
export interface Target {
  to: string;
  search?: Record<string, string>;
  hash?: string;
}

/**
 * The id of the publishing section of the page settings, and the hash of a link that opens the
 * page editor on it ("part of the next publish" in view).
 */
export const PUBLISHING_SECTION = "page-publishing";

export interface SitePaths {
  /** `/o/{org}/e/{event}/ed/{edition}`. */
  edition: string;
  pages: string;
  /** The page editor, at a block when one is named (`?block=`). */
  page: (pageId: string, blockId?: string | null) => Target;
  /** The page editor on the page's publishing settings. */
  pagePublishing: (pageId: string) => Target;
  forms: string;
  form: (formId: string) => string;
  theme: string;
  navigation: string;
  settings: string;
  redirects: string;
  tracking: string;
  domains: string;
  versions: string;
  strings: string;
  translations: string;
}

export function sitePaths(org: string, event: string, edition: string): SitePaths {
  const ed = `/o/${org}/e/${event}/ed/${edition}`;
  const site = `${ed}/site`;
  return {
    edition: ed,
    pages: `${site}/pages`,
    page: (pageId, blockId) => ({
      to: `${site}/pages/${pageId}`,
      ...(blockId ? { search: { block: blockId } } : {}),
    }),
    pagePublishing: (pageId) => ({ to: `${site}/pages/${pageId}`, hash: PUBLISHING_SECTION }),
    forms: `${ed}/forms`,
    form: (formId) => `${ed}/forms/${formId}`,
    theme: `${site}/theme`,
    navigation: `${site}/navigation`,
    settings: `${site}/settings`,
    redirects: `${site}/redirects`,
    tracking: `${site}/tracking`,
    domains: `${site}/domains`,
    versions: `${site}/versions`,
    strings: `${ed}/strings/site`,
    translations: `${ed}/translations`,
  };
}

export function useSitePaths(): SitePaths {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return sitePaths(org.slug, ctx.event.slug, ctx.edition?.id ?? "");
}

/** The screen that edits a part of the site document (`theme`, `navigation`, ...). */
export function sitePartPath(paths: SitePaths, part: string): string {
  if (part === "theme" || part === "design") return paths.theme;
  if (part === "navigation" || part === "footer" || part === "headerButton")
    return paths.navigation;
  if (part === "redirects") return paths.redirects;
  if (part === "trackers" || part === "consentText" || part === "privacyLink")
    return paths.tracking;
  return paths.settings;
}
