/**
 * `cards@1`. Over a photo the layer is dark and the text light, whatever the theme, as in the
 * hero. Links inside a card's text stay above the card's own link.
 */
export const cardsCss = `
.cards-items{list-style:none;margin:0;padding:0;display:grid;gap:.8rem}
.cards-card{position:relative;isolation:isolate;overflow:hidden;display:grid;align-content:end;border-radius:var(--radius);background:radial-gradient(circle at 30% 20%,var(--surface-2),var(--surface));--cards-scrim:#0a0a0a;--cards-on-photo:#fff;--cards-accent:color-mix(in srgb,var(--accent) 55%,#fff)}
.cards-photo{min-block-size:20rem}
.cards-list .cards-photo{min-block-size:24rem}
.cards-card>picture>img,.cards-card>img{position:absolute;inset:0;z-index:-2;inline-size:100%;block-size:100%;object-fit:cover;transition:transform .6s cubic-bezier(.2,.7,.2,1)}
.cards-card:has([data-card-link]):hover>picture>img,.cards-card:has([data-card-link]):hover>img{transform:scale(1.04)}
.cards-photo::before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(to top,color-mix(in srgb,var(--cards-scrim) 88%,transparent),color-mix(in srgb,var(--cards-scrim) 62%,transparent) 38%,color-mix(in srgb,var(--cards-scrim) 12%,transparent) 75%)}
.cards-body{display:grid;gap:.7rem;justify-items:start;padding:clamp(1.2rem,3vw,2rem)}
.cards-photo .cards-body{text-shadow:0 1px 12px color-mix(in srgb,var(--cards-scrim) 55%,transparent)}
.cards-photo .cards-body .cta{text-shadow:none}
.cards-photo .cards-body{color:var(--cards-on-photo);--text:var(--cards-on-photo);--muted:color-mix(in srgb,var(--cards-on-photo) 80%,transparent);--accent:var(--cards-accent);--accent-text:var(--cards-accent);--accent-icon:var(--cards-accent)}
.cards-heading{font-size:clamp(1.3rem,2.4vw,1.9rem);margin:0}
.cards-body .md{max-inline-size:44ch}
.cards-body .md>*{margin-block:0 .5em}
.cards-body .md>:last-child{margin-block-end:0}
.cards-body .md a{position:relative;z-index:2}
.cards-photo .md a{color:inherit}
.cards-body .cta{white-space:normal}
@media(min-width:720px){.cards-grid .cards-items{grid-template-columns:1fr 1fr}}
`;
