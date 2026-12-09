/** The picture before a row's name. */
import { Image as ImageIcon, type LucideIcon } from "lucide-react";
import { thumbSources, type MediaLike } from "../../media/variants.ts";

/** The size of a row's picture, in CSS pixels. */
const THUMB = 36;

/**
 * The picture before a row's name: the media item's image, cropped square from a small variant
 * and loaded once it nears the screen, or the entity's icon on a muted square when there is none.
 * It is decoration: the name beside it says what the row is.
 */
export function Thumbnail({
  media,
  icon: Icon = ImageIcon,
}: {
  media: MediaLike | null | undefined;
  icon?: LucideIcon;
}) {
  const src = media ? thumbSources(media, THUMB) : null;
  return (
    <span
      className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground"
      data-thumbnail=""
    >
      {src ? (
        <img
          src={src.src}
          srcSet={src.srcSet}
          alt=""
          width={THUMB}
          height={THUMB}
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <Icon className="size-4" aria-hidden="true" />
      )}
    </span>
  );
}
