/**
 * The logo of the site a web link leads to, beside the link's label: an image the
 * visitor's browser loads from logo.dev. Only on a site whose snapshot carries the install's
 * logo.dev key (`logoDevToken`); without it, and for a link that is not a web address, nothing is
 * written and the page asks logo.dev for nothing.
 *
 * Decorative: the label names the link. The image is the one drawn for the page's background, dark
 * or light (the theme's, else the design's). A site logo.dev has no logo of answers 404: the
 * client runtime removes the image (`client/logos.ts`), and without the runtime its room stays
 * empty before the label.
 */
import { DESIGN_COLORS, HEX_COLOR, linkLogoUrl, relativeLuminance } from "@openodeon/schema";
import type { RenderContext } from "./types.ts";

type LogoContext = Pick<RenderContext, "snapshot">;

/** The luminance under which white text contrasts more than black: the page is dark. */
const DARK_BELOW = 0.179;

/** Whether the page's background is dark. */
function darkPage(ctx: LogoContext): boolean {
  const own = ctx.snapshot.theme?.colors.background;
  return (
    relativeLuminance(own && HEX_COLOR.test(own) ? own : DESIGN_COLORS.background) < DARK_BELOW
  );
}

/** The address of the logo of the site `url` leads to, or null when the page shows none for it. */
export function linkLogoSrc(ctx: LogoContext, url: string): string | null {
  return linkLogoUrl(ctx.snapshot.logoDevToken, url, { dark: darkPage(ctx) });
}

export function LinkLogo({ ctx, url }: { ctx: LogoContext; url: string }) {
  const src = linkLogoSrc(ctx, url);
  if (!src) return null;
  return (
    <img
      class="link-logo"
      src={src}
      alt=""
      width="20"
      height="20"
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
    />
  );
}
