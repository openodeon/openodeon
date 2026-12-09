/**
 * A list and its address: what the address says the list shows, and the two ways they follow each
 * other (`../list-search.ts` reads and writes the parameters).
 */
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  listSearchKey,
  readListSearch,
  writeListSearch,
  type ListSearch,
  type ListShape,
  type ListView,
} from "../list-search.ts";
import type { DataListProps } from "./types.ts";

/**
 * The search, filters and sort of each list, kept while the admin is open, as their parameters.
 * The address is what a list shows; this serves the links that name a list without parameters
 * (an item's "back" link, the navigation), so that coming back finds the list as it was left.
 * The deleted items are not kept: a list never opens on them unless its address says so.
 */
const views = new Map<string, ListSearch>();
/** Forgets every list's search, filters and sort (on sign-out, and between tests). */
export const forgetListViews = () => views.clear();

/** What the address says of this list, and the view the list opens with. */
export function useListAddress(props: DataListProps) {
  const viewKey = JSON.stringify(props.queryKey);
  const shape: ListShape = {
    sorts: props.sorts,
    newestFirst: props.newestFirst,
    hasStatus: props.hasStatus,
    filters: props.filters ?? [],
  };
  // The address's path and parameters, read together: while the next page loads the address is
  // already that page's, and its parameters say nothing of this list.
  const location = useLocation();
  const [home] = useState(location.pathname);
  const here = location.pathname === home;
  const inAddress = readListSearch(location.search as Record<string, unknown>, shape);
  const addressKey = listSearchKey(writeListSearch(inAddress, shape));
  // An address without parameters opens the list as it was left, if it was open before.
  const [initial] = useState(() =>
    addressKey === "{}" ? readListSearch(views.get(viewKey) ?? {}, shape) : inAddress,
  );
  return { viewKey, shape, here, inAddress, addressKey, initial };
}

type ListAddress = ReturnType<typeof useListAddress>;

/**
 * Keeps the list and its address the same: `show` takes what a changed address says, and a
 * changed `view` is written to the address.
 */
export function useAddressSync(
  { viewKey, shape, here, inAddress, addressKey }: ListAddress,
  view: ListView,
  show: (inAddress: ListView) => void,
) {
  const navigate = useNavigate();
  const wanted = writeListSearch(view, shape);
  const wantedKey = listSearchKey(wanted);
  /** The address's parameters as last looked at, and as the list last put or found them. */
  const seen = useRef(addressKey);
  const known = useRef(addressKey);
  // The address changed under the list (a link to the same list, an edited address): show it.
  // Our own change coming back is not news.
  const onAddress = useEffectEvent(() => {
    if (!here || addressKey === seen.current) return;
    seen.current = addressKey;
    if (addressKey === known.current) return;
    known.current = addressKey;
    show(inAddress);
  });
  useEffect(() => onAddress(), [here, addressKey]);
  // The list changed: say so in the address, in place (no history entry per filter or keystroke;
  // the search is the debounced one) and without moving the page.
  const toAddress = useEffectEvent(() => {
    if (!here) return;
    views.set(viewKey, { ...wanted, deleted: undefined });
    if (wantedKey === known.current) return;
    known.current = wantedKey;
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, ...wanted }),
      replace: true,
      resetScroll: false,
    } as never);
  });
  useEffect(() => toAddress(), [here, viewKey, wantedKey]);
}
