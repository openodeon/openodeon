/**
 * The app screen's stylesheet: the document, the screen's column of blocks and the pieces every
 * block shares (`ui.tsx`), as the iPhone app lays them out. The frame's bars cover `--safe-top`
 * and `--safe-bottom` of the screen (`AppRenderInput.insets`): the content keeps clear of them and
 * scrolls under them. Sizes are CSS pixels, one per point;
 * spacing the app scales by density is `calc(n*var(--d))` (`sp(n)`). A block's own rules live
 * with the block.
 *
 * Logical properties only.
 */
import { sp, text } from "./tokens.ts";

/** `color` at `percent` opacity. */
export const alpha = (color: string, percent: number) =>
  `color-mix(in srgb,${color} ${percent}%,transparent)`;

/** The subtle fill of chips and of a card inside a card: the text colour at 6%. */
export const SUBTLE_FILL = alpha("var(--text)", 6);

export const appCss = `
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
html{background:var(--bg);color:var(--text);font-family:var(--font);${text("body")};-webkit-text-size-adjust:100%;text-size-adjust:100%;-webkit-font-smoothing:antialiased;scrollbar-width:none;--inset:16px}
html::-webkit-scrollbar{display:none}
body{margin:0;overflow-wrap:break-word;min-block-size:100vh}
a{color:inherit;text-decoration:none}
img,svg,video{display:block}
picture{display:contents}
picture>source{display:none}
h1,h2,h3,h4,h5,h6,p,ul,ol,figure,blockquote{margin:0;padding:0}
ul,ol{list-style:none}
button{font:inherit;color:inherit;background:none;border:0;padding:0}
time{font-variant-numeric:tabular-nums}
:focus-visible{outline:2px solid var(--primary-icon);outline-offset:2px}
.oa-icon{inline-size:1em;block-size:1em;flex:none}
.oa-sr{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.oa-screen{display:flex;flex-direction:column;gap:${sp(24)};padding-block:calc(8px + var(--safe-top)) calc(32px + var(--safe-bottom))}
.oa-screen-hero{padding-block-start:0}
.oa-screen-whole{display:block;padding-block:var(--safe-top) var(--safe-bottom);padding-inline:0}
.oa-screen-empty{min-block-size:100vh;justify-content:center;padding-block:var(--safe-top) var(--safe-bottom);padding-inline:0}

.oa-heading{${text("title2", "bold")};color:var(--text);padding-inline:var(--inset)}
.oa-group-heading{${text("subheadline", "heavy")};line-height:18px;color:var(--primary-text);text-transform:uppercase;letter-spacing:.4px}

.oa-card{background:var(--surface);border-radius:var(--radius);box-shadow:inset 0 0 0 1px ${alpha("var(--border)", 70)},0 4px 20px var(--card-shadow,rgb(0 0 0/.05))}
.oa-card-flat{box-shadow:inset 0 0 0 1px ${alpha("var(--border)", 70)}}
.oa-dark .oa-card{--card-shadow:transparent}

.oa-media{position:relative;display:block;overflow:hidden}
.oa-media>picture>img,.oa-media>img{position:absolute;inset:0;inline-size:100%;block-size:100%;object-fit:cover}
.oa-media-contain>picture>img,.oa-media-contain>img{object-fit:contain}
.oa-art{position:absolute;inset:0;container-type:size;overflow:hidden}
.oa-art>svg{position:absolute;inset:0;inline-size:100%;block-size:100%}
.oa-art::after{content:"";position:absolute;inset-block-start:50%;inset-inline-start:50%;inline-size:min(110cqw,110cqh);aspect-ratio:1;border-radius:50%;background:rgb(255 255 255/.1);transform:translate(calc(-50% + var(--art-x,0px)),calc(-50% + var(--art-y,0px)))}

.oa-heart{display:grid;place-items:center;inline-size:44px;block-size:44px;flex:none;font-size:18px;color:var(--muted)}
.oa-heart-on{color:var(--primary-icon)}
.oa-heart-on-image{color:#fff}
.oa-heart-on-image.oa-heart-on{color:var(--primary)}
.oa-heart-on-image>svg{box-sizing:content-box;padding:9px;border-radius:50%;background:rgb(0 0 0/.3)}

.oa-chips{display:flex;gap:8px;overflow-x:auto;padding-inline:var(--inset);scrollbar-width:none}
.oa-chips::-webkit-scrollbar{display:none}
.oa-chips a{flex:none;display:flex;align-items:center;min-block-size:36px;padding-inline:14px;border-radius:999px;white-space:nowrap;${text("subheadline", "semibold")};color:var(--text);background:${SUBTLE_FILL};box-shadow:inset 0 0 0 1px var(--border)}
.oa-chips a[aria-current]{color:var(--on-primary);background:var(--primary);box-shadow:none}
.oa-filters{display:flex;gap:8px;overflow-x:auto;padding-inline:var(--inset);scroll-padding-inline:var(--inset);scrollbar-width:none}
.oa-filters::-webkit-scrollbar{display:none}
.oa-filter-chip,.oa-filter-control{flex:none;display:flex;align-items:center;gap:4px;min-block-size:44px;padding-inline:14px;border-block:4px solid transparent;background-clip:padding-box;border-radius:999px;white-space:nowrap;${text("subheadline", "semibold")};color:var(--text);background-color:${SUBTLE_FILL};box-shadow:inset 0 0 0 1px var(--border)}
.oa-filter-control{padding-inline-end:10px}
.oa-filter-control>.oa-icon{font-size:15px;stroke-width:2.4;color:var(--muted)}
.oa-filter-empty{${text("subheadline")};color:var(--muted);padding-inline:var(--inset)}

.oa-badge{display:inline-block;padding:3px 8px;border-radius:999px;white-space:nowrap;${text("caption", "bold")};color:var(--primary-text);background:${alpha("var(--primary-text)", 14)}}
.oa-badge-filled{color:var(--on-primary);background:var(--primary)}
.oa-badge-neutral{color:var(--text);background:${alpha("var(--text)", 14)}}

.oa-action{display:flex;align-items:center;justify-content:center;gap:6px;min-block-size:50px;padding-inline:16px;border-radius:min(calc(var(--radius-small) + 6px),26px);text-align:center;${text("headline")};color:var(--on-primary);background:var(--primary)}
.oa-action-secondary{color:var(--primary-text);background:${alpha("var(--primary-text)", 10)}}
.oa-dark .oa-action-secondary{background:${alpha("var(--primary-text)", 20)}}
.oa-action-out{font-size:15px}

.oa-row-chevron{font-size:20px;margin-inline:-7px;color:var(--muted)}

.oa-empty{display:grid;justify-items:center;gap:6px;padding:24px;text-align:center}
.oa-empty-icon{font-size:24px;color:var(--primary-icon);margin-block-end:2px}
.oa-empty-title{${text("headline")};color:var(--text)}
.oa-empty-message{${text("subheadline")};color:var(--muted)}

.oa-md{display:grid;gap:${sp(10)};color:${alpha("var(--text)", 90)}}
.oa-md p,.oa-md li{${text("body")};line-height:25px}
.oa-md h3,.oa-md h4,.oa-md h5,.oa-md h6{color:var(--text);padding-block-start:4px}
.oa-md h3{${text("title2", "bold")}}
.oa-md h4{${text("title3", "bold")}}
.oa-md h5,.oa-md h6{${text("headline")}}
.oa-md a{color:var(--primary-text)}
.oa-md code{font-family:ui-monospace,'SF Mono',Menlo,monospace;font-size:.94em}
.oa-md ul,.oa-md ol{display:grid;gap:${sp(6)}}
.oa-md li{position:relative;padding-inline-start:16px}
.oa-md ul>li::before{content:"";position:absolute;inset-inline-start:0;inset-block-start:10px;inline-size:6px;block-size:6px;border-radius:50%;background:var(--primary-icon)}
.oa-md ol{counter-reset:oa-md}
.oa-md ol>li{counter-increment:oa-md;padding-inline-start:28px}
.oa-md ol>li::before{content:counter(oa-md) ".";position:absolute;inset-inline-start:0;color:var(--muted);font-variant-numeric:tabular-nums}
.oa-md blockquote{position:relative;padding-inline-start:12px;font-style:italic;color:var(--muted)}
.oa-md blockquote::before{content:"";position:absolute;inset-inline-start:0;inset-block:0;inline-size:3px;border-radius:999px;background:${alpha("var(--primary-icon)", 50)}}
.oa-md img{inline-size:100%;aspect-ratio:16/10;object-fit:contain;border-radius:var(--radius-small)}
.oa-md hr{inline-size:100%;block-size:1px;margin:0;border:0;background:var(--border)}
.oa-md-center{justify-items:center;text-align:center}

.oa-map{position:relative;display:block;margin-inline:var(--inset);border-radius:var(--radius);overflow:hidden;box-shadow:inset 0 0 0 1px ${alpha("var(--border)", 70)};background:${SUBTLE_FILL}}
.oa-map>[data-odeon-map]{position:absolute;inset:0}
.oa-map>[data-odeon-map]>[data-odeon-runtime]{position:absolute;inset:0}
.oa-map-fill{position:absolute;inset:0;margin:0;border-radius:0;box-shadow:none}
/* The website's map controls are not the app's: its own buttons are the block's to draw. */
.oa-map .maplibregl-ctrl-top-right,.oa-map .maplibregl-ctrl-top-left{display:none}
.oa-map-standin{position:absolute;inset:0;display:grid;place-items:center;font-size:34px;color:var(--muted)}
.oa-frame-placeholder{display:grid;place-items:center;min-block-size:120px;padding:16px;text-align:center;${text("footnote")};color:var(--muted);background:${SUBTLE_FILL}}

.oa-heading,.oa-group-heading,.oa-action>span,.oa-md :is(p,li,h3,h4,h5,h6){unicode-bidi:plaintext;text-align:match-parent}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
