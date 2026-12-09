/**
 * Moving a session with the pointer, and drawing a new one's time in the week view. A mouse or a
 * pen drags; a touch scrolls the page as usual, and a session's own page changes its times from
 * the keyboard or a phone. A drag starts once the pointer has moved a few pixels, so a click still
 * opens the session, and the click that ends a drag opens nothing. Escape drops it.
 *
 * Where it lands is read from the element under the pointer: `data-cal-day` names the day, and an
 * element with `data-cal-timed` is a span of a day's time, from `data-cal-from` minutes into the day
 * for `data-cal-span` minutes, where the height within it gives the quarter hour.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Resource } from "../content/resources.ts";
import { snap, SNAP_MINUTES } from "./model.ts";

/** A day, and in the week view the minutes into it the session would start at. */
export interface DropTarget {
  day: string;
  minutes?: number;
}

export interface DragState {
  item: Resource;
  /** The pointer, in the viewport. */
  x: number;
  y: number;
  /** Where in the dragged element the pointer took it, from its top-left corner. */
  grabX: number;
  grabY: number;
  width: number;
  target: DropTarget | null;
}

/** How far the pointer moves before a press becomes a drag, in CSS pixels. */
const THRESHOLD = 4;
/** How close to the edge of a scrolled time grid the pointer scrolls it, in CSS pixels. */
const EDGE = 40;

const isDrag = (e: { button: number; pointerType: string }) =>
  e.button === 0 && e.pointerType !== "touch";

/** Swallows the click that the end of a drag would send to whatever is under the pointer. */
function swallowNextClick() {
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
}

/** Starts a pointer gesture: calls `move` with each position once past the threshold, then `end`. */
function track(
  e: ReactPointerEvent,
  move: (x: number, y: number) => void,
  end: (dropped: boolean) => void,
) {
  const [sx, sy] = [e.clientX, e.clientY];
  let moving = false;
  const body = document.body.style;
  const onMove = (ev: PointerEvent) => {
    if (!moving && Math.hypot(ev.clientX - sx, ev.clientY - sy) < THRESHOLD) return;
    if (!moving) body.userSelect = "none";
    moving = true;
    move(ev.clientX, ev.clientY);
  };
  const finish = (dropped: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    body.removeProperty("user-select");
    if (moving) swallowNextClick();
    end(dropped && moving);
  };
  const onUp = () => finish(true);
  const onCancel = () => finish(false);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    finish(false);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
}

/** The minutes into its day at height `y` of a span of a day's time, on the snap step. */
export function minutesIn(cell: HTMLElement, y: number): number {
  const from = Number(cell.dataset.calFrom ?? 0);
  const span = Number(cell.dataset.calSpan ?? 60);
  const r = cell.getBoundingClientRect();
  const share = r.height > 0 ? Math.min(Math.max((y - r.top) / r.height, 0), 0.999) : 0;
  return snap(from + Math.floor((share * span) / SNAP_MINUTES) * SNAP_MINUTES);
}

/** The span of `day`'s time at height `y`, or the nearest one above or below it. */
function cellAt(day: string, y: number): HTMLElement | null {
  const cells = [
    ...document.querySelectorAll<HTMLElement>(`[data-cal-timed][data-cal-day="${day}"]`),
  ];
  let best: HTMLElement | null = null;
  let distance = Infinity;
  for (const c of cells) {
    const r = c.getBoundingClientRect();
    const d = y < r.top ? r.top - y : y >= r.bottom ? y - r.bottom + 1 : 0;
    if (d < distance) [best, distance] = [c, d];
  }
  return best;
}

/** Whether a press or a click landed on a span of time itself, not on a session or a button in it. */
const onEmpty = (target: EventTarget) => !(target as Element).closest("a, button");

/** Scrolls the time grid under the pointer when it nears the grid's top or bottom. */
function autoScroll(x: number, y: number) {
  const grid = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-cal-scroll]");
  if (!grid) return;
  const r = grid.getBoundingClientRect();
  if (y < r.top + EDGE) grid.scrollBy(0, -12);
  else if (y > r.bottom - EDGE) grid.scrollBy(0, 12);
}

/**
 * The drag of a session: `start` on its element's pointer down, `drag` while it moves (for the
 * preview), `onDrop` where it lands.
 */
export function useSessionDrag(onDrop: (item: Resource, target: DropTarget) => void) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const drop = useRef(onDrop);
  useEffect(() => {
    drop.current = onDrop;
  });
  const start = (e: ReactPointerEvent<HTMLElement>, item: Resource) => {
    if (!isDrag(e)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const grabX = e.clientX - r.left;
    const grabY = e.clientY - r.top;
    let state: DragState | null = null;
    const targetAt = (x: number, y: number): DropTarget | null => {
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-cal-day]");
      const day = hit?.dataset.calDay;
      if (!hit || !day) return null;
      if (hit.dataset.calTimed === undefined) return { day };
      return { day, minutes: minutesIn(hit, y) };
    };
    track(
      e,
      (x, y) => {
        autoScroll(x, y);
        state = {
          item,
          x,
          y,
          grabX,
          grabY,
          width: r.width,
          target: targetAt(x, y),
        };
        setDrag(state);
      },
      (dropped) => {
        setDrag(null);
        const target = (state as DragState | null)?.target;
        if (dropped && target) drop.current(item, target);
      },
    );
  };
  return { drag, start };
}

/** A new session's time being drawn in a day's column, in minutes into the day. */
export interface Drawing {
  day: string;
  from: number;
  to: number;
}

/**
 * Drawing a new session's time in the week view: press in an empty part of a day's hour, drag
 * down to its end, let go. A click without a drag gives a start alone.
 */
export function useDrawTime(onDrawn: (day: string, from: number, to: number | null) => void) {
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const start = (e: ReactPointerEvent<HTMLElement>, day: string) => {
    if (!isDrag(e) || !onEmpty(e.target)) return;
    const from = minutesIn(e.currentTarget, e.clientY);
    let to = from;
    track(
      e,
      (x, y) => {
        autoScroll(x, y);
        const cell = cellAt(day, y);
        const at = cell ? minutesIn(cell, y) : from;
        to = Math.max(from + SNAP_MINUTES, Math.min(at + SNAP_MINUTES, 24 * 60));
        setDrawing({ day, from, to });
      },
      (dropped) => {
        setDrawing(null);
        if (dropped) onDrawn(day, from, to);
      },
    );
  };
  /** A click on an empty part of a day's hour: a start alone. */
  const click = (
    e: { clientY: number; target: EventTarget; currentTarget: HTMLElement },
    day: string,
  ) => {
    if (!onEmpty(e.target)) return;
    onDrawn(day, minutesIn(e.currentTarget, e.clientY), null);
  };
  return { drawing, start, click };
}
