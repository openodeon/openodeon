/**
 * An image with its AVIF source: `<picture>` around the `<img>`, which carries the WebP variants
 * every browser reads. An image without AVIF variants (an SVG, served as it is) is the `<img>`
 * alone. The stylesheets give `picture` no box (`display:contents`), so the `<img>` is laid out as
 * if it stood where the `<picture>` does.
 */
import type { Child } from "hono/jsx";
import type { ImageModel } from "./media.ts";

export function Picture({
  image,
  sizes,
  children,
}: {
  image: Pick<ImageModel, "avif" | "sizes">;
  /** The `sizes` of the `<img>`, when it is not the model's own. */
  sizes?: string | undefined;
  /** The `<img>`. */
  children: Child;
}) {
  if (!image.avif) return <>{children}</>;
  const multiple = image.avif.includes(" ");
  return (
    <picture>
      <source
        type="image/avif"
        srcset={image.avif}
        sizes={multiple ? (sizes ?? image.sizes) : undefined}
      />
      {children}
    </picture>
  );
}

/** The same as a string of HTML around `img`, for markdown. `escape` escapes an attribute value. */
export function pictureHtml(
  image: Pick<ImageModel, "avif" | "sizes">,
  img: string,
  escape: (s: string) => string,
): string {
  if (!image.avif) return img;
  const sizes = image.avif.includes(" ") && image.sizes ? ` sizes="${escape(image.sizes)}"` : "";
  return `<picture><source type="image/avif" srcset="${escape(image.avif)}"${sizes}/>${img}</picture>`;
}
