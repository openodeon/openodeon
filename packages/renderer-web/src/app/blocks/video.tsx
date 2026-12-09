/**
 * `video@1` in the app (`VideoBlockView`, `ContentBlocks.swift`): a YouTube or Vimeo video as the
 * app shows it before play is tapped, a 16:9 picture of the placeholder art with a play button.
 * The app loads nothing from the video host until then, and the frame never does. Any other https
 * address is a button to the page; an address that is not https is nothing.
 */
import { msg, videoBlock } from "@openodeon/schema";
import { defineAppBlock } from "../contract.ts";
import { ActionLabel, Heading, Icon, PlaceholderArt, sp } from "../ui.tsx";

const messages = {
  play: msg("app.video.play", "Play video"),
  watch: msg("app.video.watch", "Watch the video"),
} as const;

const css = `
.oa-video{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-video-body{padding-inline:var(--inset)}
.oa-video-player{position:relative;display:grid;place-items:center;aspect-ratio:16/9;overflow:hidden;border-radius:var(--radius-small)}
.oa-video-play{position:relative;display:grid;place-items:center;inline-size:64px;block-size:64px;border-radius:50%;font-size:30px;color:#fff;background:rgb(0 0 0/.45)}
.oa-video-play>.oa-icon{stroke-width:1.5}
`;

/** Whether the address is a YouTube or Vimeo video the app plays in place (`playerURL`). */
function plays(url: URL): boolean {
  const host = url.hostname.replace(/^(www|m)\./, "");
  const segments = url.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id =
      host === "youtu.be"
        ? segments[0]
        : segments[0] === "watch"
          ? url.searchParams.get("v")
          : ["embed", "shorts", "live"].includes(segments[0] ?? "")
            ? segments[1]
            : undefined;
    return !!id && /^[\w-]{11}$/.test(id);
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const rest = host === "vimeo.com" ? segments : segments[0] === "video" ? segments.slice(1) : [];
    return !!rest[0] && /^\d+$/.test(rest[0]);
  }
  return false;
}

export default defineAppBlock({
  definition: videoBlock,
  css,
  render: ({ ctx, block, props }) => {
    let url: URL;
    try {
      url = new URL(props.url);
    } catch {
      return null;
    }
    if (url.protocol !== "https:") return null;
    return (
      <div class="oa-video">
        <Heading text={props.heading} />
        <div class="oa-video-body">
          {plays(url) ? (
            <div class="oa-video-player" role="button" aria-label={ctx.t(messages.play)}>
              <PlaceholderArt seed={block.id} />
              <span class="oa-video-play">
                <Icon name="play" filled />
              </span>
            </div>
          ) : (
            <ActionLabel title={ctx.t(messages.watch)} secondary href={url.href} />
          )}
        </div>
      </div>
    );
  },
});
