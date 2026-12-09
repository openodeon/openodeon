/** `tickets@1`: a card per ticket type, the buy button at the bottom so a row lines up, or one button. */
export const ticketsCss = `
.tickets-text{max-inline-size:60ch;color:var(--muted);margin-block:0 1.2rem}
.tickets-types{list-style:none;margin:0;padding:0;display:grid;gap:.8rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))}
.tickets-type{display:flex;flex-direction:column;gap:.6rem;min-inline-size:0;padding-block:1.5rem;padding-inline:1.5rem;background:var(--surface);border-radius:var(--radius);box-shadow:inset 0 0 0 1px var(--line)}
.tickets-highlight{box-shadow:inset 0 0 0 2px var(--primary-icon);background:color-mix(in srgb,var(--primary) 9%,var(--surface))}
.tickets-name{font-size:clamp(1.05rem,1.6vw,1.3rem);line-height:1.15;margin:0}
.tickets-price{margin:0;display:flex;align-items:baseline;gap:.4em;flex-wrap:wrap}
.tickets-price b{font-family:var(--font-display);font-weight:800;font-size:clamp(1.6rem,3vw,2.2rem);color:var(--accent-text);line-height:1}
.tickets-price small{color:var(--muted);font-size:.85rem}
.tickets-details{margin:0;color:var(--muted);font-size:.95rem;white-space:pre-line}
.tickets-action{margin-block:auto 0;margin-inline:0;padding-block-start:.6rem}
.tickets-action .cta{white-space:normal}
.tickets-state{display:inline-block;padding-block:.2em;padding-inline:.6em;border-radius:var(--radius);background:var(--surface-2);color:var(--text);font-size:.8rem;font-weight:700;letter-spacing:.02em}
.tickets-comingSoon{background:color-mix(in srgb,var(--accent) 22%,var(--surface))}
.tickets-soldOut{background:none;box-shadow:inset 0 0 0 1px var(--line);color:var(--muted)}
.tickets-type[data-availability="soldOut"] .tickets-price b{color:var(--muted);text-decoration:line-through}
.tickets-cta{margin:0}
.tickets-shop-frame{display:block;inline-size:100%;block-size:520px;border:0;border-radius:var(--radius);background:#fff;color-scheme:light}
.tickets-shop-open{margin-block:.75rem 0;font-size:.9rem}
.tickets-shop-open a{color:var(--muted)}
.tickets-shop-open a:hover{color:var(--text)}
.tickets-button .cta{min-block-size:3rem;font-size:1.05rem}
.tickets-sale-list{list-style:none;margin-block:0 1.2rem;margin-inline:0;padding:0;display:grid;gap:.6rem}
.tickets-sale-type{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:.6rem 1.2rem;padding-block:1rem;padding-inline:1.2rem;background:var(--surface);border-radius:var(--radius);box-shadow:inset 0 0 0 1px var(--line)}
.tickets-sale-about{display:grid;gap:.3rem;min-inline-size:0}
.tickets-sale-days{margin:0;color:var(--muted);font-size:.9rem}
.tickets-sale-type .tickets-price b{font-size:clamp(1.2rem,2vw,1.5rem)}
.tickets-sale-type .tickets-action{margin:0;padding:0}
.tickets-sale-quantity{margin:0;display:flex;align-items:center;gap:.5rem}
.tickets-sale-quantity label{font-size:.9rem;color:var(--muted)}
.tickets-sale-quantity input{inline-size:4.5rem;min-block-size:2.75rem;padding-inline:.6rem;font:inherit;color:var(--text);background:var(--bg);border:1px solid color-mix(in srgb,var(--muted) 65%,transparent);border-radius:var(--radius)}
.tickets-stepper{display:inline-flex;align-items:center;gap:.25rem}
.tickets-step{display:none}
.js .tickets-sale-quantity label{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.js .tickets-step{display:inline-grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;padding:0;border:1px solid color-mix(in srgb,var(--muted) 65%,transparent);border-radius:999px;background:var(--bg);color:var(--text);font:inherit;font-size:1.35rem;font-weight:700;line-height:1;cursor:pointer;touch-action:manipulation}
.js .tickets-step:hover:not(:disabled){border-color:var(--text)}
.js .tickets-step:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.js .tickets-step:disabled{opacity:.35;cursor:default}
.js .tickets-stepper input{inline-size:2.75rem;padding-inline:0;border-color:transparent;background:transparent;text-align:center;font-weight:700;font-variant-numeric:tabular-nums;-moz-appearance:textfield;appearance:textfield}
.js .tickets-stepper input::-webkit-inner-spin-button,.js .tickets-stepper input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.tickets-sale-type[data-chosen]{box-shadow:inset 0 0 0 2px var(--text)}
.tickets-sale-foot{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem 1.5rem}
.tickets-sale-sum{display:flex;flex-wrap:wrap;align-items:baseline;gap:.25rem 1rem;margin:0;font-variant-numeric:tabular-nums}
.tickets-sale-sum b{font-size:1.1rem}
.tickets-sale-clear{display:inline-flex;align-items:center;min-block-size:2.75rem;padding-block:0;padding-inline:.25rem;border:0;background:none;color:var(--text);font:inherit;font-weight:600;text-decoration:underline;text-underline-offset:.2em;cursor:pointer}
.tickets-sale-clear:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tickets-sale-note{margin-block:.75rem 0;color:var(--muted);font-size:.9rem;max-inline-size:60ch}
.js .tickets-step{transition:transform 120ms ease-out,border-color 120ms ease}
.js .tickets-step:active:not(:disabled){transform:scale(.96)}
[data-motion="off"] .tickets-step{transition:none}
@media (max-width:36rem){.tickets-sale-type{grid-template-columns:minmax(0,1fr) auto}.tickets-sale-about{grid-column:1/-1}}
`;
