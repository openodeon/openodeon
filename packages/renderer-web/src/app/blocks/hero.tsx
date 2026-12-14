/**
 * `hero@1` in the app (`HeroBlockView`, `ContentBlocks.swift`): the opening of a screen. A heading
 * over a picture with a shade behind the texts (`image`), the same over a silent looping video
 * whose picture shows first and without motion (`video`), the whole picture above the texts, at
 * its own ratio and at most 560 points high (`poster`; 4:5 while its size is unknown), or the
 * texts alone (`minimal`). Over a picture it is as wide as the screen. The link
 * is a capsule; one that does not resolve is left out.
 *
 * A `logoId` that is an image is drawn in place of the heading's text (`HeroLogo`): the heading
 * holds the image, named by the heading's text, else the event's name. It keeps its ratio within
 * 280 by 140 points, never wider than the column, at the heading's place. A logo that is not an
 * image, and every logo while pictures are the placeholder art, leaves the heading's text.
 */
import { heroBlock } from "@openodeon/schema";
import { mediaImage, mediaVideo } from "../../media.ts";
import { Picture } from "../../picture.tsx";
import { defineAppBlock, type AppContext } from "../contract.ts";
import { Icon, MediaFill, resolveAppLink, sp, text, type AppLink } from "../ui.tsx";

/**
 * The black behind the texts on a picture (`shade`). `medium` is the least that keeps white text
 * at 4.5:1 over a white picture (0.55 black over white is #737373, 4.7:1 with white).
 */
const SHADES: Record<string, number> = { none: 0, light: 0.3, medium: 0.55, strong: 0.8 };
/** The points over which the shade eases out above the texts (`HeroScrim.fade`). */
const FADE = 140;

/** The shade as a gradient of a box that starts `FADE` points above the texts. */
function scrim(shade: number): string {
  const black = (opacity: number) => `rgb(0 0 0/${Math.round(opacity * 1000) / 1000})`;
  const ramp = [0, 0.25, 0.5, 0.75, 1].map(
    (x) => `${black(shade * x * x * (3 - 2 * x))} ${x * FADE}px`,
  );
  return `linear-gradient(to bottom,${ramp.join(",")},${black(shade + 0.1)} 100%)`;
}

/** The highest a poster's picture is, in points: it keeps its ratio within the column. */
const POSTER_H = 560;
/** A poster's ratio while its picture's size is unknown. */
const POSTER_RATIO = 4 / 5;

/** The box a logo keeps its ratio in, in points (`HeroLogo`). */
const LOGO_W = 280;
const LOGO_H = 140;

const css = `
.oa-hero-texts{display:flex;flex-direction:column;align-items:flex-start;gap:${sp(8)}}
.oa-hero-eyebrow{${text("subheadline", "semibold")};color:var(--primary-text)}
.oa-hero-heading{${text("largeTitle", "heavy")};color:var(--text)}
.oa-hero-logo-heading{align-self:stretch}
.oa-hero-logo{display:block;inline-size:auto;block-size:auto;max-inline-size:min(${LOGO_W}px,100%);max-block-size:${LOGO_H}px}
.oa-hero-logo-sized{inline-size:min(${LOGO_W}px,100%,${LOGO_H}px * var(--logo-ratio));max-block-size:none}
.oa-hero-text{${text("title3", "medium")};font-family:var(--font);color:var(--muted)}
.oa-hero-link{display:flex;align-items:center;gap:6px;min-block-size:46px;padding-inline:18px;margin-block-start:${sp(6)};border-radius:999px;${text("headline")};color:var(--on-primary);background:var(--primary)}
.oa-hero-link>.oa-icon{font-size:17px;stroke-width:2.6}
.oa-hero-texts>:is(p,h1),.oa-hero-link>span{unicode-bidi:plaintext;text-align:match-parent}
.oa-hero-plain{padding-inline:var(--inset)}
.oa-hero-minimal{padding-block-start:${sp(8)}}
.oa-hero-poster{display:flex;flex-direction:column;gap:${sp(16)}}
.oa-hero-poster-image{aspect-ratio:var(--poster-ratio);inline-size:min(100%,${POSTER_H}px * var(--poster-ratio));border-radius:var(--radius)}
.oa-hero-box{position:relative;display:flex;flex-direction:column;justify-content:flex-end;min-block-size:420px;overflow:hidden}
/* A hero that opens the screen runs up under the bars: taller by what they cover, and shaded there so the white of the bar's title and buttons stays readable. */
.oa-screen-hero>:first-child .oa-hero-box{min-block-size:calc(420px + var(--safe-top))}
.oa-screen-hero>:first-child .oa-hero-over{margin-block-start:calc(80px + var(--safe-top))}
.oa-screen-hero>:first-child .oa-hero-media::after{content:"";position:absolute;inset-inline:0;inset-block-start:0;block-size:calc(var(--safe-top) + 28px);background:linear-gradient(to bottom,rgb(0 0 0/.55),rgb(0 0 0/.4) 60%,transparent);pointer-events:none}
.oa-hero-media{position:absolute;inset:0}
.oa-hero-video{position:absolute;inset:0;inline-size:100%;block-size:100%;object-fit:cover}
.oa-hero-over{position:relative;margin-block-start:80px;padding-inline:20px;padding-block-end:28px}
.oa-hero-over::before{content:"";position:absolute;inset-inline:0;inset-block:-${FADE}px 0;background:var(--hero-scrim);pointer-events:none}
.oa-hero-over>.oa-hero-texts{position:relative}
.oa-hero-over :is(.oa-hero-eyebrow,.oa-hero-heading,.oa-hero-text){color:#fff}
/* Under \`medium\` the texts carry a soft shadow, which is what a bright picture leaves them. */
.oa-hero-soft :is(.oa-hero-eyebrow,.oa-hero-heading,.oa-hero-text){text-shadow:0 1px 8px rgb(0 0 0/.5)}
.oa-hero-soft .oa-hero-logo{filter:drop-shadow(0 1px 8px rgb(0 0 0/.5))}
`;

