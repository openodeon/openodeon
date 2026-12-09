/** How the editor's panes are laid out, from the width it has. */
import { useEffect, useState } from "react";

/** Below this width the panes become tabs; from the second, three columns. */
const LAYOUT = { columnFrom: 760, threeFrom: 1180 } as const;
export type Layout = "tabs" | "column" | "three";

export function useLayout(el: HTMLElement | null): Layout {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  if (width === null) return "three";
  return width < LAYOUT.columnFrom ? "tabs" : width < LAYOUT.threeFrom ? "column" : "three";
}
