/**
 * `sponsors@1`: logos by tier (`tiers`) or in one row (`strip`). A logo has the height of its row
 * and the width that follows from it: an SVG with a viewBox and no size of its own has no width to
 * start from, so with maxima alone it is laid out at nothing.
 */
export const sponsorsCss = `
.sponsors-tier+.sponsors-tier{margin-block-start:2.25rem}
.sponsors-tier-name{font-family:var(--font-body);font-weight:700;font-size:.8rem;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-block:0 1rem}
.sponsors-logos{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;align-items:center;gap:1rem 1.25rem}
.sponsors-logo a{display:block;text-decoration:none}
.sponsors-logo img{inline-size:auto;block-size:3.5rem;max-inline-size:12rem;object-fit:contain;border-radius:calc(var(--radius)/2);transition:transform .2s ease-out}
.sponsors-logo a:hover img,.sponsors-logo a:focus-visible img{transform:translateY(-2px)}
.sponsors-name{font-weight:700;color:var(--muted)}
.sponsors-logo a:hover .sponsors-name{color:var(--text)}
.sponsors-tier-first .sponsors-logo img{max-inline-size:18rem;block-size:5.5rem}
.sponsors-tier-first .sponsors-name{font-size:1.25rem}
.sponsors-strip .sponsors-logos{gap:.75rem 1rem}
.sponsors-strip .sponsors-logo img{max-inline-size:10rem;block-size:3rem}
`;
