/** The organization's pages, in the shell without an event. */
import { createRoute } from "@tanstack/react-router";
import { EventFormPage, page } from "./route-pages.ts";
import { orgShellRoute } from "./root-routes.tsx";

const EventsPage = page(() => import("./events.tsx"), "EventsPage");
const JobsPage = page(() => import("./jobs.tsx"), "JobsPage");
const MembersPage = page(() => import("./members.tsx"), "MembersPage");
const AuditLogPage = page(() => import("../audit/audit.tsx"), "AuditLogPage");
const GoToEntityPage = page(() => import("../audit/go.tsx"), "GoToEntityPage");
const McpPage = page(() => import("./mcp.tsx"), "McpPage");
const UsagePage = page(() => import("./usage.tsx"), "UsagePage");
const MailPage = page(() => import("./mail.tsx"), "MailPage");
// The organization's payment accounts, under `tickets/`.
const PaymentAccountsScreen = page(
  () => import("../tickets/accounts.tsx"),
  "PaymentAccountsScreen",
);
const PaymentAccountScreen = page(() => import("../tickets/accounts.tsx"), "PaymentAccountScreen");
const BuildAgentsPage = page(() => import("./build-agents.tsx"), "BuildAgentsPage");

const orgIndexRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/",
  component: EventsPage,
});
const newEventRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/events/new",
  component: () => <EventFormPage />,
});
const membersRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/members",
  component: MembersPage,
});
const jobsRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/jobs",
  component: JobsPage,
});
const auditRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/audit",
  validateSearch: (s: Record<string, unknown>) => ({
    entityType: typeof s.entityType === "string" ? s.entityType : undefined,
    entityId: typeof s.entityId === "string" ? s.entityId : undefined,
  }),
  component: function AuditLog() {
    const search = auditRoute.useSearch();
    return <AuditLogPage initial={search} />;
  },
});
const mcpRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/mcp",
  component: McpPage,
});
const usageRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/usage",
  component: UsagePage,
});
const mailRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/mail",
  component: MailPage,
});
const paymentAccountsRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/payment-accounts",
  component: PaymentAccountsScreen,
});
const paymentAccountRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/payment-accounts/$account",
  component: function PaymentAccount() {
    const { account } = paymentAccountRoute.useParams();
    return <PaymentAccountScreen key={account} accountId={account} />;
  },
});
const buildAgentsRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/build-agents",
  component: BuildAgentsPage,
});
/** Opens an entity's page from its type and id (links of the audit log). */
const goRoute = createRoute({
  getParentRoute: () => orgShellRoute,
  path: "/go/$type/$id",
  component: function Go() {
    const { type, id } = goRoute.useParams();
    return <GoToEntityPage key={`${type}:${id}`} type={type} id={id} />;
  },
});

export const orgRoutes = [
  orgIndexRoute,
  newEventRoute,
  membersRoute,
  jobsRoute,
  auditRoute,
  mcpRoute,
  usageRoute,
  mailRoute,
  paymentAccountsRoute,
  paymentAccountRoute,
  buildAgentsRoute,
  goRoute,
] as const;