interface HeroTexts {
  eyebrow?: string | undefined;
  heading?: string | undefined;
  logoId?: string | undefined;
  text?: string | undefined;
}

/** The heading: the logo when it is an image and pictures are live, else the heading's text. */
function HeadingView({ ctx, props }: { ctx: AppContext; props: HeroTexts }) {
  const logo =
    ctx.media === "live"
      ? mediaImage(ctx, props.logoId, {
          width: LOGO_W * 2,
          sizes: `${LOGO_W}px`,
        })
      : null;
  if (!logo) return props.heading ? <h1 class="oa-hero-heading">{props.heading}</h1> : null;
  const sized = logo.width && logo.height;
  return (
    <h1 class="oa-hero-heading oa-hero-logo-heading">
      <Picture image={logo}>
        <img
          class={sized ? "oa-hero-logo oa-hero-logo-sized" : "oa-hero-logo"}
          style={
            sized
              ? `--logo-ratio:${Math.round((logo.width! / logo.height!) * 1000) / 1000}`
              : undefined
          }
          src={logo.src}
          srcset={logo.srcset}
          sizes={logo.sizes}
          width={logo.width}
          height={logo.height}
          alt={props.heading || ctx.event.name || ""}
          decoding="async"
        />
      </Picture>
    </h1>
  );
}

function Texts({ ctx, props, link }: { ctx: AppContext; props: HeroTexts; link: AppLink | null }) {
  const label = link ? (
    <>
      <span>{link.label}</span>
      <Icon name="arrowForward" />
    </>
  ) : null;
  return (
    <div class="oa-hero-texts">
      {props.eyebrow ? <p class="oa-hero-eyebrow">{props.eyebrow}</p> : null}
      <HeadingView ctx={ctx} props={props} />
      {props.text ? <p class="oa-hero-text">{props.text}</p> : null}
      {link ? (
        link.href ? (
          <a class="oa-hero-link" href={link.href}>
            {label}
          </a>
        ) : (
          <span class="oa-hero-link" role="button">
            {label}
          </span>
        )
      ) : null}
    </div>
  );
}

export default defineAppBlock({
  definition: heroBlock,
  css,
  render: ({ ctx, block, props, variant }) => {
    const link = resolveAppLink(ctx, props.link);
    const texts = <Texts ctx={ctx} props={props} link={link} />;
    if (variant === "minimal") {
      return <div class="oa-hero oa-hero-plain oa-hero-minimal">{texts}</div>;
    }
    if (variant === "poster") {
      // The whole picture, never cropped: a poster's own words run to its edges.
      const image = mediaImage(ctx, props.imageId);
      const ratio =
        image?.width && image.height
          ? Math.round((image.width / image.height) * 1000) / 1000
          : POSTER_RATIO;
      return (
        <div class="oa-hero oa-hero-plain oa-hero-poster" style={`--poster-ratio:${ratio}`}>
          <MediaFill
            ctx={ctx}
            id={props.imageId}
            seed={block.id}
            class="oa-hero-poster-image"
            ratio={ratio}
          />
          {texts}
        </div>
      );
    }
    // The app plays MP4 only (`MediaURL.video`), and no video with motion off.
    const found =
      variant === "video" && ctx.media === "live" ? mediaVideo(ctx, props.videoId) : null;
    const video = found?.type === "video/mp4" && ctx.tokens.motion !== "off" ? found : null;
    const shade = SHADES[props.shade ?? "medium"] ?? SHADES.medium!;
    return (
      <div class="oa-hero">
        <div class="oa-hero-box">
          <MediaFill ctx={ctx} id={props.imageId} seed={block.id} class="oa-hero-media" />
          {video ? (
            <video
              class="oa-hero-video"
              src={video.src}
              autoplay
              muted
              loop
              playsinline
              aria-hidden="true"
            />
          ) : null}
          <div
            class={shade < SHADES.medium! ? "oa-hero-over oa-hero-soft" : "oa-hero-over"}
            style={shade > 0 ? `--hero-scrim:${scrim(shade)}` : undefined}
          >
            {texts}
          </div>
        </div>
      </div>
    );
  },
});
