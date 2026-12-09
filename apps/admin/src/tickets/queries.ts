/**
 * The keys and queries of ticketing: an edition's ticket types, pools, price lists, settings,
 * sessions' sales and codes, its orders and reports, its check-in, and the organization's payment
 * accounts with their credentials. The catalog's
 * lists and items are under the content keys, by the resource's name, so a write refreshes them
 * with the content's conventions; the lookups that name types, price lists and payment accounts
 * in pickers are the content's (`content/context.tsx`).
 */
import type {
  AllocationResource,
  CheckInListResource,
  PaymentAccountResource,
  PriceListResource,
  SessionTicketsResource,
  TicketSettingsResource,
  TicketTypeResource,
} from "@openodeon/sdk";
import { queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";
import { listAll } from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";
import type { Page } from "../content/resources.ts";

type ListFn = (p: Record<string, unknown>) => Promise<Page>;
const all = <T>(list: unknown, params: Record<string, unknown>) =>
  listAll(list as ListFn, params) as unknown as Promise<T[]>;

export const ticketKeys = {
  /** Every list of ticket types; an edition's. */
  typeLists: (orgId: string) => contentKeys.list(orgId, "ticket-types"),
  types: (orgId: string, editionId: string) => contentKeys.list(orgId, "ticket-types", editionId),
  /** An edition's types, every one in order, for prices and pickers. */
  allTypes: (orgId: string, editionId: string) =>
    contentKeys.allOf(orgId, "ticket-types", editionId),
  type: (orgId: string, id: string | null) => contentKeys.item(orgId, "ticket-types", id),
  /** Every list of pools: an edition's own, and each session's. */
  poolLists: (orgId: string) => contentKeys.list(orgId, "allocations"),
  editionPools: (orgId: string, editionId: string) =>
    contentKeys.list(orgId, "allocations", editionId, "edition"),
  sessionPools: (orgId: string, editionId: string, sessionId: string) =>
    contentKeys.list(orgId, "allocations", editionId, "session", sessionId),
  priceListLists: (orgId: string) => contentKeys.list(orgId, "price-lists"),
  priceLists: (orgId: string, editionId: string) =>
    contentKeys.allOf(orgId, "price-lists", editionId),
  priceList: (orgId: string, id: string | null) => contentKeys.item(orgId, "price-lists", id),
  /** The edition's ticket settings: one item or none. */
  settings: (orgId: string, editionId: string) =>
    contentKeys.list(orgId, "ticket-settings", editionId),
  /** Every session's sales. */
  sessionTicketLists: (orgId: string) => contentKeys.list(orgId, "session-tickets"),
  /** One session's sales: one item or none. */
  sessionTickets: (orgId: string, editionId: string, sessionId: string) =>
    contentKeys.list(orgId, "session-tickets", editionId, sessionId),
  /** The sessions that name a price list, for what deleting it would refuse. */
  sessionsOfPriceList: (orgId: string, editionId: string, priceListId: string) =>
    contentKeys.list(orgId, "session-tickets", editionId, "price-list", priceListId),
  paymentAccounts: (orgId: string) => contentKeys.list(orgId, "payment-accounts"),
  paymentAccount: (orgId: string, id: string | null) =>
    contentKeys.item(orgId, "payment-accounts", id),
  credentials: (orgId: string, id: string) =>
    contentKeys.item(orgId, "payment-accounts", id, "credentials"),
  /** Every list of codes; an edition's. */
  codeLists: (orgId: string) => contentKeys.list(orgId, "codes"),
  codes: (orgId: string, editionId: string) => contentKeys.list(orgId, "codes", editionId),
  code: (orgId: string, id: string | null) => contentKeys.item(orgId, "codes", id),
  /** The codes' use by tag, which the tags of the list's filter come from too. */
  codeReport: (orgId: string, editionId: string) =>
    contentKeys.list(orgId, "codes", editionId, "report"),
  /** The edition's test checkout address. */
  testCheckout: (orgId: string, editionId: string) =>
    [orgId, "tickets", "test-checkout", editionId] as const,
};

/**
 * Orders are not content: their own root under the organization. Every write to an order makes
 * all of it stale, the lists, the order and the reports, which read the same rows.
 */
export const orderKeys = {
  all: (orgId: string) => [orgId, "orders"] as const,
  lists: (orgId: string) => [orgId, "orders", "list"] as const,
  list: (orgId: string, params: Record<string, unknown>) =>
    [orgId, "orders", "list", params] as const,
  order: (orgId: string, id: string) => [orgId, "orders", "one", id] as const,
  report: (orgId: string, editionId: string) => [orgId, "orders", "report", editionId] as const,
  /** How many addresses a mail to a session's buyers would go to. */
  mailHolders: (orgId: string, sessionId: string) =>
    [orgId, "orders", "mail-holders", sessionId] as const,
};

/**
 * Check-in is not content either: lists, devices and scans under their own root, so a scan or an
 * undo makes the counts, the scans and the duplicate report stale at once.
 */
export const checkInKeys = {
  all: (orgId: string) => [orgId, "checkin"] as const,
  /** The edition's lists: the records and the windows in force. */
  lists: (orgId: string, editionId: string) => [orgId, "checkin", "lists", editionId] as const,
  overview: (orgId: string, editionId: string) =>
    [orgId, "checkin", "lists", editionId, "overview"] as const,
  list: (orgId: string, id: string) => [orgId, "checkin", "list", id] as const,
  counts: (orgId: string, id: string) => [orgId, "checkin", "counts", id] as const,
  /** Tickets found on a list to check in by hand. */
  search: (orgId: string, id: string, params: Record<string, string>) =>
    [orgId, "checkin", "search", id, params] as const,
  scans: (orgId: string, editionId: string, params: Record<string, string>) =>
    [orgId, "checkin", "scans", editionId, params] as const,
  devices: (orgId: string, editionId: string) => [orgId, "checkin", "devices", editionId] as const,
  invites: (orgId: string, editionId: string) => [orgId, "checkin", "invites", editionId] as const,
  duplicates: (orgId: string, editionId: string, list: string) =>
    [orgId, "checkin", "duplicates", editionId, list] as const,
  signingKeys: (orgId: string, editionId: string) =>
    [orgId, "checkin", "signing-keys", editionId] as const,
};

/** The edition's live lists as staff write them. */
export const checkInListsQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: checkInKeys.lists(orgId, editionId),
    queryFn: () => all<CheckInListResource>(api.checkinLists.list, { edition: editionId }),
  });

