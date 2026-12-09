/**
 * The made-up brands of Chanclachella's partners, by partner: a mark drawn by hand in a square of
 * 100, in the brand's colour (`currentColor`) and white, and how its name is set.
 */
import type { DBrand } from "../types.ts";

const WAVE = (y: number, width = 5) =>
  `<path d="M14 ${y}q9-9 18 0t18 0 18 0 18 0" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round"/>`;

export const BRANDS: Record<string, DBrand> = {
  // A red lighthouse over a wave.
  "cervezas-faro-rojo": {
    color: "#c8102e",
    tint: "#fbeee6",
    type: "caps",
    wordmark: ["Faro Rojo", "cervezas"],
    line: { es: "La que se abre cuando cae el sol", en: "The one you open at sundown" },
    mark:
      `<path d="M41 80l4-44h10l4 44z" fill="currentColor"/>` +
      `<path d="M44.2 52h11.6l.7 8h-13z" fill="#fff"/><path d="M43 68h14l.5 6h-15z" fill="#fff"/>` +
      `<rect x="43" y="25" width="14" height="11" rx="1" fill="currentColor"/><rect x="47" y="28" width="6" height="6" fill="#fff"/>` +
      `<path d="M40 25h20l-10-11z" fill="currentColor"/>` +
      `<path d="M39 28L12 20v16zM61 28l27-8v16z" fill="currentColor" opacity=".28"/>` +
      WAVE(88),
  },
  // The sun over two lines of sea, in a coin.
  "caja-litoral": {
    color: "#12355b",
    tint: "#e8eef5",
    type: "serif",
    line: { es: "Tu banco de toda la costa", en: "Your bank, all along the coast" },
    mark:
      `<circle cx="50" cy="50" r="40" fill="currentColor"/>` +
      `<circle cx="50" cy="40" r="11" fill="#f2b632"/>` +
      `<path d="M20 58q7.5-7 15 0t15 0 15 0 15 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M28 70q5.5-5 11 0t11 0 11 0 11 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".7"/>`,
  },
  // Half a sun rising behind a solar panel.
  "energia-garbi-solar": {
    color: "#e98a15",
    tint: "#fdf3df",
    type: "sans",
    line: { es: "El festival suena con sol", en: "The festival runs on sunshine" },
    mark:
      `<path d="M26 56a24 24 0 0148 0z" fill="currentColor"/>` +
      `<g stroke="currentColor" stroke-width="5" stroke-linecap="round"><path d="M50 14v9M22 28l6 6M78 28l-6 6M10 52h8M82 52h8"/></g>` +
      `<path d="M22 60h56l8 26H14z" fill="#23303f"/>` +
      `<g stroke="#fff" stroke-width="2"><path d="M18.3 72h63.4M36 60l-4 26M50 60v26M64 60l4 26"/></g>`,
  },
  // A coach, seen from the side.
  "autocares-costa-ambar": {
    color: "#b4530a",
    type: "italic",
    wordmark: ["Costa Ámbar", "autocares"],
    mark:
      `<path d="M12 34a8 8 0 018-8h52c9 0 16 9 16 20v20a4 4 0 01-4 4H16a4 4 0 01-4-4z" fill="currentColor"/>` +
      `<path d="M20 34h14v14H20zM38 34h14v14H38zM56 34h14v14H56zM74 35c4 2 7 7 8 13h-8z" fill="#fff"/>` +
      `<circle cx="30" cy="70" r="9" fill="#fff"/><circle cx="30" cy="70" r="5" fill="currentColor"/>` +
      `<circle cx="70" cy="70" r="9" fill="#fff"/><circle cx="70" cy="70" r="5" fill="currentColor"/>` +
      `<path d="M12 58h76" stroke="#fff" stroke-width="2"/>`,
  },
  // A drop with a wave in it.
  "aguas-fontclara": {
    color: "#0b8fb3",
    type: "light",
    wordmark: ["fontclara"],
    mark:
      `<path d="M50 10C40 26 24 44 24 60a26 26 0 0052 0c0-16-16-34-26-50z" fill="currentColor"/>` +
      `<path d="M32 62q6-6 12 0t12 0 12 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M38 73q4-4 8 0t8 0 8 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/>`,
  },
  // A barraca: the steep thatched house of the Valencian fields.
  "horchateria-la-barraca": {
    color: "#3f7d4e",
    type: "serif",
    wordmark: ["La Barraca", "horchatería"],
    mark:
      `<path d="M50 16l30 68H20z" fill="currentColor"/>` +
      `<path d="M50 6v12M45 10h10" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M44 84V62a6 6 0 0112 0v22z" fill="#fff"/>` +
      `<rect x="45" y="40" width="10" height="10" fill="#fff"/>` +
      `<path d="M10 84h80" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>`,
  },
  // A bicycle.
  "bicis-ponent": {
    color: "#0f766e",
    type: "caps",
    mark:
      `<g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">` +
      `<circle cx="26" cy="62" r="16"/><circle cx="74" cy="62" r="16"/>` +
      `<path d="M26 62l14-26h24l10 26M40 36l12 26h-26M52 62l12-26M36 30h10M62 30l-2-6h8"/></g>`,
  },
  // A cone with one scoop.
  "helados-cala-blanca": {
    color: "#e2578a",
    type: "round",
    wordmark: ["Cala Blanca", "helados"],
    mark:
      `<path d="M34 50h32L50 92z" fill="#d9a05b"/>` +
      `<path d="M38 60l20 12M44 76l16-18M36 54l26 16" stroke="#fff" stroke-width="1.5" opacity=".7"/>` +
      `<circle cx="50" cy="36" r="22" fill="currentColor"/>` +
      `<path d="M30 46q5 8 10 2t10 2 10-2 10-2v6H30z" fill="currentColor"/>` +
      `<circle cx="42" cy="28" r="5" fill="#fff" opacity=".6"/>`,
  },
  // A fish under a pine.
  "cofradia-del-pinar": {
    color: "#1d5b79",
    type: "serif",
    wordmark: ["Cofradía del Pinar", "pescadores"],
    mark:
      `<path d="M14 58c12-16 34-18 50-6l16-10v32l-16-10c-16 12-38 10-50-6z" fill="currentColor"/>` +
      `<circle cx="30" cy="55" r="3.5" fill="#fff"/>` +
      `<path d="M44 48q6 10 0 20" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M50 8l12 14h-7l10 12H35l10-12h-7z" fill="currentColor" opacity=".55"/>`,
  },
  // Waves that are also a broadcast.
  "radio-marejada": {
    color: "#6d28d9",
    type: "sans",
    wordmark: ["radio marejada"],
    mark:
      `<circle cx="50" cy="50" r="40" fill="currentColor"/>` +
      `<circle cx="50" cy="50" r="6" fill="#fff"/>` +
      `<g fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round">` +
      `<path d="M36 36a20 20 0 000 28M64 36a20 20 0 010 28"/>` +
      `<path d="M26 27a33 33 0 000 46M74 27a33 33 0 010 46" opacity=".6"/></g>`,
  },
  // Four bars, the second and the fourth off the beat.
  "revista-contratiempo": {
    color: "#18181b",
    type: "italic",
    wordmark: ["Contratiempo"],
    mark:
      `<rect x="12" y="12" width="76" height="76" fill="currentColor"/>` +
      `<rect x="24" y="26" width="10" height="34" fill="#fff"/><rect x="38" y="40" width="10" height="34" fill="#ef4444"/>` +
      `<rect x="52" y="26" width="10" height="34" fill="#fff"/><rect x="66" y="40" width="10" height="34" fill="#ef4444"/>`,
  },
  // A screen with a horizon in it.
  "canal-litoral": {
    color: "#e4572e",
    type: "caps",
    mark:
      `<rect x="10" y="20" width="80" height="56" rx="12" fill="currentColor"/>` +
      `<path d="M42 36v24l22-12z" fill="#fff"/>` +
      `<path d="M34 86h32" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>`,
  },
  // A folded sheet with a line of shore.
  "diario-la-orilla": {
    color: "#27272a",
    type: "serif",
    wordmark: ["La Orilla", "diario"],
    mark:
      `<path d="M18 16h52l12 12v56H18z" fill="currentColor"/><path d="M70 16v12h12z" fill="#fff" opacity=".5"/>` +
      `<path d="M28 34h30M28 44h44M28 54h44" stroke="#fff" stroke-width="4"/>` +
      `<path d="M28 70q5.5-6 11 0t11 0 11 0 11 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`,
  },
};
