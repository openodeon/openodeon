/**
 * A link as a QR code, drawn as inline SVG so it stays crisp at any size, and as a file to download
 * (`qrFile`): SVG for print, PNG for anything that takes only pictures.
 * The encoder is `lean-qr` (its nano build and its SVG path), loaded with this module only when a
 * dialog shows a code, so the admin's other chunks do not carry it.
 *
 * Dark modules on a white tile with the four-module quiet zone the standard asks for, in both
 * admin themes: phone cameras read dark-on-light, and an inverted code fails on many of them.
 */
import { correction, generate } from "lean-qr/nano";
import { toSvgPath } from "lean-qr/extras/svg";
import { useMemo } from "react";

/** The standard's quiet zone, in modules. */
const QUIET = 4;

function encode(value: string) {
  // M survives a glare or a smudge on a laptop screen; the link still fits a small version.
  const c = generate(value, { minCorrectionLevel: correction.M });
  return { size: c.size, path: toSvgPath(c) };
}

/** The pixels of a module in the PNG file: a 1,000-pixel code or so, enough for an A4 poster. */
const PNG_MODULE = 24;

/** The code of `value` as an SVG or a PNG file. */
export async function qrFile(value: string, type: "svg" | "png"): Promise<Blob> {
  const code = encode(value);
  const box = code.size + QUIET * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-QUIET} ${-QUIET} ${box} ${box}" width="${box * PNG_MODULE}" height="${box * PNG_MODULE}" shape-rendering="crispEdges"><rect x="${-QUIET}" y="${-QUIET}" width="${box}" height="${box}" fill="#ffffff"/><path d="${code.path}" fill="#000000"/></svg>`;
  const file = new Blob([svg], { type: "image/svg+xml" });
  if (type === "svg") return file;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = box * PNG_MODULE;
    const g = canvas.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("png"))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function QrCode({
  value,
  label,
  testId = "go-qr",
}: {
  value: string;
  label: string;
  testId?: string;
}) {
  const code = useMemo(() => encode(value), [value]);
  const box = code.size + QUIET * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`${-QUIET} ${-QUIET} ${box} ${box}`}
      shapeRendering="crispEdges"
      className="block aspect-square w-full bg-white"
      data-testid={testId}
    >
      <rect x={-QUIET} y={-QUIET} width={box} height={box} fill="#ffffff" />
      <path d={code.path} fill="#000000" />
    </svg>
  );
}
