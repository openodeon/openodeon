/** The rows picked for the selection bar, and the room the list leaves for that bar. */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Resource } from "../../content/resources.ts";
import type { DataListProps } from "./types.ts";

export function useSelection(
  props: DataListProps,
  shown: Resource[],
  selected: Set<string>,
  setSelected: Dispatch<SetStateAction<Set<string>>>,
) {
  const { hasStatus, canWrite, canPublish } = props;
  const deletable = props.deletable ?? true;
  const picked = useMemo(() => shown.filter((i) => selected.has(i.id)), [shown, selected]);
  const mayDelete = (item: Resource) => canWrite && deletable && (props.mayDelete?.(item) ?? true);
  /** A row is picked for what the bar can do with it: publish, unpublish or delete. */
  const selectable = (item: Resource) =>
    Boolean(props.selectionActions) || (hasStatus && canPublish) || mayDelete(item);
  const pickable = shown.filter(selectable);
  const allSelected = pickable.length > 0 && pickable.every((i) => selected.has(i.id));
  /** The row whose box was last ticked or unticked: a shift-click selects from there. */
  const anchor = useRef<string | null>(null);
  const pick = (id: string, e: ChangeEvent<HTMLInputElement>) => {
    // A checkbox changes on a click, so the event behind the change says whether shift was held.
    const shift = (e.nativeEvent as Partial<globalThis.MouseEvent>).shiftKey === true;
    const at = shown.findIndex((i) => i.id === id);
    const from = shift && anchor.current ? shown.findIndex((i) => i.id === anchor.current) : -1;
    const range =
      from < 0
        ? [id]
        : shown
            .slice(Math.min(from, at), Math.max(from, at) + 1)
            .filter(selectable)
            .map((i) => i.id);
    // The rows in between take the state the clicked one takes.
    const on = e.target.checked;
    setSelected((s) => {
      const n = new Set(s);
      for (const r of range) {
        if (on) n.add(r);
        else n.delete(r);
      }
      return n;
    });
    anchor.current = id;
  };
  return { picked, mayDelete, selectable, pickable, allSelected, pick };
}

// The floating selection bar covers the end of the page: the list leaves room for it.
export function useBarRoom(barShown: boolean) {
  const bar = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(0);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!barShown || !el) return setBarHeight(0);
    const measure = () => setBarHeight(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [barShown]);
  return { bar, barHeight };
}
