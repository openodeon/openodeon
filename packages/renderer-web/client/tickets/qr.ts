/**
 * A ticket's QR code as SVG: black modules on an opaque white square with a quiet zone of four
 * modules all round, whatever the page's theme, so a scanner reads it in a dark theme too. The
 * secret is Base45, which `lean-qr` encodes in alphanumeric mode at error correction L (version 5
 * for a ticket), as the confirmation mail does.
 */
import { correction, generate } from "lean-qr";

const SVG = "http://www.w3.org/2000/svg";
/** Modules of white round the code. */
export const QUIET_ZONE = 4;

/** The path of the dark modules, one run of a row per rectangle, in module units. */
export function qrPath(text: string): { size: number; d: string } {
  const code = generate(text, { minCorrectionLevel: correction.L });
  let d = "";
  for (let y = 0; y < code.size; y++) {
    let x = 0;
    while (x < code.size) {
      if (!code.get(x, y)) {
        x++;
        continue;
      }
      const from = x;
      while (x < code.size && code.get(x, y)) x++;
      d += `M${from + QUIET_ZONE} ${y + QUIET_ZONE}h${x - from}v1h${from - x}z`;
    }
  }
  return { size: code.size + 2 * QUIET_ZONE, d };
}

/** The code as an `svg` element named by `label`. */
export function qrSvg(doc: Document, text: string, label: string): SVGSVGElement {
  const { size, d } = qrPath(text);
  const svg = doc.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.setAttribute("shape-rendering", "crispEdges");
  const ground = doc.createElementNS(SVG, "rect");
  ground.setAttribute("width", String(size));
  ground.setAttribute("height", String(size));
  ground.setAttribute("fill", "#fff");
  const modules = doc.createElementNS(SVG, "path");
  modules.setAttribute("d", d);
  modules.setAttribute("fill", "#000");
  svg.append(ground, modules);
  return svg;
}
