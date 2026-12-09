/** `places@1`: cards (`grid`), rows with a square picture (`list`, and `map` under its map). */
export const placesCss = `
.places-group+.places-group{margin-block-start:2rem}
.places-kind{font-size:1.25rem;margin-block:0 .75rem}
.places-items{list-style:none;margin:0;padding:0;display:grid;gap:.8rem}
.places-grid .places-items{grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))}
.places-item{display:grid;align-content:start;min-inline-size:0;background:var(--surface);border-radius:var(--radius);overflow:hidden;transition:transform .25s ease}
.places-image,.places-ph{inline-size:100%;aspect-ratio:3/2;object-fit:cover}
.places-ph{display:grid;place-items:center;font-family:var(--font-display);font-weight:800;font-size:clamp(2.5rem,6vw,4rem);color:var(--surface-2);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface))}
.places-body{display:grid;gap:.25rem;min-inline-size:0;padding-block:.9rem 1.1rem;padding-inline:1rem}
.places-name{font-size:clamp(1.05rem,1.6vw,1.3rem);line-height:1.15;margin:0}
.places-name a{text-decoration:none}
.places-excerpt{margin-block:.2rem 0;margin-inline:0;color:var(--muted);font-size:.92rem;line-height:1.45}
.places-map-link{margin-block:.3rem 0;margin-inline:0;font-size:.92rem}
.places-map-link a{position:relative;z-index:2;color:var(--accent-text);font-weight:700;text-decoration:none}
.places-map-link a:hover{text-decoration:underline}
.places-grid .places-item:has([data-card-link]):hover{transform:translateY(-2px)}
.places-item:has([data-card-link]):hover .places-name{color:var(--accent-text)}
.places-list .places-items,.places-map .places-items{gap:0;border-block-start:1px solid var(--line)}
.places-list .places-item,.places-map .places-item{grid-template-columns:6rem minmax(0,1fr);column-gap:1rem;align-items:start;border-radius:0;background:none;border-block-end:1px solid var(--line);padding-block:.9rem}
.places-list .places-image,.places-list .places-ph,.places-map .places-image,.places-map .places-ph{aspect-ratio:1;border-radius:var(--radius)}
.places-list .places-ph,.places-map .places-ph{font-size:2rem}
.places-list .places-body,.places-map .places-body{padding:0}
.places-list .places-excerpt,.places-map .places-excerpt{max-inline-size:60ch}
@media(min-width:600px){.places-list .places-item,.places-map .places-item{grid-template-columns:9rem minmax(0,1fr);column-gap:1.5rem}}
`;
