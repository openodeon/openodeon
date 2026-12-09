/**
 * Whether the event's website and app are on. A product the event has (`products.tsx`) is off
 * until someone turns it on by choosing a starting point (`product-start.tsx`): the website is on
 * once the event has a site document, the app once its document is stored (until then `app.get`
 * answers the festival pack's default, with no `id`).
 *
 * The website's answer is the published state the rail and the headers already ask
 * (`siteStatusQuery`): an event without a site document answers `404 site_not_found`.
 */
import { msg } from "@openodeon/i18n";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { errorCode } from "../api/client.ts";
import { appStartedQuery, appStatusQuery } from "../app/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { siteStatusQuery } from "../site/queries.ts";
import type { Product } from "./products.tsx";

/** What the sidebar says of a product that is off. */
export const PO = {
  off: msg("admin.start.off", "Off: not set up yet"),
  siteNote: msg(
    "admin.start.site.note",
    "The website is off. Choose a starting point to turn it on.",
  ),
  appNote: msg("admin.start.app.note", "The app is off. Choose a starting point to turn it on."),
};

/**
 * Whether each product is on; `undefined` for a product not asked (`enabled`), or when the call
 * fails for another reason than a website that was never made. `pending`: the answer is on its way.
 */
export function useProductsOn(
  eventId: string | undefined,
  enabled: { site: boolean; app: boolean },
): Record<Product, boolean | undefined> & { pending: Record<Product, boolean> } {
  const { org } = useOrg();
  const asks = { site: enabled.site && Boolean(eventId), app: enabled.app && Boolean(eventId) };
  const site = useQuery({
    ...siteStatusQuery(org.id, eventId ?? ""),
    enabled: asks.site,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });
  // Only turning the app on changes the answer, and that writes it here.
  const app = useQuery({ ...appStartedQuery(org.id, eventId ?? ""), enabled: asks.app });
  return {
    site: !asks.site
      ? undefined
      : site.data
        ? true
        : site.error && errorCode(site.error) === "site_not_found"
          ? false
          : undefined,
    app: asks.app ? app.data : undefined,
    pending: { site: asks.site && site.isPending, app: asks.app && app.isPending },
  };
}

/** After a product was turned on: the shell and the screens read its state again. */
export async function productTurnedOn(
  qc: QueryClient,
  orgId: string,
  eventId: string,
  product: Product,
): Promise<void> {
  if (product === "app") qc.setQueryData(appStartedQuery(orgId, eventId).queryKey, true);
  await qc.invalidateQueries({
    queryKey: (product === "site" ? siteStatusQuery : appStatusQuery)(orgId, eventId).queryKey,
  });
}
