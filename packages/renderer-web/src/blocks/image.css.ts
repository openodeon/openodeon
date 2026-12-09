/**
 * `image@1`: figures in a grid, or in a row that scrolls sideways and snaps. The carousel's
 * buttons sit at the inline start and end.
 * The row is as wide as the page and its first slide starts where the page's wrap does.
 *
 * The viewer is the whole screen, black whatever the theme, as in the apps: a row of one image a
 * page, fitted to the screen, that snaps, the position and the close button over its top, and a button at each side where
 * a pointer hovers (a finger swipes).
 */
export const imageCss = `
.image-list{display:grid;gap:1.2rem .8rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr))}
.image-single .image-list{grid-template-columns:1fr}
.image-item{margin:0}
.image-item img{inline-size:100%;border-radius:var(--radius)}
.image-grid img,.image-carousel img{aspect-ratio:4/3;object-fit:cover}
.image-item figcaption{margin-block-start:.5rem;color:var(--muted);font-size:.85rem}
.image-carousel-wrap{position:relative}
.image-track{display:flex;gap:1rem;overflow:auto;scroll-snap-type:inline mandatory;--image-edge:max(var(--gutter),calc((100% - var(--wrap))/2 + var(--gutter)));scroll-padding-inline:var(--image-edge);padding-block:.25rem 1rem;padding-inline:var(--image-edge);overscroll-behavior-inline:contain;scrollbar-width:thin;scrollbar-color:var(--surface-2) transparent}
.image-track:focus-visible{outline-offset:-3px}
.image-track>*{flex:0 0 min(80%,32rem);scroll-snap-align:start}
.image-carousel-button{position:absolute;inset-block-start:calc(50% - 2rem);display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;padding:0;border:1px solid var(--line);border-radius:50%;background:color-mix(in srgb,var(--bg) 80%,transparent);color:var(--text);font:inherit;font-size:1.5rem;line-height:1;cursor:pointer;z-index:2;backdrop-filter:blur(6px)}
.image-carousel-button:hover{border-color:var(--accent-icon);color:var(--accent-icon)}
.image-carousel-previous{inset-inline-start:.6rem}
.image-carousel-next{inset-inline-end:.6rem}
.section .image-track{padding-inline:0;scroll-padding-inline:0}
.image-open{display:block;cursor:zoom-in}
html:has(.image-viewer[open]){overflow:hidden;scrollbar-gutter:stable}
.image-viewer{inline-size:100vw;max-inline-size:none;block-size:100dvh;max-block-size:none;margin:0;padding:0;border:0;background:#000;color:#fff;overflow:hidden}
.image-viewer::backdrop{background:#000}
.image-viewer-track{display:flex;block-size:100%;overflow:auto;scroll-snap-type:inline mandatory;overscroll-behavior:contain;scrollbar-width:none}
.image-viewer-track::-webkit-scrollbar{display:none}
.image-viewer-track>*{flex:0 0 100%;display:grid;place-items:center;block-size:100%;scroll-snap-align:center;scroll-snap-stop:always}
.image .image-viewer-track img{inline-size:100%;block-size:100%;aspect-ratio:auto;object-fit:contain;border-radius:0}
.image-viewer-bar{position:absolute;inset-block-start:0;inset-inline:0;z-index:2;display:flex;align-items:center;gap:1rem;padding:.6rem}
.image-viewer-bar form{margin-inline-start:auto}
.image-viewer-position{margin:0;padding-inline:.8rem;border-radius:2rem;background:rgb(40 40 40/.7);font-size:.9rem;font-weight:600;line-height:2.25rem;font-variant-numeric:tabular-nums}
.image-viewer-button{display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;padding:0;border:0;border-radius:50%;background:rgb(40 40 40/.7);color:inherit;font:inherit;font-size:1.5rem;line-height:1;cursor:pointer}
.image-viewer-button:hover{background:rgb(90 90 90/.8)}
.image-viewer-button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.image-viewer-previous,.image-viewer-next{position:absolute;inset-block-start:calc(50% - 1.375rem);z-index:2}
.image-viewer-previous{inset-inline-start:.6rem}
.image-viewer-next{inset-inline-end:.6rem}
@media (hover:none){.image-viewer-previous,.image-viewer-next{display:none}}
@media only print{.image-viewer{display:none}}
`;
