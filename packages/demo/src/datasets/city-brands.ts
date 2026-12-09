/**
 * The made-up brands of South by Sou'wester's partners, by partner: a mark drawn by hand in a
 * square of 100, in the brand's colour (`currentColor`) and white, and how its name is set.
 */
import type { DBrand } from "../types.ts";

export const BRANDS: Record<string, DBrand> = {
  // A pint with its head running over, and the water of the name in the glass.
  "slackwater-brewing": {
    color: "#0f5e5a",
    tint: "#e4f1ed",
    type: "caps",
    wordmark: ["Slackwater", "brewing"],
    line: { en: "Brewed between the tides" },
    mark:
      `<path d="M27 24h46l-7 66H34z" fill="currentColor"/>` +
      `<path d="M22 28a9 9 0 017-13 11 11 0 0119-5 10 10 0 0118 3 8 8 0 0112 9 7 7 0 01-1 10v14a5 5 0 01-10 0V32H24z" fill="#e9b949"/>` +
      `<path d="M33 58q5.5-6 11 0t11 0 11 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M35 72q5-5 10 0t10 0 10 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".6"/>`,
  },
  // A mooring bollard with a line made fast round it, in a coin.
  "longshore-credit-union": {
    color: "#1f4d2e",
    tint: "#e8f1e6",
    type: "serif",
    wordmark: ["Longshore", "credit union"],
    line: { en: "Owned by the people who bank here" },
    mark:
      `<circle cx="50" cy="50" r="40" fill="currentColor"/>` +
      `<path d="M30 30c0-6 9-9 20-9s20 3 20 9c0 5-5 8-9 9l3 27H36l3-27c-4-1-9-4-9-9z" fill="#fff"/>` +
      `<rect x="26" y="66" width="48" height="8" rx="2" fill="#fff"/>` +
      `<path d="M36 46c8 4 20 4 28 0M35 55c9 4 21 4 30 0" fill="none" stroke="#e9b949" stroke-width="4.5" stroke-linecap="round"/>` +
      `<path d="M64 46c8 2 14 8 16 16" fill="none" stroke="#e9b949" stroke-width="4.5" stroke-linecap="round"/>`,
  },
  // A sound wave that rises like a swell: seven bars.
  "atlantic-sound-fund": {
    color: "#3730a3",
    tint: "#ecebfa",
    type: "sans",
    line: { en: "Public money for new music" },
    mark:
      `<g stroke="currentColor" stroke-width="8" stroke-linecap="round">` +
      `<path d="M14 46v14M26 36v34M38 24v52M50 12v76M62 30v46M74 42v28M86 50v10"/></g>` +
      `<path d="M10 90q10-8 20 0t20 0 20 0 20 0" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity=".45"/>`,
  },
  // A record whose centre hole lets one ray of light through.
  "pinhole-records": {
    color: "#18181b",
    type: "caps",
    wordmark: ["Pinhole", "records"],
    mark:
      `<circle cx="42" cy="50" r="34" fill="currentColor"/>` +
      `<circle cx="42" cy="50" r="24" fill="none" stroke="#fff" stroke-width="1.5" opacity=".5"/>` +
      `<circle cx="42" cy="50" r="17" fill="none" stroke="#fff" stroke-width="1.5" opacity=".5"/>` +
      `<path d="M42 50l54-20v40z" fill="#f5c542"/>` +
      `<circle cx="42" cy="50" r="10" fill="#f5c542"/><circle cx="42" cy="50" r="2.5" fill="currentColor"/>`,
  },
  // A tour: five stops along a shore, the last one a pin.
  "longshore-booking": {
    color: "#c2410c",
    type: "italic",
    wordmark: ["Longshore", "booking"],
    mark:
      `<path d="M12 78c14-2 16-18 28-20s14 10 26 4 6-22 12-30" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 9"/>` +
      `<circle cx="12" cy="78" r="6" fill="currentColor"/><circle cx="40" cy="58" r="6" fill="currentColor"/><circle cx="64" cy="63" r="6" fill="currentColor"/>` +
      `<path d="M78 8c-10 0-17 7-17 16 0 12 17 26 17 26s17-14 17-26c0-9-7-16-17-16z" fill="currentColor"/>` +
      `<circle cx="78" cy="24" r="6" fill="#fff"/>`,
  },
  // A guitar amplifier: the speaker, the handle and three knobs.
  "backline-atlantic": {
    color: "#3f3f46",
    type: "caps",
    wordmark: ["Backline", "Atlantic"],
    mark:
      `<path d="M36 18v-4a4 4 0 014-4h20a4 4 0 014 4v4" fill="none" stroke="currentColor" stroke-width="5"/>` +
      `<rect x="12" y="18" width="76" height="70" rx="8" fill="currentColor"/>` +
      `<rect x="20" y="26" width="60" height="12" rx="3" fill="#fff"/>` +
      `<circle cx="30" cy="32" r="3.5" fill="#dc2626"/><circle cx="44" cy="32" r="3.5" fill="currentColor"/><circle cx="56" cy="32" r="3.5" fill="currentColor"/><circle cx="68" cy="32" r="3.5" fill="currentColor"/>` +
      `<circle cx="50" cy="62" r="19" fill="#fff"/><circle cx="50" cy="62" r="12" fill="currentColor"/><circle cx="50" cy="62" r="5" fill="#fff"/>`,
  },
  // A bicycle under a gull.
  "gullwing-bikeshare": {
    color: "#0369a1",
    type: "round",
    wordmark: ["gullwing", "bikeshare"],
    mark:
      `<g fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">` +
      `<circle cx="24" cy="74" r="15"/><circle cx="76" cy="74" r="15"/>` +
      `<path d="M24 74l14-24h26l12 24M38 50l14 24H24M52 74l12-24M33 46h10M64 50l-2-7h8" stroke-width="5"/>` +
      `<path d="M22 22q16-16 28 2 12-18 28-2" stroke-width="5"/></g>`,
  },
  // A kite whose tail is a waveform.
  "kite-room-mastering": {
    color: "#6d28d9",
    type: "light",
    wordmark: ["kite room", "mastering"],
    mark:
      `<path d="M62 6l26 28-26 36-26-36z" fill="currentColor"/>` +
      `<path d="M62 6v64M36 34h52" stroke="#fff" stroke-width="2.5"/>` +
      `<path d="M62 70c-4 6-10 2-12 8s-8 2-10 8-8 2-10 8-8 0-14 2" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>`,
  },
  // A saltbox house: the short roof in front, the long one behind, a lit window.
  "saltbox-hostel": {
    color: "#9f1239",
    type: "serif",
    wordmark: ["Saltbox", "hostel"],
    mark:
      `<path d="M10 86V58l52-40 24 22v46z" fill="currentColor"/>` +
      `<rect x="66" y="14" width="9" height="20" fill="currentColor"/>` +
      `<rect x="56" y="62" width="14" height="24" fill="#fff"/>` +
      `<rect x="26" y="62" width="14" height="12" fill="#f5c542"/>` +
      `<rect x="56" y="42" width="14" height="10" fill="#fff"/>` +
      `<path d="M4 88h92" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>`,
  },
  // A mast that broadcasts through bands of fog.
  "fog-radio": {
    color: "#0e7490",
    type: "sans",
    wordmark: ["fog radio", "93.1 FM"],
    mark:
      `<path d="M50 26L36 90h28z" fill="currentColor"/>` +
      `<circle cx="50" cy="22" r="7" fill="currentColor"/>` +
      `<g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round">` +
      `<path d="M34 10a20 20 0 000 24M66 10a20 20 0 010 24"/>` +
      `<path d="M22 2a34 34 0 000 40M78 2a34 34 0 010 40" opacity=".5"/></g>` +
      `<g stroke="#fff" stroke-width="5"><path d="M30 56h40M30 70h40"/></g>` +
      `<g stroke="currentColor" stroke-width="5" stroke-linecap="round" opacity=".45"><path d="M10 56h20M70 56h20M16 70h14M70 70h14"/></g>`,
  },
  // A compass needle that points north, on a page.
  "northend-dispatch": {
    color: "#1c1917",
    type: "serif",
    wordmark: ["The Northend", "Dispatch"],
    mark:
      `<rect x="12" y="12" width="76" height="76" fill="currentColor"/>` +
      `<path d="M50 20l14 30H36z" fill="#ef4444"/><path d="M50 80L36 50h28z" fill="#fff"/>` +
      `<circle cx="50" cy="50" r="4" fill="currentColor"/>` +
      `<path d="M20 24h10M20 76h10M70 24h10M70 76h10" stroke="#fff" stroke-width="3"/>`,
  },
  // A postcard: the stamp, the postmark and the lines of an address.
  "second-postcard": {
    color: "#b45309",
    type: "italic",
    wordmark: ["Second Postcard", "PR"],
    mark:
      `<rect x="8" y="24" width="84" height="56" rx="4" fill="currentColor" transform="rotate(-6 50 52)"/>` +
      `<g transform="rotate(-6 50 52)">` +
      `<rect x="68" y="31" width="17" height="20" fill="#fff"/><circle cx="76.5" cy="41" r="5" fill="currentColor"/>` +
      `<path d="M50 32v40" stroke="#fff" stroke-width="2" opacity=".7"/>` +
      `<path d="M57 60h28M57 68h20" stroke="#fff" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M16 40h26M16 49h22M16 58h26" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/></g>`,
  },
  // Feedback: a signal that goes round and comes back louder.
  "feedback-quarterly": {
    color: "#be185d",
    type: "caps",
    wordmark: ["Feedback", "quarterly"],
    mark:
      `<g fill="none" stroke="currentColor" stroke-linecap="round">` +
      `<path d="M50 50m-6 0a6 6 0 1012 0 12 12 0 10-24 0 18 18 0 1036 0" stroke-width="5"/>` +
      `<path d="M68 50a18 18 0 10-36 0 26 26 0 1052 0 34 34 0 10-68 0" stroke-width="7"/></g>` +
      `<path d="M8 50l8 12 8-12z" fill="currentColor"/>`,
  },
};
