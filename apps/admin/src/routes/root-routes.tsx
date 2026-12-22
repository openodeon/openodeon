/**
 * The routes every screen is under: the root, signing in, the list of organizations, and the
 * layouts of an organization, an event and an edition, which the areas' routes hang from.
 */
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  notFound,
  Outlet,
  redirect,
  useParams,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { auth } from "../api/auth.ts";
import {
  authKeys,
  memberQuery,
  meQuery,
  organizationsQuery,
  sessionQuery,
} from "../auth/queries.ts";
import { OrgProvider, useOrg } from "../auth/session.tsx";
import { currentEdition, eventLocales, EventProvider, isVenue } from "../content/context.tsx";
import { VenueWords } from "../i18n/venue.tsx";
import { ActivityWords } from "../activities/words.tsx";
import { browserTimeZone } from "../forms/time.ts";
import { Shell } from "../shell/layout.tsx";
import { record } from "../shell/replay.ts";
import { ErrorState } from "../shell/page.tsx";
import { editionsQuery, eventsQuery } from "../content/queries.ts";
import { NotFoundPage } from "./not-found.tsx";
import { OrgsPage } from "./orgs.tsx";
import { SignInPage } from "./sign-in.tsx";
import { RoutePending } from "./route-states.tsx";

interface RouterContext {
  queryClient: QueryClient;
}

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFoundPage,
});

async function requireSession(ctx: RouterContext, href: string) {
  const session = await ctx.queryClient.fetchQuery(sessionQuery);
  if (!session) throw redirect({ to: "/sign-in", search: { next: href } });
  return session;
}

export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: (s: Record<string, unknown>) => ({
    next: typeof s.next === "string" ? s.next : undefined,
  }),
  // Someone already signed in has nothing to do here.
  beforeLoad: async ({ context, search }) => {
    const session = await context.queryClient.fetchQuery(sessionQuery).catch(() => null);
    if (!session) return;
    const next = search.next;
    throw redirect({ to: next && next.startsWith("/") && !next.startsWith("//") ? next : "/orgs" });
  },
  component: SignInPage,
});

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async ({ context, location }) => {
    await requireSession(context, location.href);
    throw redirect({ to: "/orgs" });
  },
});

export const orgsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orgs",
  beforeLoad: async ({ context, location }) => {
    await requireSession(context, location.href);
  },
  component: OrgsPage,
});

/**
 * An organization: makes it the session's active organization (Better Auth keeps one per session,
 * which /v1 reads), then reads the member's role.
 */
export const orgRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/o/$org",
  beforeLoad: async ({ context, params, location }) => {
    const qc = context.queryClient;
    const session = await requireSession(context, location.href);
    const orgs = await qc.fetchQuery(organizationsQuery);
    const org = orgs.find((o) => o.slug === params.org);
    if (!org) throw notFound();
    if (session.session.activeOrganizationId !== org.id) {
      await auth.setActive(org.slug);
      // Nothing cached from another organization may show in this one.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== authKeys.all[0] });
      await qc.invalidateQueries({ queryKey: authKeys.session });
    }
    const [member, me, fresh] = await Promise.all([
      qc.fetchQuery(memberQuery(org.id)),
      // The caller's permissions in this organization, from the server.
      qc.fetchQuery(meQuery(org.id)),
      qc.fetchQuery(sessionQuery),
    ]);
    return { org, member, session: fresh ?? session, me };
  },
  component: function OrgLayout() {
    const { org, member, session, me } = orgRoute.useRouteContext();
    useEffect(() => record(me), [me]);
    return (
      <OrgProvider org={org} member={member} session={session} me={me}>
        <Outlet />
      </OrgProvider>
    );
  },
});

/** Organization pages without an event in the URL. */
export const orgShellRoute = createRoute({
  getParentRoute: () => orgRoute,
  id: "org-shell",
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});

/** An event, by slug, with its editions; the edition in the URL when there is one. */
function EventLayout() {
  const { org } = useOrg();
  const params = useParams({ strict: false }) as { event: string; edition?: string };
  const events = useQuery(eventsQuery(org.id));
  const event = events.data?.find((e) => e.slug === params.event);
  const editions = useQuery(editionsQuery(org.id, event?.id ?? ""));
  const loading = events.isLoading || (event && editions.isLoading);
  const error = events.error ?? editions.error;
  const edition = params.edition
    ? (editions.data ?? []).find((e) => e.id === params.edition)
    : undefined;
  let body;
  if (loading) body = <RoutePending />;
  else if (error) body = <ErrorState error={error} retry={() => void events.refetch()} />;
  else if (!event || (params.edition && !edition)) body = <NotFoundPage />;
  if (body || !event) {
    return <Shell>{body}</Shell>;
  }
  const locales = eventLocales(event);
  const current = currentEdition(event, editions.data ?? []);
  return (
    <EventProvider
      value={{
        event,
        edition: edition ?? null,
        editions: editions.data ?? [],
        currentEdition: current,
        locales,
        defaultLocale: event.locales.defaultLocale,
        timeZone: (edition ?? current)?.timeZone ?? browserTimeZone(),
      }}
    >
      <VenueWords venue={isVenue(event)}>
        <ActivityWords event={event} locales={locales}>
          <Shell>
            <Outlet />
          </Shell>
        </ActivityWords>
      </VenueWords>
    </EventProvider>
  );
}

export const eventRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/e/$event",
  component: EventLayout,
});

export const editionRoute = createRoute({
  getParentRoute: () => eventRoute,
  path: "/ed/$edition",
  component: Outlet,
});
