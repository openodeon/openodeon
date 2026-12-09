/**
 * `collection@1`: cards on the surface colour, the picture on top (`grid`), or rows between rules
 * with a square picture beside the texts (`list`). A block whose items have no picture has no
 * picture column (`collection-bare`). A card whose title links to the item's page is a card link
 * (`data-card`), as a place's is.
 */
export const collectionCss = `
.collection-items{list-style:none;margin:0;padding:0;display:grid;gap:.8rem}
.collection-grid .collection-items{grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr))}
.collection-item{display:grid;grid-template-rows:auto 1fr;min-inline-size:0;background:var(--surface);border-radius:var(--radius);overflow:hidden}
.collection-bare .collection-item{grid-template-rows:1fr}
.collection-image,.collection-ph{inline-size:100%;aspect-ratio:16/9;object-fit:cover}
.collection-ph{display:grid;place-items:center;font-family:var(--font-display);font-weight:800;font-size:clamp(2.5rem,6vw,4rem);color:var(--surface-2);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface))}
.collection-body{display:flex;flex-direction:column;gap:.35rem;min-inline-size:0;padding-block:.9rem 1.1rem;padding-inline:1rem}
.collection-title{font-size:clamp(1.05rem,1.6vw,1.3rem);line-height:1.15;margin:0;overflow-wrap:anywhere}
.collection-subtitle{margin:0;color:var(--muted);font-weight:700;font-size:.92rem}
.collection-text{color:var(--muted);font-size:.92rem;line-height:1.45}
.collection-text p{margin:0}
.collection-text p+p{margin-block-start:.6em}
.collection-grid .collection-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.collection-fields{margin-block:.4rem 0;margin-inline:0;font-size:.88rem}
.collection-fields div{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;padding-block:.35rem;border-block-start:1px solid var(--line)}
.collection-fields dt{color:var(--muted)}
.collection-fields dd{margin:0;font-weight:700;text-align:end;overflow-wrap:anywhere}
.collection-title a{text-decoration:none}
.collection-grid .collection-item{transition:transform .25s ease}
.collection-grid .collection-item:has([data-card-link]):hover{transform:translateY(-2px)}
.collection-item:has([data-card-link]):hover .collection-title{color:var(--accent-text)}
.collection-fields a,.collection-link a{position:relative;z-index:2;color:var(--accent-text);font-weight:700;text-decoration:none}
.collection-fields a:hover,.collection-link a:hover{text-decoration:underline}
.collection-link{margin-block:auto 0;margin-inline:0;padding-block-start:.5rem;font-size:.92rem}
.collection-list .collection-items{gap:0;border-block-start:1px solid var(--line)}
.collection-list .collection-item{grid-template-rows:none;grid-template-columns:6rem minmax(0,1fr);column-gap:1rem;align-items:start;border-radius:0;background:none;border-block-end:1px solid var(--line);padding-block:1rem}
.collection-list.collection-bare .collection-item{grid-template-columns:minmax(0,1fr)}
.collection-list .collection-image,.collection-list .collection-ph{aspect-ratio:1;border-radius:var(--radius)}
.collection-list .collection-ph{font-size:2rem}
.collection-list .collection-body{padding:0}
.collection-list .collection-text{max-inline-size:65ch}
.collection-list .collection-fields{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem}
.collection-list .collection-fields div{justify-content:start;gap:.4rem;padding:0;border:0}
.collection-list .collection-fields dd{text-align:start}
.collection-list .collection-link{padding-block-start:.25rem}
@media(min-width:600px){.collection-list .collection-item{grid-template-columns:9rem minmax(0,1fr);column-gap:1.5rem}}
`;
