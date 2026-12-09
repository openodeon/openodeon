/**
 * The icons the app screen draws, as inline SVG in the current colour: stand-ins for the SF
 * Symbols the iPhone app uses, named after them. Stroked at the weight of a semibold symbol.
 * A block that needs another one draws it with `Svg`.
 */
import type { Child } from "hono/jsx";

/** Outlines on a 24 by 24 grid (Lucide's, ISC licence), by the SF Symbol they stand for. */
const PATHS = {
  // heart
  heart:
    "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z",
  // chevron.forward
  chevronForward: "m9 18 6-6-6-6",
  // chevron.down
  chevronDown: "m6 9 6 6 6-6",
  // arrow.forward
  arrowForward: "M5 12h14M12 5l7 7-7 7",
  // arrow.up.forward
  arrowUpForward: "M7 7h10v10M7 17 17 7",
  // envelope
  envelope:
    "M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM22 7l-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7",
  // phone
  phone:
    "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92Z",
  // magnifyingglass
  magnifyingglass: "M21 21l-4.34-4.34M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
  // play.fill
  play: "M6 3 20 12 6 21Z",
  // map
  map: "M14.1 5.55a2 2 0 0 0 1.8 0l3.65-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.8 0l-4.2-2.1a2 2 0 0 0-1.8 0l-3.65 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9L8.1 3.45a2 2 0 0 1 1.8 0ZM15 5.76v15M9 3.24v15",
  // mappin
  mappin:
    "M20 10c0 5-5.54 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.2 4 15 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  // calendar
  calendar:
    "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  // clock
  clock: "M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  // square.dashed
  squareDashed:
    "M5 3a2 2 0 0 0-2 2M19 3a2 2 0 0 1 2 2M21 19a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1M9 21h1M14 3h1M14 21h1M3 9v1M21 9v1M3 14v1M21 14v1",
  // list.bullet
  listBullet: "M3 6h.01M3 12h.01M3 18h.01M8 6h13M8 12h13M8 18h13",
  // square.grid.2x2 / calendar.day.timeline.left: a timetable's grid
  grid: "M3 3h7v7H3ZM14 3h7v7h-7ZM14 14h7v7h-7ZM3 14h7v7H3Z",
  // xmark
  xmark: "M18 6 6 18M6 6l12 12",
  // ticket
  ticket:
    "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2ZM13 5v2M13 17v2M13 11v2",
  // pin.fill
  pin: "M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z",
  // plus
  plus: "M5 12h14M12 5v14",
  // person.2
  person2:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  // photo
  photo:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM21 15l-3.09-3.09a2 2 0 0 0-2.82 0L6 21",
} as const;
export type IconName = keyof typeof PATHS;

/** An icon of this module's own outline, drawn in the current colour at `1em`. */
export function Svg({
  d,
  class: className,
  filled,
  children,
}: {
  d?: string;
  class?: string;
  /** Filled in the current colour, as a `.fill` symbol. */
  filled?: boolean;
  children?: Child;
}) {
  return (
    <svg
      class={["oa-icon", className].filter(Boolean).join(" ")}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {d ? <path d={d} /> : children}
    </svg>
  );
}

/** One of the named icons. Size it with `font-size` or `inline-size` on its class. */
export function Icon({
  name,
  class: className,
  filled,
}: {
  name: IconName;
  class?: string;
  filled?: boolean;
}) {
  return (
    <Svg
      d={PATHS[name]}
      {...(className ? { class: className } : {})}
      {...(filled ? { filled } : {})}
    />
  );
}
