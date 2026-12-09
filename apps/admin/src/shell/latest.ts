import { useInsertionEffect, useRef, type RefObject } from "react";

/**
 * A ref that holds `value` as of the last render on screen, for a callback that outlives a render
 * (a controller made once, a toast, a listener) to read what is current. Written when the render
 * commits, before any layout effect runs, so one that React started and dropped leaves no trace;
 * not to be read while rendering.
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useInsertionEffect(() => {
    ref.current = value;
  });
  return ref;
}
