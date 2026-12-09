/** `activities@1`: cards with a square picture (`grid`), rows with a thumbnail (`list`). */
export const activitiesCss = `
.activities-head{display:flex;align-items:baseline;justify-content:space-between;column-gap:1rem;flex-wrap:wrap;margin-block-end:1.4rem}
.activities-head>:is(h1,h2){margin-block-end:0}
.activities-all{flex:none;display:inline-flex;align-items:center;min-block-size:2.75rem;font-weight:700;color:var(--accent-text);text-decoration:none;white-space:nowrap}
.activities-all span{display:inline-block;margin-inline-start:.35em;transition:transform .2s ease-out}
.activities-all:hover span{transform:translateX(.25em)}
@media(max-width:719px){.activities-preview.activities-grid .activities-items{display:flex;overflow:auto hidden;scroll-snap-type:inline mandatory;scrollbar-width:none;margin-inline:calc(var(--gutter,1rem)*-1);padding-inline:var(--gutter,1rem);scroll-padding-inline:var(--gutter,1rem)}.activities-preview.activities-grid .activities-items::-webkit-scrollbar{display:none}.activities-preview.activities-grid .activities-item{flex:none;inline-size:min(16rem,72%);scroll-snap-align:start}}
.activities-items{list-style:none;margin:0;padding:0;display:grid;gap:.8rem}
.activities-grid .activities-items{grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:.6rem}
@media(min-width:720px){.activities-grid .activities-items{grid-template-columns:repeat(auto-fill,minmax(13rem,1fr));gap:1.6rem .8rem}}
.activities-item{display:grid;align-content:start;min-inline-size:0}
.activities-image,.activities-ph{inline-size:100%;aspect-ratio:1;object-fit:cover;border-radius:var(--radius);transition:filter .25s ease-out}
.activities-ph{display:grid;place-items:center;font-family:var(--font-display);font-weight:800;font-size:clamp(2.5rem,6vw,4rem);color:var(--surface-2);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface))}
.activities-body{display:grid;gap:.25rem;min-inline-size:0;padding-block:.8rem 0}
.activities-body p{margin:0}
.activities-type{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:var(--accent-text)}
.activities-title{font-family:var(--font-display);font-weight:800;font-size:clamp(1rem,1.3vw,1.15rem);line-height:1.2;letter-spacing:-.01em;text-wrap:balance}
.activities-title a{text-decoration:none}
.activities-who,.activities-next{color:var(--muted);font-size:.88rem;line-height:1.45}
.activities-grid .activities-who{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.activities-times{color:var(--muted);font-size:.8rem;font-weight:700}
.activities-item:has([data-card-link]):hover :is(.activities-image,.activities-ph){filter:brightness(1.08)}
.activities-item:has([data-card-link]):hover .activities-title{color:var(--accent-text)}
.activities-list .activities-items{gap:0;border-block-start:1px solid var(--line)}
.activities-list .activities-item{grid-template-columns:4.5rem minmax(0,1fr);column-gap:1rem;align-items:center;border-block-end:1px solid var(--line);padding-block:.9rem}
.activities-list .activities-ph{font-size:1.5rem}
.activities-list .activities-body{padding:0}
@media(min-width:600px){.activities-list .activities-item{grid-template-columns:6rem minmax(0,1fr);column-gap:1.5rem}}
`;
