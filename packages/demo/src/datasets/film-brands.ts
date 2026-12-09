/**
 * The made-up brands of Cannes-sur-Meuse's partners, by partner: a mark drawn by hand in a square
 * of 100, in the brand's colour (`currentColor`) and white, and how its name is set.
 */
import type { DBrand } from "../types.ts";

const WAVE = (y: number, color = "currentColor", opacity = 1) =>
  `<path d="M14 ${y}q9-8 18 0t18 0 18 0 18 0" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" opacity="${opacity}"/>`;

export const BRANDS: Record<string, DBrand> = {
  // A town's shield: a bridge of three arches over the river.
  "ville-des-quais": {
    color: "#1f4e79",
    tint: "#e7eef6",
    type: "caps",
    line: { fr: "Une ville qui vit au bord de l'eau", en: "A city that lives by the water" },
    mark:
      `<path d="M14 10h72v42c0 20-14 32-36 40-22-8-36-20-36-40z" fill="currentColor"/>` +
      `<path d="M22 28h56v24H68a7 7 0 00-14 0h-8a7 7 0 00-14 0H22z" fill="#fff"/>` +
      `<path d="M26 64q6-6 12 0t12 0 12 0 12 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M36 76q5-5 9.5 0t9.5 0 9 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".7"/>`,
  },
  // A film frame, with the river running through it.
  "fonds-meuse-image": {
    color: "#0e7c7b",
    tint: "#e4f3f1",
    type: "sans",
    line: { fr: "Les films d'ici naissent ici", en: "Where local films get made" },
    mark:
      `<rect x="10" y="16" width="80" height="68" rx="8" fill="currentColor"/>` +
      `<g fill="#fff"><rect x="16" y="23" width="8" height="8" rx="2"/><rect x="16" y="38" width="8" height="8" rx="2"/><rect x="16" y="54" width="8" height="8" rx="2"/><rect x="16" y="69" width="8" height="8" rx="2"/>` +
      `<rect x="76" y="23" width="8" height="8" rx="2"/><rect x="76" y="38" width="8" height="8" rx="2"/><rect x="76" y="54" width="8" height="8" rx="2"/><rect x="76" y="69" width="8" height="8" rx="2"/>` +
      `<rect x="30" y="24" width="40" height="52" rx="3"/></g>` +
      `<path d="M30 58q5-7 10 0t10 0 10 0 10 0v15a3 3 0 01-3 3H33a3 3 0 01-3-3z" fill="currentColor" opacity=".85"/>` +
      `<circle cx="58" cy="38" r="6" fill="#f2b632"/>`,
  },
  // A house whose roof shelters a speech bubble.
  "maison-francophonie": {
    color: "#7b2d8e",
    tint: "#f3e9f6",
    type: "serif",
    wordmark: ["La Maison", "de la Francophonie"],
    line: {
      fr: "Une langue, cent façons de la filmer",
      en: "One language, a hundred ways to film it",
    },
    mark:
      `<path d="M50 8l42 34h-10v46H18V42H8z" fill="currentColor"/>` +
      `<path d="M32 44h36a6 6 0 016 6v16a6 6 0 01-6 6H50l-10 10v-10h-8a6 6 0 01-6-6V50a6 6 0 016-6z" fill="#fff"/>` +
      `<g fill="currentColor"><circle cx="40" cy="58" r="3.5"/><circle cx="50" cy="58" r="3.5"/><circle cx="60" cy="58" r="3.5"/></g>`,
  },
  // A lens, and the beam of light it throws.
  "lumen-lab": {
    color: "#d97706",
    type: "light",
    wordmark: ["lumen lab"],
    mark:
      `<path d="M38 50L92 22v56z" fill="currentColor" opacity=".3"/>` +
      `<circle cx="34" cy="50" r="26" fill="currentColor"/>` +
      `<circle cx="34" cy="50" r="15" fill="#fff"/>` +
      `<circle cx="34" cy="50" r="8" fill="currentColor"/>` +
      `<circle cx="30" cy="46" r="2.5" fill="#fff"/>`,
  },
  // Two rivers that meet and go on as one.
  "banque-du-confluent": {
    color: "#14532d",
    type: "serif",
    wordmark: ["Banque du Confluent"],
    mark:
      `<circle cx="50" cy="50" r="40" fill="currentColor"/>` +
      `<path d="M28 24c0 16 22 18 22 34M72 24c0 16-22 18-22 34" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/>` +
      `<path d="M50 56v24" stroke="#fff" stroke-width="11" stroke-linecap="round"/>`,
  },
  // A mooring bollard on the quay, on air.
  "quai-radio": {
    color: "#c2410c",
    type: "sans",
    wordmark: ["quai radio"],
    mark:
      `<path d="M36 46h28v6h-5v22h9v10H32V74h9V52h-5z" fill="currentColor"/>` +
      `<rect x="34" y="38" width="32" height="10" rx="5" fill="currentColor"/>` +
      `<path d="M10 84h80" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>` +
      `<g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round">` +
      `<path d="M38 28a13 13 0 0124 0"/><path d="M27 23a25 25 0 0146 0" opacity=".65"/><path d="M16 18a37 37 0 0168 0" opacity=".35"/></g>`,
  },
  // A paper boat folded from the day's paper.
  "gazette-mosane": {
    color: "#18181b",
    type: "serif",
    wordmark: ["La Gazette", "mosane"],
    mark:
      `<path d="M50 12l22 44H28z" fill="currentColor"/>` +
      `<path d="M50 12v44" stroke="#fff" stroke-width="2"/>` +
      `<path d="M36 44h9M34 50h11M55 38h6M55 44h9M55 50h11" stroke="#fff" stroke-width="2.5"/>` +
      `<path d="M10 56h80L74 78H26z" fill="currentColor"/>` +
      `<path d="M28 56l22 22 22-22" fill="none" stroke="#fff" stroke-width="2"/>` +
      WAVE(90, "#b91c1c"),
  },
  // A room key, its bow a ship's wheel.
  "hotel-des-bateliers": {
    color: "#7c2d12",
    type: "italic",
    wordmark: ["Les Bateliers", "hôtel"],
    mark:
      `<g stroke="currentColor" stroke-width="5" stroke-linecap="round"><path d="M50 6v52M24 32h52M31.6 13.6l36.8 36.8M68.4 13.6L31.6 50.4"/></g>` +
      `<circle cx="50" cy="32" r="18" fill="#fff" stroke="currentColor" stroke-width="7"/>` +
      `<circle cx="50" cy="32" r="5" fill="currentColor"/>` +
      `<path d="M46 52h8v42h-8z" fill="currentColor"/><path d="M54 70h14v8H54zM54 84h10v8H54z" fill="currentColor"/>`,
  },
  // Sable is sand: an hourglass that runs on beer.
  "brasserie-sable": {
    color: "#b45309",
    type: "caps",
    wordmark: ["Sable", "brasserie"],
    mark:
      `<path d="M24 10h52M24 90h52" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>` +
      `<path d="M30 14h40c0 20-14 26-14 36s14 16 14 36H30c0-20 14-26 14-36S30 34 30 14z" fill="#fff" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/>` +
      `<path d="M36 28h28c-3 9-9 13-11 18h-6c-2-5-8-9-11-18z" fill="#f2b632"/>` +
      `<path d="M35 22h30v6H35z" fill="currentColor" opacity=".25"/>` +
      `<path d="M50 48v22" stroke="#f2b632" stroke-width="3"/>` +
      `<path d="M34 84c2-10 9-15 16-15s14 5 16 15z" fill="#f2b632"/>`,
  },
  // A track running west, to the horizon.
  "rail-ouest": {
    color: "#1d4ed8",
    type: "italic",
    wordmark: ["Rail Ouest"],
    mark:
      `<circle cx="50" cy="50" r="42" fill="currentColor"/>` +
      `<path d="M30 86L46 26M70 86L54 26" stroke="#fff" stroke-width="5" stroke-linecap="round"/>` +
      `<path d="M27 74h46M32 60h36M37 47h26M41 36h18" stroke="#fff" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M26 20h48" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".6"/>`,
  },
  // The perron, the column on its steps that stands for Liège, cast in chocolate.
  "chocolaterie-perron": {
    color: "#5b3a29",
    type: "serif",
    wordmark: ["Perron", "chocolaterie"],
    mark:
      `<path d="M14 90h72V80H14zM24 80h52V70H24zM34 70h32V60H34z" fill="currentColor"/>` +
      `<path d="M44 60h12V32H44zM38 32h24v-7H38z" fill="currentColor"/>` +
      `<path d="M50 4c8 5 10 10 10 14a10 10 0 01-20 0c0-4 2-9 10-14z" fill="currentColor"/>` +
      `<path d="M30 75h8M62 75h8M20 85h8M72 85h8M46 85h8" stroke="#fff" stroke-width="2" opacity=".6"/>`,
  },
};
