/** An edition's translations, its glossary and the interface strings of the site and the app. */
import { createRoute, redirect } from "@tanstack/react-router";
import { NotFoundPage } from "./not-found.tsx";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

const TranslationsPage = page(() => import("./translations.tsx"), "TranslationsPage");
const GlossaryPage = page(() => import("./glossary.tsx"), "GlossaryPage");
const StringsPage = page(() => import("./strings.tsx"), "StringsPage");

const translationsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/translations",
  validateSearch: (s: Record<string, unknown>) => ({
    entity: typeof s.entity === "string" ? s.entity : undefined,
    locale: typeof s.locale === "string" ? s.locale : undefined,
  }),
  component: function Translations() {
    const { entity, locale } = translationsRoute.useSearch();
    return <TranslationsPage entity={entity} locale={locale} />;
  },
});
const glossaryRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/glossary",
  component: GlossaryPage,
});
const stringsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/strings/$catalog",
  component: function Strings() {
    const { catalog } = stringsRoute.useParams();
    if (catalog !== "site" && catalog !== "app") return <NotFoundPage />;
    return <StringsPage key={catalog} catalog={catalog} />;
  },
});
/** The address of the strings screen before the website and the apps had their own sections. */
const stringsIndexRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/strings",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/o/$org/e/$event/ed/$edition/strings/$catalog",
      params: { ...params, catalog: "site" },
      replace: true,
    });
  },
});

export const translationsRoutes = [
  translationsRoute,
  glossaryRoute,
  stringsRoute,
  stringsIndexRoute,
] as const;
