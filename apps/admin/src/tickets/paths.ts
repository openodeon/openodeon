/**
 * The addresses of the ticketing screens: an edition's catalog, codes, orders, reports and check-in
 * under `tickets/`, and the organization's payment accounts.
 */
import { useOrg } from "../auth/session.tsx";
import { useBasePath } from "../routes/content.tsx";

export interface TicketPaths {
  types: string;
  type: (id: string) => string;
  /** The edition's pools: a tab of the types. */
  pools: string;
  priceLists: string;
  priceList: (id: string) => string;
  settings: string;
  codes: string;
  code: (id: string) => string;
  /** How the codes were used, by tag: a tab of the codes. */
  codesReport: string;
  orders: string;
  order: (id: string) => string;
  /** An order staff make (comp, guest, box office). */
  newOrder: string;
  reports: string;
  /** Check-in: the lists, with the devices and the duplicate report as tabs. */
  checkIn: string;
  checkInList: (id: string) => string;
  devices: string;
  duplicates: string;
}

export function ticketPaths(edition: string): TicketPaths {
  return {
    types: `${edition}/tickets/types`,
    type: (id) => `${edition}/tickets/types/${id}`,
    pools: `${edition}/tickets/pools`,
    priceLists: `${edition}/tickets/price-lists`,
    priceList: (id) => `${edition}/tickets/price-lists/${id}`,
    settings: `${edition}/tickets/settings`,
    codes: `${edition}/tickets/codes`,
    code: (id) => `${edition}/tickets/codes/${id}`,
    codesReport: `${edition}/tickets/codes/report`,
    orders: `${edition}/tickets/orders`,
    order: (id) => `${edition}/tickets/orders/${id}`,
    newOrder: `${edition}/tickets/orders/new`,
    reports: `${edition}/tickets/reports`,
    checkIn: `${edition}/tickets/checkin`,
    checkInList: (id) => `${edition}/tickets/checkin/lists/${id}`,
    devices: `${edition}/tickets/checkin/devices`,
    duplicates: `${edition}/tickets/checkin/duplicates`,
  };
}

export function useTicketPaths(): TicketPaths {
  return ticketPaths(useBasePath());
}

export interface AccountPaths {
  accounts: string;
  account: (id: string) => string;
}

export function accountPaths(orgSlug: string): AccountPaths {
  return {
    accounts: `/o/${orgSlug}/payment-accounts`,
    account: (id) => `/o/${orgSlug}/payment-accounts/${id}`,
  };
}

export function useAccountPaths(): AccountPaths {
  return accountPaths(useOrg().org.slug);
}