/** The edition's live lists as scanners hold them, each with the window in force. */
export const checkInOverviewQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: checkInKeys.overview(orgId, editionId),
    queryFn: () => api.checkin.overview({ edition: editionId }),
  });

export const checkInListQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: checkInKeys.list(orgId, id),
    queryFn: () => api.checkinLists.get(id),
  });

export const checkInCountsQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: checkInKeys.counts(orgId, id),
    queryFn: () => api.checkin.counts(id),
  });

export const checkInDevicesQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: checkInKeys.devices(orgId, editionId),
    queryFn: () => api.checkin.devices({ edition: editionId }),
  });

/** The edition's invites no phone used yet. */
export const checkInInvitesQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: checkInKeys.invites(orgId, editionId),
    queryFn: () => api.checkin.invites({ edition: editionId }),
  });

export const signingKeysQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: checkInKeys.signingKeys(orgId, editionId),
    queryFn: () => api.editions.signingKeys(editionId),
  });

export const allTypesQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: ticketKeys.allTypes(orgId, editionId),
    queryFn: () =>
      all<TicketTypeResource>(api.ticketTypes.list, { edition: editionId, sort: "position" }),
  });

export const typeQuery = (orgId: string, id: string | null) =>
  queryOptions({
    queryKey: ticketKeys.type(orgId, id),
    queryFn: () => api.ticketTypes.get(id!),
    enabled: id !== null,
  });

export const editionPoolsQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: ticketKeys.editionPools(orgId, editionId),
    queryFn: () =>
      all<AllocationResource>(api.allocations.list, { edition: editionId, scope: "edition" }),
  });

export const sessionPoolsQuery = (orgId: string, editionId: string, sessionId: string) =>
  queryOptions({
    queryKey: ticketKeys.sessionPools(orgId, editionId, sessionId),
    queryFn: () => all<AllocationResource>(api.allocations.list, { session: sessionId }),
  });

export const priceListsQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: ticketKeys.priceLists(orgId, editionId),
    queryFn: () => all<PriceListResource>(api.priceLists.list, { edition: editionId }),
  });

export const priceListQuery = (orgId: string, id: string | null) =>
  queryOptions({
    queryKey: ticketKeys.priceList(orgId, id),
    queryFn: () => api.priceLists.get(id!),
    enabled: id !== null,
  });

/** The edition's ticket settings, or null before they are made. */
export const settingsQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: ticketKeys.settings(orgId, editionId),
    queryFn: async () =>
      ((await api.ticketSettings.list({ edition: editionId, limit: 1 })).items[0] ??
        null) as TicketSettingsResource | null,
  });

/** A session's sales, or null while it sells no tickets here. */
export const sessionTicketsQuery = (orgId: string, editionId: string, sessionId: string) =>
  queryOptions({
    queryKey: ticketKeys.sessionTickets(orgId, editionId, sessionId),
    queryFn: async () =>
      ((await api.sessionTickets.list({ session: sessionId, limit: 1 })).items[0] ??
        null) as SessionTicketsResource | null,
  });

/** How many sessions name a price list (the first page's count is enough to say "in use"). */
export const sessionsOfPriceListQuery = (orgId: string, editionId: string, priceListId: string) =>
  queryOptions({
    queryKey: ticketKeys.sessionsOfPriceList(orgId, editionId, priceListId),
    queryFn: () =>
      all<SessionTicketsResource>(api.sessionTickets.list, {
        edition: editionId,
        priceList: priceListId,
      }),
  });

export const paymentAccountsQuery = (orgId: string) =>
  queryOptions({
    queryKey: ticketKeys.paymentAccounts(orgId),
    queryFn: () => all<PaymentAccountResource>(api.paymentAccounts.list, { sort: "name" }),
  });

export const paymentAccountQuery = (orgId: string, id: string | null) =>
  queryOptions({
    queryKey: ticketKeys.paymentAccount(orgId, id),
    queryFn: () => api.paymentAccounts.get(id!),
    enabled: id !== null,
  });

export const credentialsQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: ticketKeys.credentials(orgId, id),
    queryFn: () => api.paymentAccounts.credentials(id),
  });

export const codeQuery = (orgId: string, id: string | null) =>
  queryOptions({
    queryKey: ticketKeys.code(orgId, id),
    queryFn: () => api.codes.get(id!),
    enabled: id !== null,
  });

export const codeReportQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: ticketKeys.codeReport(orgId, editionId),
    queryFn: () => api.codes.report({ edition: editionId }),
  });

export const testCheckoutQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: ticketKeys.testCheckout(orgId, editionId),
    queryFn: () => api.editions.testCheckout(editionId),
  });

export const orderQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: orderKeys.order(orgId, id),
    queryFn: () => api.orders.get(id),
  });

export const salesReportQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: orderKeys.report(orgId, editionId),
    queryFn: () => api.orders.report({ edition: editionId }),
  });
