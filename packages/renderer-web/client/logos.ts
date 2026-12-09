/**
 * Logos of the sites web links lead to. logo.dev answers 404 for a site it has no logo
 * of, and the image would keep its room as a gap before the label. The runtime removes a logo
 * that failed, so the link stands as it does on a site without logos.
 */
import { all, documentOf, once, type Root } from "./dom.ts";
import { LINK_LOGO } from "./hooks.ts";

export function enhance(root: Root): void {
  const doc = documentOf(root);
  // `error` does not bubble: caught on its way down, once per document.
  if (once("logos", doc)) {
    doc.addEventListener(
      "error",
      (e) => {
        if (e.target instanceof Element && e.target.matches(LINK_LOGO)) e.target.remove();
      },
      true,
    );
  }
  // Those that failed before the runtime started.
  for (const img of all<HTMLImageElement>(root, LINK_LOGO)) {
    if (img.complete && img.naturalWidth === 0) img.remove();
  }
}
