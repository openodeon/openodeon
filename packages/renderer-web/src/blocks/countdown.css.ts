/**
 * `countdown@1`: a quiet band. `blocks` stacks the digits in boxes over the text; `inline` is
 * one wrapping row. The clock is hidden until the client runtime fills it.
 */
export const countdownCss = `
.countdown{padding-block:1.6rem;border-block-end:1px solid var(--line)}
.hero-poster+.countdown{border-block-start:1px solid var(--line)}
.countdown-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:.75rem 2rem}
.countdown .countdown-heading{font-family:var(--font-body);font-weight:500;font-size:1rem;letter-spacing:0;line-height:1.5;color:var(--muted);margin:0}
.countdown-clock{display:flex;flex-wrap:wrap;gap:.5rem 1.6rem;align-items:baseline}
.countdown-unit{display:inline-flex;align-items:baseline;gap:.4rem}
.countdown-unit b{font-family:var(--font-display);font-weight:800;font-size:clamp(2rem,5vw,3.2rem);line-height:1;color:var(--accent-text);font-variant-numeric:tabular-nums}
.countdown-unit small{color:var(--muted);font-size:.85rem}
.countdown-text,.countdown-date{margin:0}
.countdown-date{color:var(--muted)}
.countdown-blocks{padding-block:clamp(2rem,5vw,3.5rem);border:0;background:var(--surface)}
.countdown-blocks .countdown-row{flex-direction:column;align-items:center;gap:1.1rem;text-align:center}
.countdown-blocks .countdown-heading{font-weight:700;font-size:.85rem;letter-spacing:.14em;text-transform:uppercase}
.countdown-blocks .countdown-clock{gap:clamp(.5rem,2vw,1rem);justify-content:center}
.countdown-blocks .countdown-unit{flex-direction:column;align-items:center;gap:.5rem;min-inline-size:clamp(5.2rem,22vw,9rem);padding-block:clamp(1rem,3vw,1.6rem) clamp(.8rem,2vw,1.2rem);padding-inline:.8rem;background:var(--bg);border-radius:var(--radius)}
.countdown-blocks .countdown-unit b{font-size:clamp(2.4rem,7vw,4.5rem)}
.countdown-blocks .countdown-unit small{font-size:.8rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.countdown-blocks .countdown-text{font-size:clamp(1.05rem,1.6vw,1.3rem)}
`;
