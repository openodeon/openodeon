import { useEffect, useRef, useState } from "react";

/**
 * The size of an element, followed as it changes: `box` goes on the element; the size is zero until
 * it is measured, and stays so where there is no `ResizeObserver`.
 */
export function useBoxSize() {
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { box, size };
}
