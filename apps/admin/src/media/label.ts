/**
 * What names a media item without texts, and the library's type filter. The server keeps no file
 * name: `itemLabel` names an item by its alternative text, else its credit, else by what
 * the file is, which at least tells an unnamed PNG from an unnamed PDF.
 */
import { isImage, type MediaLike } from "./variants.ts";

/** `PNG`, `JPEG`, `SVG`, `PDF`: the file type as people know it, from the content type. */
export function typeName(contentType: unknown): string {
  if (typeof contentType !== "string" || !contentType) return "";
  const sub = contentType.slice(contentType.indexOf("/") + 1);
  // `svg+xml` is SVG, `vnd.ms-excel` stays as it is.
  return (sub.split("+")[0] ?? sub).toUpperCase();
}

/** What names a file without texts: its type and, for an image, its dimensions. */
export function fileDescription(m: MediaLike): string {
  const type = typeName(m.contentType);
  const dimensions =
    typeof m.width === "number" && typeof m.height === "number"
      ? `${m.width} × ${m.height} px`
      : "";
  return [type, dimensions].filter(Boolean).join(" · ");
}

export const isVideo = (m: MediaLike) =>
  typeof m.contentType === "string" && m.contentType.startsWith("video/");

export type MediaTypeFilter = "" | "images" | "documents" | "videos";

/** Whether an item passes the library's type filter. */
export function matchesType(m: MediaLike, type: MediaTypeFilter): boolean {
  if (type === "images") return isImage(m);
  if (type === "documents") return m.contentType === "application/pdf";
  if (type === "videos") return isVideo(m);
  return true;
}
