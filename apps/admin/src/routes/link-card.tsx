/** What the overview's and the events list's cards share: a card that is a link, and its chevron. */
import { cn } from "@openodeon/ui";
import { ChevronRight } from "lucide-react";

/** A card or a row that is a link as a whole: hover, a visible focus ring, a chevron that nudges. */
export const LINK_CARD = cn(
  "group flex items-center gap-3 rounded-lg border bg-surface p-4 text-surface-foreground",
  "transition-colors hover:border-foreground motion-reduce:transition-none",
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
);

/**
 * The chevron at the end of a card that is a link: it points ahead and moves
 * 2px that way when the card is hovered or focused, unless motion is reduced.
 */
export function CardChevron({ className }: { className?: string }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 text-muted-foreground",
        "transition-transform motion-reduce:transition-none",
        "motion-safe:group-hover:translate-x-0.5",
        "motion-safe:group-focus-visible:translate-x-0.5",
        "motion-safe:group-has-[:focus-visible]:translate-x-0.5",
        className,
      )}
    />
  );
}
