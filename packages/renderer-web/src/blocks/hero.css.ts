/**
 * `hero@1`. Over a photo the scrim is dark and the text light, whatever the theme: a light wash
 * would only fade the photo, and the eyebrow, heading and text are `--hero-on-photo`, not a brand
 * colour. `--hero-shade` scales every darkening (`strong` is the full scrim).
 *
 * A logo in place of the heading keeps its ratio within 28rem by 7.5rem to 12rem, never wider than
 * the column: `--logo-ratio` (width over height) sizes it from the box's height, and without it
 * the box only bounds the image's own size.
 */
export const heroCss = `
.hero{position:relative;overflow:hidden;--hero-shade:.75;--hero-scrim:#0a0a0a;--hero-on-photo:#fff;--hero-logo-h:clamp(7.5rem,30vw,12rem)}
.hero-shade-none{--hero-shade:0}
.hero-shade-light{--hero-shade:.5}
.hero-shade-strong{--hero-shade:1}
.hero-eyebrow{color:var(--accent-text);font-weight:700;margin-block:0 .8em;letter-spacing:.04em}
.hero .lede{color:var(--text);opacity:.85;font-size:clamp(1.05rem,1.8vw,1.35rem)}
.hero-cta{margin-block-start:.75rem;min-block-size:3.25rem;padding-inline:1.7em;font-size:1.05rem}
.hero-name{text-transform:uppercase;font-size:clamp(2.3rem,6vw,5.6rem);line-height:1;letter-spacing:-.03em;margin-block:0 .25em;max-inline-size:16ch;text-wrap:balance;overflow-wrap:break-word;hyphens:auto}
.hero-logo-heading{max-inline-size:none}
.hero-logo{display:block;inline-size:auto;block-size:auto;max-inline-size:min(28rem,100%);max-block-size:var(--hero-logo-h)}
.hero-logo-sized{inline-size:min(28rem,100%,var(--hero-logo-h) * var(--logo-ratio));max-block-size:none}
.hero-name-long{font-size:clamp(1.8rem,3.8vw,3.5rem);max-inline-size:26ch}
.hero-image{display:grid;align-items:end;min-block-size:min(88vh,820px);min-block-size:min(88svh,820px);background:var(--surface);--hero-fade:linear-gradient(to top,color-mix(in srgb,var(--bg) calc(96% * var(--hero-shade)),transparent) 0%,color-mix(in srgb,var(--bg) calc(82% * var(--hero-shade)),transparent) 32%,color-mix(in srgb,var(--bg) calc(35% * var(--hero-shade)),transparent) 62%,transparent 88%)}
.hero-photo{position:absolute;inset:0;inline-size:100%;block-size:100%;object-fit:cover;filter:saturate(1.1) brightness(calc(1 - .28 * var(--hero-shade)))}
.hero-image::after{content:"";position:absolute;inset:0;background:var(--hero-fade);pointer-events:none}
.hero-film{opacity:0;transition:opacity .6s ease}
[data-odeon-playing] .hero-film{opacity:1}
[data-motion="off"] .hero-film{transition:none}
.hero-pause{position:absolute;inset-block-end:1rem;inset-inline-end:1rem;z-index:2;display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;padding:0;border:1px solid color-mix(in srgb,var(--hero-on-photo) 45%,transparent);border-radius:999px;background:color-mix(in srgb,var(--hero-scrim) 55%,transparent);color:var(--hero-on-photo);cursor:pointer}
.hero-pause:hover{background:color-mix(in srgb,var(--hero-scrim) 80%,transparent)}
.hero-pause span{display:block;inline-size:.8rem;block-size:.9rem;border-inline:.26rem solid currentColor}
.hero-pause[aria-pressed="true"] span{inline-size:0;block-size:0;border-block:.5rem solid transparent;border-inline-start:.8rem solid currentColor;border-inline-end:0;margin-inline-start:.2rem}
@media only print{.hero-film,.hero-pause{display:none}}
.hero-body{position:relative;z-index:1;inline-size:100%;padding-block:clamp(6rem,20vh,12rem) clamp(2rem,6vw,4rem)}
.hero-image .hero-eyebrow,.hero-image .hero-name,.hero-image .lede{text-shadow:0 1px 18px color-mix(in srgb,var(--bg) 60%,transparent)}
.hero-image .lede{max-inline-size:42ch}
.hero-image:has(.hero-photo){--bg:var(--hero-scrim);color:var(--hero-on-photo)}
.hero-image:has(.hero-photo) .hero-body{--text:var(--hero-on-photo)}
.hero-image:has(.hero-photo) .hero-eyebrow{color:var(--hero-on-photo)}
.hero-minimal{padding-block:clamp(2.5rem,6vw,4.5rem) 1.5rem}
.hero-minimal .display{max-inline-size:18ch;margin-block-end:0;font-size:clamp(2.2rem,5.5vw,4.2rem);text-wrap:balance}
.hero-minimal+.band:not(.hero,.section-surface,.section-accent){padding-block-start:.5rem}
.hero-poster{padding-block:clamp(2.5rem,7vw,5.5rem)}
.hero-poster-grid{display:grid;gap:clamp(1.5rem,5vw,4rem);align-items:center}
.hero-poster .hero-name{font-size:clamp(2.2rem,4.8vw,4.6rem);max-inline-size:none;overflow-wrap:normal}
.hero-art{justify-self:center;inline-size:auto;max-inline-size:100%;block-size:auto;max-block-size:min(80vh,820px);border-radius:var(--radius);box-shadow:0 1.5rem 4rem rgb(0 0 0/.45)}
.section .hero-image{min-block-size:20rem;border-radius:var(--radius)}
.section .hero-image .hero-body{padding-block:5rem 1.5rem;padding-inline:clamp(1rem,3vw,2rem)}
@media(min-width:720px){
.hero-image::after{background:linear-gradient(90deg,color-mix(in srgb,var(--bg) calc(60% * var(--hero-shade)),transparent),color-mix(in srgb,var(--bg) calc(20% * var(--hero-shade)),transparent) 55%,transparent 75%),var(--hero-fade)}
.hero-poster-grid:has(.hero-art){grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr)}
}
@media(max-width:719px){.hero-art{order:-1;max-block-size:70vh}}
@media(max-width:599px){
.hero-image{min-block-size:min(125vw,66vh);min-block-size:min(125vw,66svh)}
.hero-body{padding-block:5rem 1.75rem}
.hero-name{font-size:clamp(2.2rem,10vw,3.2rem);max-inline-size:none}
.hero-name-long{font-size:clamp(1.6rem,7vw,2.3rem)}
}
`;
