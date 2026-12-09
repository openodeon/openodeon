/**
 * The type of a file, from its first bytes. The client's `Content-Type` is never trusted:
 * the library holds what these checks recognize and nothing else.
 */

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) =>
  b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** ISO BMFF brands of AVIF still images and sequences. */
const AVIF_BRANDS = new Set(["avif", "avis"]);

function isAvif(b: Uint8Array): boolean {
  // `....ftyp<major brand><minor version><compatible brands...>`
  if (b.length < 16 || !startsWith(b, ascii("ftyp"), 4)) return false;
  const size = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  const end = Math.min(size, b.length);
  const brand = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  if (AVIF_BRANDS.has(brand(8))) return true;
  for (let at = 16; at + 4 <= end; at += 4) if (AVIF_BRANDS.has(brand(at))) return true;
  return false;
}

/**
 * ISO BMFF brands of MP4 video a browser plays. QuickTime (`qt  `) and the HEIF image brands are
 * not among them: a `.mov` is refused, as nothing here could make it playable. The codec is not
 * read: an MP4 that holds HEVC passes and plays in few browsers, and nothing tells the uploader.
 */
const MP4_BRANDS = new Set([
  "isom",
  "iso2",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "M4V ",
]);

function isMp4(b: Uint8Array): boolean {
  if (b.length < 16 || !startsWith(b, ascii("ftyp"), 4)) return false;
  // The major brand decides: a file whose major brand is another container is that container.
  return MP4_BRANDS.has(String.fromCharCode(...b.subarray(8, 12)));
}

/** How far into a Matroska header the document type is looked for. */
const EBML_HEAD = 64;

/** A WebM file: the EBML magic, and `webm` as its document type (Matroska itself is refused). */
function isWebm(b: Uint8Array): boolean {
  if (!startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return false;
  const head = b.subarray(0, EBML_HEAD);
  // DocType is element 0x4282, then its length, then the text.
  for (let at = 4; at + 7 <= head.length; at++) {
    if (head[at] === 0x42 && head[at + 1] === 0x82 && head[at + 2] === 0x84) {
      return startsWith(head, ascii("webm"), at + 3);
    }
  }
  return false;
}

/** How far into a file the SVG root element may start (after a declaration and comments). */
const SVG_HEAD = 4096;

/**
 * An SVG document: optional BOM, XML declaration, comments, processing instructions and a doctype
 * without an internal subset, then the `<svg` root element.
 */
function isSvg(b: Uint8Array): boolean {
  let s = new TextDecoder("utf-8", { fatal: false }).decode(b.subarray(0, SVG_HEAD));
  s = s.replace(/^﻿/, "");
  for (;;) {
    s = s.trimStart();
    const m = /^(<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg[^[>]*>)/i.exec(s);
    if (!m) break;
    s = s.slice(m[0].length);
  }
  return /^<svg[\s>/]/.test(s);
}

/**
 * Whether an SVG declares entities or an internal DTD subset. Refused: entity expansion is the
 * classic way to make an XML parser use unbounded memory, and no image needs it.
 */
export function svgHasEntities(b: Uint8Array): boolean {
  const s = new TextDecoder("utf-8", { fatal: false }).decode(b);
  return /<!ENTITY/i.test(s) || /<!DOCTYPE[^>]*\[/i.test(s);
}

/** The sniffed type, or null for anything outside the library's types. */
export function sniff(b: Uint8Array): string | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, ascii("GIF87a")) || startsWith(b, ascii("GIF89a"))) return "image/gif";
  if (startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8)) return "image/webp";
  if (isAvif(b)) return "image/avif";
  if (isMp4(b)) return "video/mp4";
  if (isWebm(b)) return "video/webm";
  if (startsWith(b, ascii("%PDF-"))) return "application/pdf";
  if (isSvg(b)) return "image/svg+xml";
  return null;
}
