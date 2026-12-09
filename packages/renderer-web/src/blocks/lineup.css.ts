/**
 * `lineup@1`: cards (`grid`), a wall of names (`list`) and compact rows (`directory`). A card is
 * its photograph with the name over its foot, light on a dark fade whatever the theme. A preview
 * (`lineup-preview`) has cards of one size, in a row that scrolls sideways on a phone.
 */
export const lineupCss = `
.lineup-set+.lineup-set{margin-block-start:2rem}
.lineup-group{font-size:1.25rem;margin-block:0 .75rem}
.lineup-cards{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-flow:dense;gap:.6rem}
@media(min-width:720px){.lineup-cards{grid-template-columns:repeat(auto-fill,minmax(12rem,1fr));gap:.8rem}}
.lineup-card{display:grid;min-inline-size:0;background:var(--surface);border-radius:var(--radius);overflow:hidden;isolation:isolate;--lineup-scrim:#0a0a0a;--lineup-on-photo:#fff}
.lineup-card :is(.lineup-image,.lineup-ph,.lineup-text){grid-area:1/1}
.lineup-headliner{grid-column:span 2}
@media(min-width:720px){.lineup-headliner{grid-row:span 2}}
.lineup-preview .lineup-headliner{grid-column:auto;grid-row:auto}
.lineup-image,.lineup-ph{inline-size:100%;block-size:100%;aspect-ratio:3/4;object-fit:cover;object-position:50% 25%;transition:transform .5s cubic-bezier(.2,.7,.2,1)}
@media(max-width:719px){.lineup:not(.lineup-preview) .lineup-headliner :is(.lineup-image,.lineup-ph){aspect-ratio:3/2}}
.lineup-ph{display:grid;place-items:center;font-family:var(--font-display);font-weight:800;font-size:clamp(3rem,9vw,7rem);color:var(--surface-2);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface))}
.lineup-text{display:grid;gap:.2rem;min-inline-size:0;padding-block:.7rem .9rem;padding-inline:.9rem}
.lineup-card .lineup-text{align-self:end;z-index:1;padding-block:3.5rem .9rem;padding-inline:1rem;color:var(--lineup-on-photo);background:linear-gradient(to top,color-mix(in srgb,var(--lineup-scrim) 82%,transparent),color-mix(in srgb,var(--lineup-scrim) 55%,transparent) 45%,transparent);text-wrap:balance}
.lineup-card .lineup-days{color:color-mix(in srgb,var(--lineup-on-photo) 85%,transparent)}
.lineup-name{font-family:var(--font-display);font-weight:800;font-size:clamp(.95rem,1.3vw,1.15rem);line-height:1.1;overflow-wrap:break-word;hyphens:auto}
.lineup-name a,.lineup-names a{text-decoration:none}
.lineup-headliner .lineup-name{font-size:clamp(1.2rem,2vw,1.8rem)}
.lineup-preview .lineup-name{font-size:clamp(.95rem,1.3vw,1.15rem)}
.lineup-days{color:var(--accent-text);font-size:.8rem;font-weight:700}
.lineup-card:has(a):hover :is(.lineup-image,.lineup-ph){transform:scale(1.045)}
.lineup-row:has(a):hover .lineup-name,.lineup-names a:hover{color:var(--accent-text)}
@media(max-width:719px){.lineup-preview .lineup-cards{display:flex;overflow:auto hidden;scroll-snap-type:inline mandatory;scrollbar-width:none;margin-inline:calc(var(--gutter,1rem)*-1);padding-inline:var(--gutter,1rem);scroll-padding-inline:var(--gutter,1rem)}.lineup-preview .lineup-cards::-webkit-scrollbar{display:none}.lineup-preview .lineup-card{flex:none;inline-size:min(13rem,62%);scroll-snap-align:start}}
.lineup-names{list-style:none;margin-block:0;margin-inline:0;padding:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:.2em .9em;font-family:var(--font-display);font-weight:800;line-height:1.15}
.lineup-rank-1{font-size:clamp(1.8rem,5vw,4rem);text-transform:uppercase}
.lineup-rank-2{font-size:clamp(1.2rem,2.8vw,2rem)}
.lineup-rank-3{font-size:clamp(.95rem,1.6vw,1.2rem);font-family:var(--font-body);font-weight:500;color:var(--muted)}
.lineup-names .lineup-days{margin-inline-start:.5em;font-family:var(--font-body);text-transform:none}
.lineup-index{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr));column-gap:1.5rem}
.lineup-row{display:grid;grid-template-columns:3rem minmax(0,1fr);gap:.75rem;align-items:center;padding-block:.5rem;border-block-end:1px solid var(--line)}
.lineup-row .lineup-image,.lineup-row .lineup-ph{aspect-ratio:1;border-radius:var(--radius)}
.lineup-row .lineup-ph{font-size:1.25rem}
.lineup-row .lineup-text{padding:0}
.lineup-row .lineup-name{font-family:var(--font-body);font-weight:700;font-size:1rem;line-height:1.3}
`;
