import { Toaster, TooltipProvider } from "@openodeon/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { Me } from "@openodeon/sdk";
import { useState, type ReactNode } from "react";
import type { Member, Organization } from "../src/api/auth.ts";
import { OrgProvider } from "../src/auth/session.tsx";
import { EventProvider, type EventContextValue } from "../src/content/context.tsx";
import { I18nProvider } from "../src/i18n/i18n.tsx";
import { TranslatedUiStrings } from "../src/i18n/ui-strings.tsx";

export const org: Organization = { id: "org1", name: "Test Org", slug: "test" };
export const event = {
  id: "00000000-0000-4000-8000-000000000001",
  orgId: "org1",
  name: { en: "Fest" },
  slug: "fest",
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
  resolvedEditionId: "00000000-0000-4000-8000-000000000002",
  products: { site: true, app: true, tickets: true },
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
} as const;
export const edition = {
  id: "00000000-0000-4000-8000-000000000002",
  eventId: event.id,
  name: { en: "2027" },
  startsOn: "2027-07-09",
  endsOn: "2027-07-11",
  timeZone: "Europe/Paris",
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
} as const;

export const eventCtx: EventContextValue = {
  event: event as never,
  edition: edition as never,
  editions: [edition as never],
  currentEdition: edition as never,
  locales: ["en", "fr"],
  defaultLocale: "en",
  timeZone: "Europe/Paris",
};

/** A venue: one edition, without dates, named like the event. */
export const venueCtx: EventContextValue = (() => {
  const { startsOn: _s, endsOn: _e, ...dateless } = edition;
  const venueEdition = { ...dateless, name: event.name } as never;
  return {
    ...eventCtx,
    event: { ...event, perpetual: true } as never,
    edition: venueEdition,
    editions: [venueEdition],
    currentEdition: venueEdition,
  };
})();

/**
 * What GET /v1/me answers for each role, for tests. The matrix itself is in
 * `packages/core/src/access/permissions.ts`.
 */
const ALL: Me["permissions"] = [
  "content:read",
  "content:write",
  "content:publish",
  "media:write",
  "translations:write",
  "import:run",
  "site:write",
  "site:publish",
  "forms:read",
  "forms:write",
  "audit:read",
  "members:manage",
  "settings:manage",
  "credentials:manage",
  "app:write",
  "app:publish",
  "push:write",
  "push:send",
  "builds:write",
  "builds:start",
  "insights:read",
  "trash:purge",
  "tickets:write",
  "codes:write",
  "orders:read",
  "orders:write",
  "orders:issue",
  "orders:refund",
  "checkin:scan",
];
/** What the sales role holds: content to read, and every ticketing permission. */
const SALES: Me["permissions"] = [
  "content:read",
  "tickets:write",
  "codes:write",
  "orders:read",
  "orders:write",
  "orders:issue",
  "orders:refund",
  "checkin:scan",
];
export const ROLE_MATRIX: Me["roles"] = [
  { role: "owner", permissions: ALL },
  { role: "admin", permissions: ALL },
  { role: "editor", permissions: [...ALL.slice(0, 10), "insights:read"] },
  { role: "translator", permissions: ["content:read", "translations:write"] },
  { role: "viewer", permissions: ["content:read"] },
  { role: "sales", permissions: SALES },
];

export function meFor(
  role: string,
  {
    contactUrl = null,
    permissions,
  }: { contactUrl?: string | null; permissions?: Me["permissions"] } = {},
): Me {
  return {
    user: { id: "u1", name: "a", email: "a@b.test", adminLocale: null },
    organization: { id: org.id, name: org.name, slug: org.slug },
    role,
    scopes: null,
    permissions: permissions ??
      ROLE_MATRIX.find((r) => r.role === role)?.permissions ?? ["content:read"],
    roles: ROLE_MATRIX,
    instance: {
      mapTiles: false,
      mail: true,
      products: { contactUrl },
      replay: null,
      source: { release: "0.1.0", url: "https://github.com/openodeon/openodeon/tree/v0.1.0" },
    },
    instanceAdmin: false,
  };
}

/** Answers the admin's API calls from a table of path prefixes. */
export function mockFetch(routes: Record<string, unknown>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const path = new URL(url).pathname;
    const hit = Object.entries(routes).find(([p]) => path.startsWith(p));
    return new Response(JSON.stringify(hit ? hit[1] : { items: [], nextCursor: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
}

export function renderInApp(
  ui: ReactNode,
  // `router`: under a router, at "/" or at the address given (`"/?q=coffee"`). `contactUrl`: the
  // install's address for getting a product or more events (`me.instance.products`).
  // `permissions`: in place of the role's, for a token's narrower grants.
  {
    role = "owner",
    router = false,
    contactUrl = null,
    permissions,
    ctx = eventCtx,
  }: {
    role?: string;
    router?: boolean | string;
    contactUrl?: string | null;
    permissions?: Me["permissions"];
    /** The event and edition the screen is in. */
    ctx?: EventContextValue;
  } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const member: Member = {
    id: "m1",
    organizationId: org.id,
    userId: "u1",
    role,
    createdAt: "2027-01-01T00:00:00Z",
    user: { id: "u1", email: "a@b.test", name: "a" },
  };
  return render(
    <I18nProvider locale="en">
      <TranslatedUiStrings>
        <QueryClientProvider client={qc}>
          <Toaster>
            <TooltipProvider>
              <OrgProvider
                org={org}
                member={member}
                me={meFor(role, { contactUrl, ...(permissions ? { permissions } : {}) })}
                session={{
                  user: member.user,
                  session: { id: "s", activeOrganizationId: org.id, expiresAt: "" },
                }}
              >
                <EventProvider value={ctx}>
                  {router ? <InRouter at={router === true ? "/" : router}>{ui}</InRouter> : ui}
                </EventProvider>
              </OrgProvider>
            </TooltipProvider>
          </Toaster>
        </QueryClientProvider>
      </TranslatedUiStrings>
    </I18nProvider>,
  );
}

/** The address of the last render under a router (`router`), as the browser would show it. */
export const address = {
  href: "/",
  /** The browser's Back, in the router of the last render. */
  back: () => {},
};

/** Renders under a router, for components with links and for what they keep in the address. */
function InRouter({ at, children }: { at: string; children: ReactNode }) {
  const [router] = useState(() => {
    const created = createRouter({
      routeTree: createRootRoute({ component: () => <>{children}</> }),
      history: createMemoryHistory({ initialEntries: [at] }),
    });
    address.href = at;
    address.back = () => created.history.back();
    created.subscribe("onResolved", ({ toLocation }) => (address.href = toLocation.href));
    return created;
  });
  return <RouterProvider router={router} />;
}
