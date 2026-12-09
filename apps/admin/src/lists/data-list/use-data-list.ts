/**
 * Everything a list holds and does: its search, filters and sort (kept in the address), its items,
 * the selection and the writes. The components beside this file draw it.
 */
import { useEffect, useState } from "react";
import type { Resource } from "../../content/resources.ts";
import { SEARCH_DEBOUNCE_MS } from "../debounce.ts";
import type { ListView } from "../list-search.ts";
import type { Bulk, DataListProps } from "./types.ts";
import { useAddressSync, useListAddress } from "./use-list-address.ts";
import { useListActions } from "./use-list-actions.ts";
import { useListItems } from "./use-list-items.ts";
import { useBarRoom, useSelection } from "./use-selection.ts";

export function useDataList(props: DataListProps) {
  const address = useListAddress(props);
  const { initial } = address;
  const [query, setQuery] = useState(initial.query);
  // What is searched for: the text typed, once typing pauses.
  const [search, setSearch] = useState(initial.query.trim());
  const [status, setStatus] = useState(initial.status);
  const [tag, setTag] = useState(initial.tag);
  const [sortKey, setSortKey] = useState(initial.sortKey);
  const [desc, setDesc] = useState(initial.desc);
  const [deleted, setDeleted] = useState(initial.deleted);
  const [extra, setExtra] = useState<Record<string, string>>(initial.extra);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => {
    const id = setTimeout(() => setSearch(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);

  const view: ListView = { query: search, status, tag, sortKey, desc, deleted, extra };
  useAddressSync(address, view, (inAddress) => {
    setQuery(inAddress.query);
    setSearch(inAddress.query.trim());
    setStatus(inAddress.status);
    setTag(inAddress.tag);
    setSortKey(inAddress.sortKey);
    setDesc(inAddress.desc);
    setDeleted(inAddress.deleted);
    setExtra(inAddress.extra);
    setSelected(new Set());
  });
  const [bulk, setBulk] = useState<Bulk | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [reordering, setReordering] = useState<Resource[] | null>(null);

  // A tag the event does not have (a stale address) filters nothing.
  const activeTag = props.tags?.some((x) => x.id === tag) ? tag : "";
  const items = useListItems(props, view, activeTag);

  // Only rows on screen are ever selected: a filter that hides a row takes it out of the selection.
  useEffect(() => setSelected(new Set()), [status, activeTag, extra]);
  const selection = useSelection(props, items.shown, selected, setSelected);
  const hasFilters =
    query.trim() !== "" || status !== "" || activeTag !== "" || Object.values(extra).some(Boolean);
  const clearFilters = () => {
    setQuery("");
    setSearch("");
    setStatus("");
    setTag("");
    setExtra({});
    setSelected(new Set());
  };
  const showDeleted = (on: boolean) => {
    setDeleted(on);
    setSelected(new Set());
  };
  const barShown = selection.picked.length > 0;
  const room = useBarRoom(barShown);
  const actions = useListActions(props, {
    picked: selection.picked,
    refresh: items.refresh,
    setSelected,
    setReordering,
  });

  return {
    ...items,
    ...selection,
    ...room,
    ...actions,
    query,
    setQuery,
    search,
    status,
    setStatus,
    activeTag,
    setTag,
    sortKey,
    setSortKey,
    desc,
    setDesc,
    deleted,
    extra,
    setExtra,
    selected,
    setSelected,
    hasFilters,
    clearFilters,
    showDeleted,
    barShown,
    bulk,
    setBulk,
    scheduling,
    setScheduling,
    reordering,
    setReordering,
  };
}

export type ListState = ReturnType<typeof useDataList>;
