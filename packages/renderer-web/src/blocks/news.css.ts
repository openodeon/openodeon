/** `news@1`: rows with the date beside the text (`list`), or cards with the cover on top (`grid`). */
export const newsCss = `
.news-items{list-style:none;margin:0;padding:0}
.news-title{font-family:var(--font-body);font-weight:700;font-size:1.15rem;line-height:1.25;letter-spacing:0;margin:0}
.news-title a{text-decoration:none}
.news-item:has([data-card-link]):hover .news-title{color:var(--accent-text)}
.news-excerpt{margin:0;color:var(--muted);font-size:.95rem}
.news-date{font-weight:700;font-size:.8rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.news-list .news-items{border-block-start:1px solid var(--line)}
.news-list .news-item{border-block-end:1px solid var(--line);padding-block:1.1rem}
.news-list .news-body{display:grid;gap:.3rem 2rem}
@media(min-width:720px){
.news-list .news-body{grid-template-columns:11rem minmax(0,1fr)}
.news-list .news-date{grid-row:span 2;padding-block-start:.15rem}
.news-list .news-title,.news-list .news-excerpt{grid-column:2}
}
.news-grid .news-items{display:grid;gap:.8rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))}
.news-grid .news-items{gap:1.6rem 1rem}
.news-grid .news-item{display:grid;align-content:start;min-inline-size:0}
.news-cover,.news-ph{inline-size:100%;aspect-ratio:3/2;object-fit:cover;border-radius:var(--radius);transition:filter .25s ease-out}
.news-ph{display:grid;place-items:center;font-family:var(--font-display);font-weight:800;font-size:clamp(2.5rem,6vw,4rem);color:var(--surface-2);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface))}
.news-grid .news-body{display:grid;gap:.4rem;min-inline-size:0;padding-block:.9rem 0}
.news-grid .news-title{font-size:1.25rem}
.news-grid .news-date{color:var(--accent-text)}
.news-grid .news-excerpt{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.news-grid .news-item:has([data-card-link]):hover :is(.news-cover,.news-ph){filter:brightness(1.08)}
`;
