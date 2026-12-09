/** An edition's ticketing: its catalog, codes, orders, reports and check-in. */
import { createRoute, redirect } from "@tanstack/react-router";
import { page } from "./route-pages.ts";
import { editionRoute } from "./root-routes.tsx";

// Ticketing, under `tickets/`: an edition's catalog.
const TicketTypesScreen = page(() => import("../tickets/types.tsx"), "TicketTypesScreen");
const TicketTypeScreen = page(() => import("../tickets/types.tsx"), "TicketTypeScreen");
const PoolsScreen = page(() => import("../tickets/pools.tsx"), "PoolsScreen");
const PriceListsScreen = page(() => import("../tickets/price-lists.tsx"), "PriceListsScreen");
const PriceListScreen = page(() => import("../tickets/price-lists.tsx"), "PriceListScreen");
const TicketSettingsScreen = page(() => import("../tickets/settings.tsx"), "TicketSettingsScreen");
const CodesScreen = page(() => import("../tickets/codes.tsx"), "CodesScreen");
const CodeScreen = page(() => import("../tickets/codes.tsx"), "CodeScreen");
const CodesReportScreen = page(() => import("../tickets/codes.tsx"), "CodesReportScreen");
const OrdersScreen = page(() => import("../tickets/orders.tsx"), "OrdersScreen");
const OrderScreen = page(() => import("../tickets/order.tsx"), "OrderScreen");
const NewOrderScreen = page(() => import("../tickets/new-order.tsx"), "NewOrderScreen");
const TicketReportsScreen = page(() => import("../tickets/reports.tsx"), "ReportsScreen");
const CheckInListsScreen = page(() => import("../tickets/checkin.tsx"), "CheckInListsScreen");
const CheckInListScreen = page(() => import("../tickets/checkin-list.tsx"), "CheckInListScreen");
const CheckInDevicesScreen = page(
  () => import("../tickets/checkin-devices.tsx"),
  "CheckInDevicesScreen",
);
const CheckInDuplicatesScreen = page(
  () => import("../tickets/checkin-duplicates.tsx"),
  "CheckInDuplicatesScreen",
);

// The edition's ticket catalog: its types (with its pools as a tab), price lists and settings.
const ticketsIndexRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets",
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/o/$org/e/$event/ed/$edition/tickets/types", params, replace: true });
  },
});
const ticketTypesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/types",
  component: TicketTypesScreen,
});
const ticketTypeRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/types/$type",
  component: function TicketType() {
    const { type } = ticketTypeRoute.useParams();
    return <TicketTypeScreen key={type} typeId={type} />;
  },
});
const ticketPoolsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/pools",
  component: PoolsScreen,
});
const priceListsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/price-lists",
  component: PriceListsScreen,
});
const priceListRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/price-lists/$list",
  component: function PriceList() {
    const { list } = priceListRoute.useParams();
    return <PriceListScreen key={list} listId={list} />;
  },
});
const ticketSettingsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/settings",
  component: TicketSettingsScreen,
});
// The edition's codes, with their use by tag as a tab.
const codesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/codes",
  component: CodesScreen,
});
const codesReportRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/codes/report",
  component: CodesReportScreen,
});
const codeRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/codes/$code",
  component: function Code() {
    const { code } = codeRoute.useParams();
    return <CodeScreen key={code} codeId={code} />;
  },
});
// The edition's orders: the list narrowed by its address (`tickets/orders.tsx`), an order made by
// staff, and one order.
const ordersRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/orders",
  validateSearch: (s: Record<string, unknown>) => {
    const keep = ["q", "state", "session", "type", "from", "to", "test"];
    return Object.fromEntries(
      keep.flatMap((k) => (typeof s[k] === "string" && s[k] !== "" ? [[k, s[k]]] : [])),
    ) as Record<string, string | undefined>;
  },
  component: OrdersScreen,
});
const newOrderRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/orders/new",
  component: NewOrderScreen,
});
const orderRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/orders/$order",
  component: function Order() {
    const { order } = orderRoute.useParams();
    return <OrderScreen key={order} orderId={order} />;
  },
});
const ticketReportsRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/reports",
  component: TicketReportsScreen,
});
// Check-in: the edition's lists and one list, with the devices and the duplicate report as tabs.
const checkInRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/checkin",
  component: CheckInListsScreen,
});
const checkInListRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/checkin/lists/$list",
  component: function CheckInList() {
    const { list } = checkInListRoute.useParams();
    return <CheckInListScreen key={list} listId={list} />;
  },
});
const checkInDevicesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/checkin/devices",
  component: CheckInDevicesScreen,
});
const checkInDuplicatesRoute = createRoute({
  getParentRoute: () => editionRoute,
  path: "/tickets/checkin/duplicates",
  component: CheckInDuplicatesScreen,
});

export const ticketsRoutes = [
  ticketsIndexRoute,
  ticketTypesRoute,
  ticketTypeRoute,
  ticketPoolsRoute,
  priceListsRoute,
  priceListRoute,
  ticketSettingsRoute,
  codesRoute,
  codesReportRoute,
  codeRoute,
  ordersRoute,
  newOrderRoute,
  orderRoute,
  ticketReportsRoute,
  checkInRoute,
  checkInListRoute,
  checkInDevicesRoute,
  checkInDuplicatesRoute,
] as const;
