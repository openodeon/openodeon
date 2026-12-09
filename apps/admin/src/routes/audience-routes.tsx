/** An edition's banners and the event's forms. */
import { createRoute } from "@tanstack/react-router";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

// The banners and the forms, under `audience/`: neither belongs to a product.
const PromosScreen = page(() => import("../audience/promos/list.tsx"), "PromosScreen");
const PromoScreen = page(() => import("../audience/promos/editor.tsx"), "PromoScreen");
const FormsScreen = page(() => import("../audience/forms/forms.tsx"), "FormsScreen");
const FormScreen = page(() => import("../audience/forms/form.tsx"), "FormScreen");
const FormsInboxScreen = page(() => import("../audience/forms/inbox.tsx"), "FormsInboxScreen");

// The edition's banners (a promo of the event with its entry in the edition) and the event's forms.
const promosRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/promos",
  // `?tab=all`: every banner of the event, those this edition does not run included.
  validateSearch: (s: Record<string, unknown>) => ({
    tab: typeof s.tab === "string" ? s.tab : undefined,
  }),
  component: PromosScreen,
});
const promoRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/promos/$promo",
  component: function Promo() {
    const { promo } = promoRoute.useParams();
    return <PromoScreen key={promo} promoId={promo} />;
  },
});
const formsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/forms",
  component: FormsScreen,
});
// Every form's submissions together. A static segment is matched before `/forms/$form`, and
// "inbox" is no form's id (a uuid), as "new" is none.
const formsInboxRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/forms/inbox",
  // What the list is narrowed to (`?status=`, `?form=`) and the open submission (inbox.tsx).
  validateSearch: (s: Record<string, unknown>) => ({
    status: typeof s.status === "string" ? s.status : undefined,
    form: typeof s.form === "string" ? s.form : undefined,
    submission: typeof s.submission === "string" ? s.submission : undefined,
  }),
  component: FormsInboxScreen,
});
const formRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/forms/$form",
  // `?tab=` (form.tsx).
  validateSearch: (s: Record<string, unknown>) => ({
    tab: typeof s.tab === "string" ? s.tab : undefined,
  }),
  component: function Form() {
    const { form } = formRoute.useParams();
    return <FormScreen key={form} formId={form} />;
  },
});

export const audienceRoutes = [
  promosRoute,
  promoRoute,
  formsRoute,
  formsInboxRoute,
  formRoute,
] as const;
