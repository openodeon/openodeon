/** The image names of uploaded icons. No import, so every client takes it as it is. */

/** The prefix of an uploaded icon's image name: `media:<mediaId>`. */
export const MEDIA_ICON_PREFIX = "media:";

/** The image name a client adds an uploaded icon under. */
export const mediaIconName = (mediaId: string) => `${MEDIA_ICON_PREFIX}${mediaId}`;
