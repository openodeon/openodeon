import {
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from "react";
import { cn } from "./cn.ts";

/**
 * A table whose column headers stay in view while the page scrolls under them. They stop under
 * whatever is stuck above the table, at `--sticky-top` (0 when nothing sets it): the app sets it
 * to the height of its top bar, a filter bar adds its own.
 *
 * A table wider than its box scrolls sideways inside it instead (narrow screens). A box that
 * scrolls is what its headers would stick to, so there they scroll away with the rows. The edge with
 * more behind it is shaded.
 */
export function Table({ className, ...props }: HTMLAttributes<HTMLTableElement>) {
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const b = box.current;
    const tb = table.current;
    if (!b || !tb || typeof ResizeObserver === "undefined") return;
    // Half a pixel of slack: both widths are rounded, and a fractional layout width must not
    // read as an overflow.
    const measure = () => setFits(tb.getBoundingClientRect().width <= b.clientWidth + 0.5);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    ro.observe(tb);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={box}
      className={cn(
        "w-full rounded-lg border bg-surface text-surface-foreground",
        // `clip` keeps the rounded corners without making the box a scroller.
        // A scroller is what the headers stick to, so the offset meant for the page would push
        // them down over the rows: there they stick at its own top, which is where they are.
        // What is cut off at an edge shows as a shade there (`ui-scroll-edges`, theme.css).
        fits ? "overflow-clip" : "ui-scroll-edges overflow-x-auto [--sticky-top:0px]",
      )}
    >
      <table
        ref={table}
        // Sora is drawn wide: rows are set a step under the page's text, so columns keep their room.
        className={cn("w-full caption-bottom border-collapse text-[0.8125rem]", className)}
        {...props}
      />
    </div>
  );
}
/**
 * The cells stick, not the row: a stuck row loses its collapsed border, so the line under the
 * headers is a shadow of the cells, and their background is opaque (the muted tint, on the surface).
 */
export function THead({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn(
        "text-muted-foreground [&_tr]:border-b-0",
        "[&_th]:sticky [&_th]:top-(--sticky-top,0px) [&_th]:z-1",
        "[&_th]:bg-[color-mix(in_oklab,var(--muted)_45%,var(--surface))] [&_th]:shadow-[inset_0_-1px_0_var(--border)]",
        className,
      )}
      {...props}
    />
  );
}
export function TBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}
export function Tr({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn("border-b transition-colors data-[selected=true]:bg-accent/70", className)}
      {...props}
    />
  );
}
export function Th({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      // The columns are named in the identity's label: small capitals set wide.
      className={cn(
        "h-10 px-3 text-start align-middle text-[0.6875rem] font-medium tracking-[0.08em] uppercase",
        className,
      )}
      {...props}
    />
  );
}
export function Td({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-3 py-2.5 align-middle", className)} {...props} />;
}
