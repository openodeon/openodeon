/**
 * `section@1`: a band that holds blocks, stacked or side by side, on an optional background. The
 * section's own `.wrap.section-inner` keeps the page's gutter, and the wraps of the blocks inside
 * it lose theirs.
 *
 * The accent band paints itself with the theme's accent, and the blocks inside it read the colours
 * swapped. The swap is on the inner wrap, from `--band` and `--on-band`: a rule that both paints
 * with `var(--accent)` and sets `--accent` paints with the value it sets, since a custom property
 * holds on the element that declares it.
 */
export const sectionCss = `
.section-surface{background:var(--surface)}
.section-accent{--band:var(--accent);--on-band:var(--on-accent);background:var(--band);color:var(--on-band)}
.section-accent>.section-inner{--text:var(--on-band);--muted:var(--on-band);--line:color-mix(in srgb,var(--on-band) 30%,transparent);--accent:var(--on-band);--on-accent:var(--band);--primary:var(--on-band);--on-primary:var(--band);--primary-text:var(--on-band);--primary-icon:var(--on-band);--accent-text:var(--on-band);--accent-icon:var(--on-band);--surface:color-mix(in srgb,var(--on-band) 10%,transparent);--surface-2:color-mix(in srgb,var(--on-band) 20%,transparent)}
.section-inner{display:grid;gap:clamp(1.5rem,4vw,3rem)}
.section-stack>.section-inner{gap:1.5rem}
.section-stack>.section-inner:has(.richtext-centered) .block-button{text-align:center}
.section-accent .cta{border-color:var(--on-band)}
.section-inner>*{min-inline-size:0}
.section .band{padding-block:0;border:0}
.section-inner .wrap{max-inline-size:none;padding-inline:0}
@media(min-width:720px){.section-columns>.section-inner{grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));align-items:start}.section-columns>.section-inner:has(>.richtext+.image-single:last-child){align-items:center}.section-columns>.section-inner:has(>.block-button){grid-template-columns:repeat(2,minmax(0,1fr));row-gap:1.5rem}.section-columns>.section-inner:has(>.block-button)>:first-child{grid-column:1;align-self:end}.section-columns>.section-inner:has(>.block-button)>:not(:first-child,.block-button){grid-column:2;grid-row:1/span 2;align-self:center}.section-columns>.section-inner>.block-button{grid-column:1;align-self:start}}
`;
