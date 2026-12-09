/**
 * The event's products: its website (`site`), its app (`app`) and its ticket sales (`tickets`),
 * each on or off as the operator of the install set it (`event.products`). The tickets section is
 * left out of the sidebar of an event without them (`sells`), and its addresses show
 * `ProductLocked`. A website or app that is off keeps its section in the
 * sidebar, marked with a lock, and its screens are `ProductLocked`: what the event lacks and, when
 * the install names one (`me.instance.products.contactUrl`), where to get it. The shell puts it in
 * place of the screen, by the section of the address, so the site's and the app's editors do not
 * load for an event without them.
 *
 * A product the event has is off until someone turns it on with a starting point: that state and
 * its screen are in `product-setup.ts` and `product-start.tsx`.
 *
 * The emergency levers of what is already live stay within reach, as the server allows them: the
 * section's emergency entries open their screens (`NavItem.emergency`: the app's operations), and
 * the page links to them; the website's page takes a live website offline.
 */
import { msg } from "@openodeon/i18n";
import type { EventResource } from "@openodeon/sdk";
import { Alert, Button } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Lock, Siren, WifiOff } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { UNPUBLISH, UnpublishDialog } from "../site/publish/unpublish.tsx";
import { siteKeys, siteStatusQuery } from "../site/queries.ts";
import type { NavArea } from "./nav.ts";
import { StatePanel } from "./page.tsx";

export type Product = "site" | "app";

export const PR = {
  locked: msg("admin.products.locked", "Not included in this event's plan"),
  siteTitle: msg("admin.products.site.title", "This event does not include the website"),
  siteBody: msg(
    "admin.products.site.body",
    "Its plan has no website, so it cannot be edited or published here. Nothing made so far is deleted, and a website already published stays online.",
  ),
  siteGet: msg("admin.products.site.get", "Add the website"),
  appTitle: msg("admin.products.app.title", "This event does not include the app"),
  appBody: msg(
    "admin.products.app.body",
    "Its plan has no app, so it cannot be edited, built or published here. Nothing made so far is deleted, and an app already published keeps working.",
  ),
  appGet: msg("admin.products.app.get", "Add the app"),
  ticketsTitle: msg("admin.products.tickets.title", "This event does not sell tickets here"),
  ticketsBody: msg(
    "admin.products.tickets.body",
    "Its plan has no ticket sales, so its ticket types, prices and sales cannot be changed here.",
  ),
  ticketsGet: msg("admin.products.tickets.get", "Add ticket sales"),
  appLever: msg(
    "admin.products.app.lever",
    "The emergency controls of an app already published are still available in Operations.",
  ),
  appLeverOpen: msg("admin.products.app.lever_open", "Open Operations"),
  eventsUsed: msg(
    "admin.products.events_used",
    "Your organization has as many events as its plan allows.",
  ),
  moreEvents: msg("admin.products.more_events", "Get more events"),
};

/** The product a section of the sidebar is, if it is one. */
export function productOfArea(area: NavArea): Product | undefined {
  return area === "site" || area === "app" ? area : undefined;
}

/** Whether the event sells tickets itself: it has the `tickets` product. False outside an event. */
export function sells(event: Pick<EventResource, "products"> | null | undefined): boolean {
  return event?.products?.tickets === true;
}

/** Whether the event has the product. The API answers every event with its `products`. */
export function hasProduct(event: Pick<EventResource, "products">, product: Product): boolean {
  return event.products![product];
}

/**
 * The install's address for getting a product or more of a limit, with what it is for in the query
 * (`org`, and `event` and `product` for a product), its own query kept. Null when the install sets
 * none.
 */
export function useContactUrl(params: Record<string, string>): string | null {
  const { me } = useOrg();
  const base = me.instance.products.contactUrl;
  if (!base) return null;
  const url = new URL(base, window.location.href);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.href;
}

/**
 * A screen of a product the event does not have: what it lacks, and where to get it. `lever`: the
 * address of the section's emergency screen, when the caller may use it.
 */
export function ProductLocked({
  product,
  eventId,
  lever,
}: {
  product: Product | "tickets";
  eventId: string;
  lever?: string | undefined;
}) {
  const t = useT();
  const { org, can } = useOrg();
  const href = useContactUrl({ org: org.slug, event: eventId, product });
  const text = {
    site: [PR.siteTitle, PR.siteBody, PR.siteGet],
    app: [PR.appTitle, PR.appBody, PR.appGet],
    tickets: [PR.ticketsTitle, PR.ticketsBody, PR.ticketsGet],
  }[product];
  return (
    <StatePanel icon={<Lock />} title={t(text[0]!)} description={t(text[1]!)}>
      {href ? (
        <Button asChild>
          <a href={href} data-testid="product-contact">
            {t(text[2]!)}
          </a>
        </Button>
      ) : null}
      {product === "app" && lever ? (
        <div className="flex basis-full flex-col items-center gap-2 pt-4">
          <p className="max-w-md text-sm text-balance text-muted-foreground">{t(PR.appLever)}</p>
          <Button asChild variant="outline">
            <Link to={lever}>
              <Siren aria-hidden="true" />
              {t(PR.appLeverOpen)}
            </Link>
          </Button>
        </div>
      ) : null}
      {product === "site" && can("site:publish") ? <TakeSiteOffline eventId={eventId} /> : null}
    </StatePanel>
  );
}

/**
 * "Take the website offline", while a version of it is live: the site's published state (an event
 * without a site answers 404, which is not live), the Versions screen's confirmation, then the
 * published state read again, which takes the action away.
 */
function TakeSiteOffline({ eventId }: { eventId: string }) {
  const t = useT();
  const { org } = useOrg();
  const [confirming, setConfirming] = useState(false);
  const status = useQuery(siteStatusQuery(org.id, eventId));
  const unpublish = useWrite({
    run: () => api.site.unpublish({ event: eventId }),
    done: t(UNPUBLISH.done),
    invalidates: [siteKeys.status(org.id)],
    // On the page, where it stays: a toast alone is gone before it is read.
    failure: "inline",
  });
  if (status.data?.from == null) return null;
  return (
    <div className="flex basis-full flex-col items-center gap-2 pt-4">
      <Button variant="outline" onClick={() => setConfirming(true)}>
        <WifiOff aria-hidden="true" />
        {t(UNPUBLISH.action)}
      </Button>
      {unpublish.error ? (
        <Alert tone="danger" className="max-w-md text-start">
          {errorMessage(t, unpublish.error)}
        </Alert>
      ) : null}
      <UnpublishDialog
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={async () => {
          await unpublish.attempt();
        }}
      />
    </div>
  );
}
