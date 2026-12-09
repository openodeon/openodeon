/**
 * `video@1`: a YouTube or Vimeo video in a 16:9 frame, from the address a visitor would share
 * (`youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/live/`, `/embed/`, `vimeo.com/{id}`). The
 * frame loads the privacy-friendly player: `youtube-nocookie.com`, and Vimeo with `dnt=1`. Any
 * other https address renders as a link, and an address that is not https as nothing.
 *
 * With `frames: "placeholder"` (the editor's preview) a box stands where the frame would be.
 */
import { msg, videoBlock } from "@openodeon/schema";
import { messages as shared } from "../messages.ts";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, FramePlaceholder } from "./helpers.tsx";
import { videoCss } from "./video.css.ts";

const messages = {
  watch: msg("site.block.video.watch", "Watch the video"),
} as const;

const YOUTUBE_ID = /^[\w-]{11}$/;

/** The player address of a YouTube or Vimeo video, or null for any other address. */
function playerUrl(url: URL): string | null {
  const host = url.hostname.replace(/^(www|m)\./, "");
  const segments = url.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id =
      host === "youtu.be"
        ? segments[0]
        : segments[0] === "watch"
          ? url.searchParams.get("v")
          : segments[0] === "embed" || segments[0] === "shorts" || segments[0] === "live"
            ? segments[1]
            : undefined;
    return id && YOUTUBE_ID.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const [id, hash] = host === "vimeo.com" ? segments : segments.slice(1);
    if (!id || !/^\d+$/.test(id) || (host !== "vimeo.com" && segments[0] !== "video")) return null;
    // An unlisted video carries its key as a second segment, or as `h` on the player's address.
    const key = hash ?? url.searchParams.get("h");
    const h = key && /^[0-9a-f]+$/.test(key) ? `h=${key}&` : "";
    return `https://player.vimeo.com/video/${id}?${h}dnt=1`;
  }
  return null;
}

export default defineBlockRenderer({
  definition: videoBlock,
  css: videoCss,
  render: ({ ctx, props }) => {
    let url: URL;
    try {
      url = new URL(props.url);
    } catch {
      return null;
    }
    if (url.protocol !== "https:") return null;
    const player = playerUrl(url);
    return (
      <section class="band video">
        <div class="wrap">
          <BlockHeading text={props.heading} />
          {player === null ? (
            <p class="video-link">
              <a class="cta cta-secondary" href={url.href} rel="noopener">
                {ctx.t(messages.watch)}
              </a>
            </p>
          ) : ctx.frames === "placeholder" ? (
            <FramePlaceholder ctx={ctx} url={player} />
          ) : (
            <div class="video-frame">
              <iframe
                src={player}
                title={props.heading || ctx.t(shared.linkVideo)}
                loading="lazy"
                // `allow` grants fullscreen; `allowfullscreen` beside it only makes browsers warn.
                allow="fullscreen; picture-in-picture; encrypted-media"
                referrerpolicy="strict-origin-when-cross-origin"
              />
            </div>
          )}
        </div>
      </section>
    );
  },
});
