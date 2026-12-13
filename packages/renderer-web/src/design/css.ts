/**
 * The built-in design's stylesheet: tokens, the page as full-width bands, the header bar and its
 * menu, the footer, text, the detail pages and the pieces every block shares. A block's own rules
 * live with the block (`blocks/<name>.css.ts`).
 *
 * Logical properties only (`margin-inline`, `inset-inline-start`, `inline-size`):
 * `test/css.test.ts` refuses physical ones.
 *
 * `.js` is on `<html>` once the client runtime runs. Without it the menu is open under the bar.
 */
import { themeForegrounds } from "@openodeon/schema";
import { DESIGN_COLORS as c } from "./manifest.ts";

/** The design's own foregrounds (`themeForegrounds`); a theme's replace them (`themeTokens`). */
const f = themeForegrounds(c);

export const SYSTEM_SANS = "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";

export const designCss = `
:root{--bg:${c.background};--surface:${c.surface};--surface-2:${c.surfaceRaised};--line:${c.border};--text:${c.text};--muted:${c.muted};--primary:${c.primary};--on-primary:${c.onPrimary};--accent:${c.accent};--on-accent:${c.onAccent};--primary-text:${f.primaryText};--primary-icon:${f.primaryIcon};--accent-text:${f.accentText};--accent-icon:${f.accentIcon};--radius:4px;--font-display:'Unbounded','Arial Black',${SYSTEM_SANS};--font-body:'Space Grotesk',${SYSTEM_SANS};--wrap:76rem;--gutter:clamp(1rem,4vw,3rem);--header-h:3.6rem}
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
html{background:var(--bg);color:var(--text);font-family:var(--font-body);line-height:1.5;-webkit-text-size-adjust:100%;text-size-adjust:100%;scroll-padding-block-start:calc(var(--header-h) + 1rem)}
body{margin:0;overflow-wrap:break-word}
a{color:inherit}
img{max-inline-size:100%;block-size:auto;display:block}
:where(img[data-crop]){aspect-ratio:var(--crop);object-fit:cover}
picture{display:contents}
picture>source{display:none}
:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
h1,h2,h3,h4{font-family:var(--font-display);font-weight:800;line-height:1.05;margin-block:0 .6em;letter-spacing:-.01em;overflow-wrap:anywhere}
h2,.h2{font-size:clamp(1.6rem,3vw,2.5rem);letter-spacing:-.02em;text-wrap:balance}
.block-heading{margin-block-end:.75em}
h3{font-size:1.15rem}
h4{font-size:1rem}
.display{font-size:clamp(2.2rem,7vw,5.5rem);letter-spacing:-.03em;line-height:.95}
.small-heading{font-family:var(--font-body);font-weight:700;font-size:1rem;letter-spacing:0;color:var(--muted);margin-block:1.5rem .5rem}
.lede{font-size:clamp(1.05rem,1.6vw,1.3rem);color:var(--muted);max-inline-size:60ch;margin-block:.4em 1.2em}
.meta{color:var(--muted);margin-block:0 .6em}
.empty{color:var(--muted);font-style:italic}
time{font-variant-numeric:tabular-nums}
.visually-hidden{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.wrap{max-inline-size:var(--wrap);margin-inline:auto;padding-inline:var(--gutter)}
.band{padding-block:clamp(2.25rem,5vw,4rem)}
main>.band:not(.hero,.section-surface,.section-accent,.countdown)+.band:not(.hero,.section-surface,.section-accent,.countdown,.block-button){padding-block-start:clamp(.75rem,2vw,1.5rem)}
.page-head{padding-block:clamp(2.5rem,6vw,4.5rem) 1.5rem}
.page-head+.band:not(.hero,.section-surface,.section-accent){padding-block-start:0}
.page-title{font-size:clamp(2.2rem,5.5vw,4.2rem);letter-spacing:-.03em;margin:0;text-wrap:balance}
.cta{display:inline-flex;align-items:center;justify-content:center;gap:.5em;min-block-size:2.75rem;background:var(--primary);color:var(--on-primary);padding-block:.6em;padding-inline:1.4em;border:2px solid var(--primary);border-radius:var(--radius);font:inherit;font-weight:700;text-decoration:none;cursor:pointer;text-align:center;transition:transform .16s ease-out,filter .16s ease-out,border-color .16s ease-out}
.cta:hover{filter:brightness(1.08)}
.cta:active{transform:scale(.97)}
.cta-secondary{background:transparent;color:var(--text);border-color:var(--line)}
.cta-secondary:hover{border-color:var(--muted);filter:none}
.links{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.5rem 1.25rem}
.links a{color:var(--accent-text);font-weight:700;text-decoration:none}
.links a:hover{text-decoration:underline}
.link-logo{inline-size:1.25em;block-size:1.25em;margin-inline-end:.45em;vertical-align:-.28em;border-radius:22%;object-fit:contain}
[data-card]{position:relative}
[data-card-link]::after{content:"";position:absolute;inset:0;z-index:1;border-radius:inherit}
[data-card]:has([data-card-link]:focus-visible){outline:3px solid var(--accent-icon);outline-offset:2px}
[data-card-link]:focus-visible{outline:none}
.frame-placeholder{display:grid;place-items:center;min-block-size:12rem;padding:1rem;border:1px dashed var(--line);border-radius:var(--radius);background:var(--surface);color:var(--muted);text-align:center}
.filters{display:grid;gap:.75rem;margin-block-end:1.25rem}
.chips{display:flex;gap:.4rem;overflow:auto;padding-block:.2rem;font-size:.9rem;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chips a{display:inline-flex;align-items:center;gap:.35em;min-block-size:2.75rem;white-space:nowrap;text-decoration:none;padding-block:.45em;padding-inline:1em;border:1px solid transparent;border-radius:999px;background:var(--surface);color:var(--muted);font-weight:700}
.chips a:hover{color:var(--text)}
.chips a:focus-visible{outline-offset:-3px}
.chips a:is([aria-current],[aria-checked="true"]),.filter:has([aria-checked="true"])>.filter-control{background:color-mix(in srgb,var(--primary) 14%,var(--surface));border-color:var(--primary-icon);color:var(--primary-text)}
.chips a[aria-checked="true"]::before{content:"";inline-size:.7em;block-size:.38em;border-inline-start:2px solid;border-block-end:2px solid;transform:translateY(-.12em) rotate(-45deg)}
.section-surface .chips a:not([aria-current],[aria-checked="true"]){background:var(--surface-2)}
.filter-search input{inline-size:100%;max-inline-size:24rem;min-block-size:2.75rem;font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding-block:.4em;padding-inline:.9em}
.filter-search input::placeholder{color:var(--muted)}
.filter-bar{display:flex;flex-wrap:wrap;gap:.4rem;font-size:.9rem}
.filter{position:relative}
.filter-control{display:inline-flex;align-items:center;gap:.45em;min-block-size:2.75rem;padding-block:.45em;padding-inline:1em .85em;border:1px solid transparent;border-radius:999px;background:var(--surface);color:var(--text);font-weight:700;white-space:nowrap;cursor:pointer;list-style:none;user-select:none}
.filter-control::-webkit-details-marker{display:none}
.filter-control:hover{background:var(--surface-2)}
.filter-control:focus-visible{outline-offset:-3px}
.section-surface .filter-control{background:var(--surface-2)}
.filter-badge{display:inline-grid;place-items:center;min-inline-size:1.35rem;block-size:1.35rem;padding-inline:.3rem;border-radius:999px;background:var(--primary);color:var(--on-primary);font-size:.75rem;font-variant-numeric:tabular-nums}
.filter-chevron{inline-size:.75rem;block-size:.75rem;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;transition:transform .15s}
.filter[open] .filter-chevron{transform:rotate(180deg)}
.filter[open]>.filter-control::before{content:"";position:fixed;inset:0;z-index:40;cursor:default}
.filter-panel{position:absolute;z-index:41;inset-block-start:calc(100% + .4rem);inset-inline-start:0;display:flex;flex-direction:column;inline-size:20rem;max-inline-size:calc(100vw - 2rem);max-block-size:min(60vh,32rem);background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:.75rem;box-shadow:0 16px 40px color-mix(in srgb,#000 22%,transparent);overflow:hidden;font-size:.95rem}
.filter[data-odeon-filter-end] .filter-panel{inset-inline:auto 0}
.filter-head{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding-block:.5rem;padding-inline:1rem .5rem;border-block-end:1px solid var(--line)}
.filter-title{margin:0;font-weight:700}
.filter-clear{display:inline-flex;align-items:center;min-block-size:2.75rem;padding-inline:.5rem;color:var(--accent-text);font-weight:700;text-decoration:none}
.filter-clear:hover{text-decoration:underline}
.filter-clear[aria-disabled]{color:var(--muted);opacity:.6;pointer-events:none}
.filter-find{padding-block:.6rem 0;padding-inline:1rem}
.filter-find input{inline-size:100%;min-block-size:2.75rem;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:var(--radius);padding-block:.3em;padding-inline:.8em}
.filter-options{list-style:none;margin:0;padding-block:.35rem;padding-inline:.35rem;overflow:auto;overscroll-behavior:contain;flex:1 1 auto}
.filter-option{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:.75rem;min-block-size:2.75rem;padding-block:.35rem;padding-inline:.65rem;border-radius:var(--radius);text-decoration:none;color:var(--text);cursor:pointer}
.filter-option:hover{background:var(--surface-2)}
.filter-option:focus-visible{outline-offset:-3px}
.filter-check{position:relative;inline-size:1.15rem;block-size:1.15rem;border:2px solid var(--muted);border-radius:4px}
.filter-option[aria-checked="true"] .filter-check{background:var(--primary);border-color:transparent}
.filter-option[aria-checked="true"] .filter-check::after{content:"";position:absolute;inset-block-start:.12rem;inset-inline-start:.28rem;inline-size:.3rem;block-size:.55rem;border-inline-end:2px solid var(--on-primary);border-block-end:2px solid var(--on-primary);transform:rotate(45deg)}
.filter-option-label{overflow-wrap:anywhere}
.filter-count{color:var(--muted);font-size:.85rem;font-variant-numeric:tabular-nums}
.filter-option[aria-disabled]{opacity:.45;cursor:default;pointer-events:none}
.filter-foot{padding-block:.6rem;padding-inline:1rem;border-block-start:1px solid var(--line)}
.filter-show{inline-size:100%}
@media(max-width:40rem){
.filter-bar{flex-wrap:nowrap;overflow:auto;scrollbar-width:none;margin-inline:calc(var(--gutter) * -1);padding-inline:var(--gutter)}
.filter-bar::-webkit-scrollbar{display:none}
.filter[open]>.filter-control::before{background:color-mix(in srgb,#000 45%,transparent)}
.filter-panel{position:fixed;inset-block:auto 0;inset-inline:0;inline-size:auto;max-inline-size:none;max-block-size:80vh;max-block-size:80dvh;border:0;border-start-start-radius:1rem;border-start-end-radius:1rem;border-end-start-radius:0;border-end-end-radius:0;box-shadow:0 -12px 40px color-mix(in srgb,#000 30%,transparent);padding-block-end:env(safe-area-inset-bottom);font-size:1rem}
.filter[data-odeon-filter-end] .filter-panel{inset-inline:0}
.filter-head{padding-block:.75rem .5rem}
.filter-head::before{content:"";position:absolute;inset-block-start:.4rem;inset-inline:0;margin-inline:auto;inline-size:2.25rem;block-size:4px;border-radius:2px;background:var(--line)}
.filter-option{min-block-size:3rem}
html:has(.filter[open]){overflow:hidden}
}
.filter-status{font-size:.9rem}
.filter-status p{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.25rem 1rem;margin:0}
.filter-status span{color:var(--muted);font-weight:700}
.filter-status a{display:inline-flex;align-items:center;min-block-size:2.75rem;color:var(--accent-text);font-weight:700;text-decoration:none}
.filter-status a:hover{text-decoration:underline}
.filter-empty{display:grid;justify-items:center;gap:1rem;margin-block:1rem 0;padding-block:2.5rem;padding-inline:1rem;border:1px dashed var(--line);border-radius:var(--radius);text-align:center}
.filter-empty p{margin:0;color:var(--muted)}
.promo{border-radius:var(--radius);overflow:hidden;background:var(--surface);line-height:0}
.promo a{display:block}
.promo a:focus-visible{outline:3px solid var(--accent-icon);outline-offset:-3px}
.promo-image{display:block;inline-size:100%;block-size:auto}
.promo-band{padding-block:clamp(1.25rem,3vw,2rem)}
:is(.lineup,.schedule,.places) :is(.wrap,.lineup-set,.schedule-set,.places-group)>.promo{margin-block:1.5rem}
.quick{inline-size:min(36rem,100vw);max-inline-size:none;block-size:100dvh;max-block-size:none;margin-block:0;margin-inline:auto 0;padding:0;border:0;border-inline-start:1px solid var(--line);background:var(--bg);color:var(--text);overflow:auto;overscroll-behavior:contain}
html:has(.quick[open]){overflow:hidden;scrollbar-gutter:stable}
.quick::backdrop{background:color-mix(in srgb,#000 60%,transparent)}
.quick-bar{position:sticky;inset-block-start:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:1rem;padding-block:.6rem;padding-inline:var(--gutter);background:var(--bg);border-block-end:1px solid var(--line)}
.quick-open{color:var(--accent-text);font-weight:700;text-decoration:none}
.quick-open:hover{text-decoration:underline}
.quick-close{display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;font:inherit;font-size:1.5rem;line-height:1;color:inherit;background:none;border:1px solid var(--line);border-radius:var(--radius);cursor:pointer}
.quick-close:hover{border-color:var(--muted)}
.quick-body .band{padding-block:1.5rem 3rem;border:0}
.quick-body .detail-grid{grid-template-columns:minmax(0,1fr)}
.quick-body .detail-image,.quick-body .detail-ph{max-inline-size:16rem}
.quick-body [data-odeon-back]{display:none}
@media only print{.filters,.quick{display:none}}
.pager{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-block-start:1.5rem}
.pager a{text-decoration:none;font-weight:700;color:var(--accent-text)}
.pager-status{color:var(--muted);font-size:.9rem}

.consent{position:fixed;inset-block-end:0;inset-inline:0;z-index:60;max-block-size:85dvh;overflow:auto;margin:0;padding-block:1.1rem;padding-inline:var(--gutter);background:var(--surface);color:var(--text);border-block-start:1px solid var(--line);box-shadow:0 -12px 40px color-mix(in srgb,#000 35%,transparent)}
@media(min-width:720px){.consent{inset-inline:auto 1rem;inset-block-end:1rem;inline-size:min(30rem,calc(100vw - 2rem));padding-inline:1.3rem;border:1px solid var(--line);border-radius:var(--radius)}}
.consent-title{font-size:1.05rem;margin-block:0 .4rem}
.consent-text{margin-block:0 .9rem;color:var(--muted);font-size:.92rem}
.consent-text a{color:var(--text)}
.consent-choices{list-style:none;margin-block:0 .9rem;margin-inline:0;padding:0;display:grid;gap:.6rem}
.consent-choices label{display:grid;grid-template-columns:auto 1fr;gap:.7rem;align-items:start;cursor:pointer}
.consent-choices input{inline-size:1.15rem;block-size:1.15rem;margin-block:.15rem 0;margin-inline:0;accent-color:var(--primary-icon)}
.consent-choices b{display:block;font-size:.95rem}
.consent-choices small{display:block;color:var(--muted);font-size:.85rem}
.consent-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin:0}
.consent-actions .cta{flex:1 1 8rem;min-block-size:2.75rem;font-size:.92rem}
.colophon-consent{font:inherit;color:var(--muted);background:none;border:0;padding:0;text-decoration:underline;cursor:pointer}
.colophon-consent:hover{color:var(--text)}
.built-with{margin:0;font-size:.8rem;color:var(--muted)}
.built-with a{color:inherit;text-decoration:none}
.built-with a:hover{text-decoration:underline}
@media only print{.consent{display:none}}
.basket-link-bar{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:0 1.25rem;margin:0;padding-block:.15rem;padding-inline:var(--gutter);background:var(--surface-2);border-block-end:1px solid var(--line);text-align:center}
.basket-link-bar[hidden]{display:none}
.basket-link{display:inline-flex;align-items:center;min-block-size:2.75rem}
.basket-link[hidden],.basket-link-action[hidden]{display:none}
.basket-link-action{min-block-size:2.75rem;padding-block:0;padding-inline:.25rem;border:0;background:none;color:var(--text);font:inherit;font-size:.92rem;font-weight:500;text-decoration:underline;text-underline-offset:.2em;cursor:pointer}
.basket-link-action:hover{text-decoration-thickness:2px}
.basket-link-action:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
[data-odeon-basket-note]:empty{display:none}
.basket-link{color:var(--text);font-weight:700;text-decoration:underline;text-underline-offset:.2em}
.skip{position:absolute;inset-inline-start:1rem;inset-block-start:-100px;padding-block:.6rem;padding-inline:1rem;background:var(--accent);color:var(--on-accent);border-radius:var(--radius);font-weight:700;text-decoration:none;z-index:100}
.skip:focus{inset-block-start:1rem}
.preview-bar{margin:0;padding:.4rem;background:#f59e0b;color:#000;text-align:center;font-size:.875rem}
.language-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5rem 1rem;margin:0;padding-block:.55rem;padding-inline:var(--gutter);background:var(--surface-2);color:var(--text);font-size:.92rem}
.language-banner p{margin:0}
.language-banner a{font-weight:700;color:var(--accent-text)}
.language-banner button{font:inherit;font-weight:700;background:none;border:1px solid var(--line);border-radius:var(--radius);color:inherit;padding-block:.2em;padding-inline:.7em;cursor:pointer}

.bar{position:sticky;inset-block-start:0;z-index:20;background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(14px) saturate(1.4);border-block-end:1px solid color-mix(in srgb,var(--line) 60%,transparent)}
.bar-inner{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem 1rem;min-block-size:var(--header-h);max-inline-size:var(--wrap);margin-inline:auto;padding-block:.5rem;padding-inline:var(--gutter)}
.bar-wide .bar-inner{max-inline-size:none}
.brand{font-family:var(--font-display);font-weight:800;font-size:1rem;letter-spacing:.06em;text-transform:uppercase;text-decoration:none;white-space:nowrap;max-inline-size:60vw;overflow:hidden;text-overflow:ellipsis}
.brand{display:flex;align-items:center}
.brand img{block-size:2.6rem;inline-size:auto;max-inline-size:min(18rem,55vw);object-fit:contain;object-position:0 50%}
.bar-cta{margin-inline-start:auto;min-block-size:2.5rem;padding-block:.35em;padding-inline:1em;font-size:.92rem}
.menu-cta{display:none}
.menu-toggle{display:none;align-items:center;gap:.6em;min-block-size:2.75rem;font:inherit;font-weight:700;background:none;border:1px solid var(--line);border-radius:var(--radius);padding-block:0;padding-inline:.9em;cursor:pointer;color:inherit}
.menu-toggle:hover{border-color:var(--muted)}
.menu-icon{position:relative;display:block;inline-size:1.1rem;block-size:2px;border-radius:1px;background:currentColor}
.menu-icon::before,.menu-icon::after{content:"";position:absolute;inset-inline:0;block-size:2px;border-radius:1px;background:currentColor;transition:transform .25s cubic-bezier(.2,.8,.2,1)}
.menu-icon::before{transform:translateY(-6px)}
.menu-icon::after{transform:translateY(6px)}
.menu-toggle[aria-expanded="true"] .menu-icon{background:transparent}
.menu-toggle[aria-expanded="true"] .menu-icon::before{transform:rotate(45deg)}
.menu-toggle[aria-expanded="true"] .menu-icon::after{transform:rotate(-45deg)}
.menu{display:flex;align-items:center;gap:.5rem 1.4rem;flex-wrap:wrap}
.menu ul{display:flex;gap:.5rem 1.4rem;list-style:none;margin:0;padding:0;flex-wrap:wrap}
.menu>ul{align-items:baseline}
.menu li{position:relative}
.menu a{text-decoration:none;color:var(--muted);font-weight:500;padding-block:.3em;border-block-end:2px solid transparent;transition:color .2s}
.menu a:hover{color:var(--text)}
.menu a[aria-current]{color:var(--text);border-block-end-color:var(--primary-icon)}
.menu button{font:inherit;font-weight:500;background:none;border:0;border-block-end:2px solid transparent;color:var(--muted);cursor:pointer;padding-block:.3em;padding-inline:0}
.menu button.current{color:var(--text);border-block-end-color:var(--primary-icon)}
.menu button::after{content:" ▾";font-size:.75em}
.menu button:hover,.menu button[aria-expanded="true"]{color:var(--text)}
.menu li ul{display:none;position:absolute;inset-block-start:100%;inset-inline-start:0;flex-direction:column;gap:.5rem;padding-block:.9rem;padding-inline:1rem;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);min-inline-size:12rem;z-index:21}
.menu li:hover>ul,.menu li:focus-within>ul,.menu button[aria-expanded="true"]+ul{display:flex}
.languages{position:relative;font-size:.85rem}
.languages summary{display:inline-flex;align-items:center;gap:.4em;font-weight:700;color:var(--muted);padding-block:.4em;padding-inline:.6em;border:1px solid var(--line);border-radius:var(--radius);letter-spacing:.04em;cursor:pointer;list-style:none}
.languages summary::-webkit-details-marker{display:none}
.languages summary:hover,.languages[open] summary{color:var(--text)}
.languages summary::after{content:"▾";font-size:.8em}
.languages[open] summary::after{content:"▴"}
.languages svg{fill:none;stroke:currentColor;stroke-width:1.6}
.menu .languages ul{position:absolute;inset-block-start:calc(100% + .4rem);inset-inline-end:0;flex-direction:column;flex-wrap:nowrap;gap:0;padding:.4rem;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);min-inline-size:10rem;z-index:21}
.menu .languages a{display:block;padding-block:.45em;padding-inline:.7em;border:0;border-radius:var(--radius);white-space:nowrap}
.menu .languages a:hover{background:var(--surface-2)}
.menu .languages a[aria-current]{color:var(--text);font-weight:700}
.menu .languages a[aria-current]::after{content:" ✓";color:var(--primary-icon)}
@media(min-width:900px){
.bar-inner{gap:2rem;flex-wrap:nowrap}
.menu{margin-inline-start:auto}
.bar-cta{margin-inline-start:0;order:3}
}
@media(max-width:899px){
.brand{flex:0 4 auto;margin-inline-end:auto}
.bar-cta{margin-inline-start:0;max-inline-size:50%}
.js .bar-inner{flex-wrap:nowrap}
.js .menu-toggle{display:inline-flex;flex-shrink:0}
.js .bar-cta{display:none}
.js .bar:has(.menu.is-open){background:var(--bg);backdrop-filter:none}
.js .menu{position:absolute;inset-block-start:100%;inset-inline:0;block-size:calc(100dvh - var(--header-h));overflow:auto;overscroll-behavior:contain;flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:0;padding-block:.25rem 2rem;padding-inline:var(--gutter);background:var(--bg);border-block-start:1px solid var(--line);visibility:hidden;opacity:0;transition:opacity .2s ease,visibility 0s .2s}
.js .menu.is-open{visibility:visible;opacity:1;transition:opacity .2s ease}
.js .menu>ul{flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:0}
.js .menu>ul>li{border-block-end:1px solid var(--line)}
.js .menu>ul>li>a,.js .menu>ul>li>button{display:flex;align-items:center;justify-content:space-between;gap:1rem;inline-size:100%;min-block-size:3.5rem;padding-block:.5rem;padding-inline:0;border:0;font-family:var(--font-display);font-size:1.2rem;font-weight:700;color:var(--text);text-align:start}
.js .menu>ul>li>a[aria-current],.js .menu>ul>li>button.current{border-inline-start:3px solid var(--primary-icon);padding-inline-start:.9rem}
.js .menu li ul,.js .menu li:hover>ul,.js .menu li:focus-within>ul{display:none;position:static;flex-direction:column;flex-wrap:nowrap;gap:0;min-inline-size:0;padding-block:0 .6rem;padding-inline:0;border:0;background:none}
.js .menu button[aria-expanded="true"]+ul{display:flex}
.js .menu li li a{display:flex;align-items:center;min-block-size:3rem;padding-block:0;padding-inline:1rem 0;border:0;font-size:1.05rem}
.js .menu .menu-cta{display:flex;margin-block-start:1.5rem;min-block-size:3.25rem;font-size:1.05rem;color:var(--on-primary);border:2px solid var(--primary)}
.js .menu .languages{margin-block-start:1.5rem;align-self:flex-start}
.js .menu .languages ul{position:static;margin-block-start:.4rem;min-inline-size:0;border:0;padding:0;background:none}
html.nav-open{overflow:hidden}
}

.colophon{background:var(--surface);color:var(--muted);font-size:.95rem}
.colophon-inner{display:grid;gap:1.25rem 3rem;max-inline-size:var(--wrap);margin-inline:auto;padding-block:clamp(2.5rem,6vw,4rem) 2rem;padding-inline:var(--gutter)}
.colophon-name{margin:0;font-family:var(--font-display);font-weight:800;font-size:1.25rem;color:var(--text);text-transform:uppercase;letter-spacing:.04em}
.colophon-name img{block-size:3.25rem;inline-size:auto;max-inline-size:min(22rem,80vw);object-fit:contain;object-position:0 50%}
.colophon nav{display:flex;flex-wrap:wrap;gap:.25rem 1.75rem}
.colophon nav a{display:inline-flex;align-items:center;min-block-size:2.25rem;color:var(--text);font-weight:600;text-decoration:none}
.colophon nav a:hover{color:var(--accent-text)}
.colophon .built-with,.colophon .colophon-consent{grid-column:1/-1}
.colophon .built-with{padding-block-start:1.25rem;border-block-start:1px solid var(--line)}
@media(min-width:900px){.colophon-inner{grid-template-columns:minmax(0,1fr) auto;align-items:start}.colophon-name,.colophon .md{grid-column:1}.colophon nav{grid-column:2;grid-row:1/span 2;display:grid;grid-template-columns:repeat(2,max-content);justify-content:end;align-content:start;gap:.1rem 3rem}}
.colophon .md>:first-child{margin-block-start:0}
.colophon .md>:last-child{margin-block-end:0}

.md{max-inline-size:68ch}
.md a{color:var(--accent-text)}
.md img{border-radius:var(--radius);margin-block:1em}
.md h3,.md h4,.md h5,.md h6{margin-block:1.4em .5em}
.md ul,.md ol{padding-inline-start:1.4em}
.md blockquote{margin-inline:0;padding-inline-start:1em;border-inline-start:3px solid var(--line);color:var(--muted)}
.md code{font-size:.9em;background:var(--surface);padding-block:.1em;padding-inline:.35em;border-radius:3px}
.md pre{overflow:auto;padding:1rem;background:var(--surface);border-radius:var(--radius)}
.md pre code{padding:0;background:none}
.md hr{border:0;border-block-start:1px solid var(--line);margin-block:2em}

.back{display:inline-block;margin-block-end:1.25rem;text-decoration:none;font-weight:700;color:var(--accent-text)}
.detail-grid{display:grid;gap:2rem}
@media(min-width:800px){.detail-grid{grid-template-columns:22rem minmax(0,1fr);align-items:start}}
.detail-image{border-radius:var(--radius);inline-size:100%;aspect-ratio:1;object-fit:cover}
.detail-place .detail-image{aspect-ratio:4/3}
.detail-ph{aspect-ratio:1;border-radius:var(--radius);display:grid;place-items:center;font-family:var(--font-display);font-weight:800;font-size:6rem;color:var(--surface-2);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface))}
.detail .display{font-size:clamp(2rem,5vw,3.8rem);margin-block-end:.4em}
.detail-facts{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem;margin-block:0 1.2rem}
.detail-facts dt{color:var(--muted)}
.detail-facts dd{margin:0;overflow-wrap:anywhere}
.detail-collection .detail-image{aspect-ratio:4/3}
.detail-text{margin-block:0 1.2rem;max-inline-size:65ch}
.detail-text p{margin-block:0 .9em}
.detail-pictures{display:flex;flex-wrap:wrap;gap:.5rem}
.detail-pictures img{inline-size:8rem;aspect-ratio:1;object-fit:cover;border-radius:var(--radius)}
.appearances{list-style:none;margin:0;padding:0;display:grid;gap:.4rem}
.appearances li{display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:baseline}
.appearances time{color:var(--accent-text);font-weight:700}
.appearance-what{font-weight:700}
.appearance-where,.appearance-tba{color:var(--muted)}
.appearances [data-cancelled] .appearance-what{text-decoration:line-through;color:var(--muted)}
.appearance-cancelled{display:inline-block;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.appearance-also{font-weight:400;color:var(--muted)}
.detail-kind{font-size:.85rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.detail-activities li{display:flex;flex-wrap:wrap;align-items:baseline;gap:.25rem .75rem}
.detail-role{color:var(--muted)}
.activity-sessions{margin-block-start:2rem}
.activity-times{gap:0;border-block-start:1px solid var(--line)}
.activity-times>li{padding-block:.75rem;border-block-end:1px solid var(--line)}
.activity-times .appearance-what{flex-basis:100%}
.appearance-with{flex-basis:100%}
.appearance-tags{font-size:.8rem;font-weight:700;color:var(--accent-text)}
.appearance-buy{font-size:.85rem;font-weight:700;padding-block:.25em;padding-inline:.8em;border:1px solid var(--primary-text);border-radius:var(--radius);color:var(--primary-text);text-decoration:none}
.appearance-buy:hover{background:var(--primary);color:var(--on-primary)}
.appearance-buy.is-sold-out{border-color:var(--line);color:var(--muted);background:none}
.activity-times [data-cancelled] .appearance-what,.activity-times>li[data-cancelled] time{text-decoration:line-through;color:var(--muted)}
.detail-article .wrap{max-inline-size:52rem}
.article-cover{inline-size:100%;border-radius:var(--radius);margin-block:1.5rem}
.not-found-code{margin:0;font-family:var(--font-display);font-weight:800;font-size:clamp(4rem,16vw,10rem);line-height:1;color:var(--surface-2)}

@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}}
[data-motion="off"] *,[data-motion="off"] *::before,[data-motion="off"] *::after{animation:none!important;transition:none!important}
@media only print{.skip,.preview-bar,.basket-link-bar,.language-banner,.menu-toggle,.menu,.bar-cta{display:none!important}.bar{position:static}}
`;
