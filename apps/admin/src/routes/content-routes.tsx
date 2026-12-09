/** An edition's content: the entities' lists and editors, the media library, imports and collections. */
import { createRoute, redirect } from "@tanstack/react-router";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

const CollectionEditPage = page(() => import("./collections.tsx"), "CollectionEditPage");
const CollectionItemEditPage = page(() => import("./collections.tsx"), "CollectionItemEditPage");
const CollectionItemsPage = page(() => import("./collections.tsx"), "CollectionItemsPage");
const CollectionsPage = page(() => import("./collections.tsx"), "CollectionsPage");
const ContentEditPage = page(() => import("./content.tsx"), "ContentEditPage");
const ContentListPage = page(() => import("./content.tsx"), "ContentListPage");
const MediaLibraryPage = page(() => import("./media.tsx"), "MediaLibraryPage");
const MediaItemPage = page(() => import("./media.tsx"), "MediaItemPage");
const ImportsPage = page(() => import("./imports.tsx"), "ImportsPage");
const ImportPage = page(() => import("./imports.tsx"), "ImportPage");

const contentListRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/c/$resource",
  // Pages have the site editor's screens.
  beforeLoad: ({ params }) => {
    if (params.resource !== "pages") return;
    const { resource: _resource, ...rest } = params;
    throw redirect({ to: "/o/$org/e/$event/ed/$edition/site/pages", params: rest, replace: true });
  },
  component: function ContentList() {
    const { resource } = contentListRoute.useParams();
    return <ContentListPage key={resource} resourceKey={resource} />;
  },
});
const contentEditRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/c/$resource/$id",
  beforeLoad: ({ params }) => {
    if (params.resource !== "pages") return;
    const { resource: _resource, id, ...rest } = params;
    throw redirect({
      to: "/o/$org/e/$event/ed/$edition/site/pages/$page",
      params: { ...rest, page: id },
      replace: true,
    });
  },
  component: function ContentEdit() {
    const { resource, id } = contentEditRoute.useParams();
    return <ContentEditPage resourceKey={resource} id={id} />;
  },
});
const mediaRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/media",
  component: MediaLibraryPage,
});
const mediaItemRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/media/$id",
  component: function MediaItem() {
    const { id } = mediaItemRoute.useParams();
    return <MediaItemPage key={id} id={id} />;
  },
});
export const importsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/import",
  component: ImportsPage,
});
export const importRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/import/$id",
  component: function Import() {
    const { id } = importRoute.useParams();
    return <ImportPage key={id} id={id} />;
  },
});
const collectionsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/collections",
  component: CollectionsPage,
});
const collectionRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/collections/$collection",
  component: function Collection() {
    const { collection } = collectionRoute.useParams();
    return <CollectionEditPage key={collection} id={collection} />;
  },
});
const collectionItemsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/collections/$collection/items",
  component: function Items() {
    const { collection } = collectionItemsRoute.useParams();
    return <CollectionItemsPage key={collection} id={collection} />;
  },
});
const collectionItemRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/collections/$collection/items/$item",
  component: function Item() {
    const { collection, item } = collectionItemRoute.useParams();
    return (
      <CollectionItemEditPage key={`${collection}:${item}`} collectionId={collection} id={item} />
    );
  },
});

export const contentRoutes = [
  contentListRoute,
  contentEditRoute,
  mediaRoute,
  mediaItemRoute,
] as const;

export const collectionRoutes = [
  collectionsRoute,
  collectionRoute,
  collectionItemsRoute,
  collectionItemRoute,
] as const;
