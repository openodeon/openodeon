/**
 * `form@1`: a form on a card (`card`) or bare (`inline`), its steps, its outcome notices and its
 * field errors.
 *
 * - Every colour is a token of the theme. A control's edge is `--form-edge`, the muted colour
 *   thinned, so it stands out from the ground more than a rule (`--line`) does.
 * - A control is 3rem tall at least, and a toggle or a checkbox row 2.75rem: nothing to tap is
 *   under 44px.
 * - What a refused control says is not said by colour: its edge is twice as thick and in the
 *   text's colour, and its message is bold under a mark.
 * - A radio card and a toggle are labels over real inputs. The radio button shows inside its card;
 *   a toggle's checkbox is under it, and the toggle shows a check mark when on.
 * - A long word is hyphenated, and one longer than the form is wide breaks where it must
 *   (`hyphens:auto` and `overflow-wrap:anywhere` on the
 *   box), so no label, choice or button is wider than the page. A toggle's corners are half its
 *   one-line height: a pill on one line, a rounded card when its label wraps.
 * - The dropdown's chevron and the toggle's check mark are drawn with two physical borders and a
 *   rotation: a glyph has one shape in both writing directions.
 */
export const formCss = `
.form-box{max-inline-size:36rem;overflow-wrap:anywhere;hyphens:auto}
.form-dark{color-scheme:dark}
.form-card .form-box{padding:clamp(1.25rem,4vw,2.25rem);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius)}
.form-fields{--form-field:var(--surface);--form-edge:color-mix(in srgb,var(--muted) 65%,transparent);display:grid;gap:1.5rem;min-inline-size:0}
.form-card .form-fields{--form-field:var(--bg)}
.form-field{display:grid;gap:.45rem;min-inline-size:0;margin:0;padding:0;border:0}
.form-field>label,.form-field>legend{font-weight:600;color:var(--text)}
.form-group{display:block}
.form-group>legend{padding:0}
.form-group>*+*{margin-block-start:.45rem}
.form-help{margin:0;font-size:.9rem;line-height:1.45;color:var(--muted)}
.form-field>input:not([type="checkbox"]),.form-fields textarea,.form-fields select{font:inherit;font-size:1rem;line-height:1.4;inline-size:100%;min-block-size:3rem;padding-block:.7rem;padding-inline:.9rem;border-radius:var(--radius);border:1px solid var(--form-edge);background:var(--form-field);color:var(--text)}
.form-fields ::placeholder{color:var(--muted);opacity:.8}
.form-fields textarea{display:block;min-block-size:8rem;resize:vertical}
.form-fields input[type="date"]{appearance:none;-webkit-appearance:none}
.form-fields :is(input,select,textarea),.form-progress{scroll-margin-block:6rem 2rem}
.form-select{position:relative;display:grid}
.form-select select{appearance:none;-webkit-appearance:none;padding-inline-end:2.6rem}
.form-select::after{content:"";position:absolute;inset-block-start:50%;inset-inline-end:1.05rem;inline-size:.5rem;block-size:.5rem;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:translateY(-70%) rotate(45deg);pointer-events:none}
.form-field>input:focus-visible,.form-fields textarea:focus-visible,.form-fields select:focus-visible{border-color:var(--text)}
.form-check{grid-template-columns:auto minmax(0,1fr);column-gap:.75rem;align-items:start}
.form-check>label{font-weight:400;padding-block:.6rem;line-height:1.5}
.form-check>label a{color:var(--accent-text)}
.form-check>input{inline-size:1.35rem;block-size:1.35rem;margin-block:.7rem 0;margin-inline:0;accent-color:var(--primary-icon)}
.form-check>.form-help,.form-check>.form-field-error{grid-column:2}
.form-check>.form-help{margin-block-start:-.6rem}
.form-choices{display:grid;gap:.5rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))}
.form-choice{position:relative;display:grid;min-inline-size:0}
.form-choice input{position:absolute;inset-block-start:50%;inset-inline-start:.9rem;inline-size:1.25rem;block-size:1.25rem;margin:0;transform:translateY(-50%);accent-color:var(--primary-icon)}
.form-choice label{display:flex;align-items:center;min-block-size:3rem;padding-block:.65rem;padding-inline:2.85rem .9rem;border:1px solid var(--form-edge);border-radius:var(--radius);background:var(--form-field);cursor:pointer;line-height:1.35}
.form-choice input:checked+label{border-color:var(--primary-icon);box-shadow:inset 0 0 0 1px var(--primary-icon);font-weight:600}
.form-pills{display:flex;flex-wrap:wrap;gap:.5rem}
.form-pill{position:relative;display:grid;min-inline-size:0;max-inline-size:100%}
.form-pill input{position:absolute;inset:0;inline-size:100%;block-size:100%;margin:0;opacity:0;cursor:pointer}
.form-pill label{display:inline-flex;align-items:center;gap:.5em;min-block-size:2.75rem;padding-block:.5rem;padding-inline:1.1rem;border:1px solid var(--form-edge);border-radius:1.375rem;background:var(--form-field);line-height:1.3}
.form-pill input:checked+label{background:var(--primary);border-color:transparent;color:var(--on-primary);font-weight:600}
.form-pill input:checked+label::before{content:"";flex:none;inline-size:.4em;block-size:.75em;margin-block-start:-.2em;border-right:2px solid;border-bottom:2px solid;transform:rotate(45deg)}
.form-choice input:focus-visible,.form-pill input:focus-visible{outline:none}
.form-choice input:focus-visible+label,.form-pill input:focus-visible+label{outline:3px solid var(--accent-icon);outline-offset:2px}
.form-required{color:var(--accent-text)}
.form-required-note,.form-noscript{margin:0;font-size:.9rem;color:var(--muted)}
.form-noscript{color:var(--text);font-weight:700}
.form-info{display:grid;gap:.35rem}
.form-info-title{margin:0;font-size:1.1rem}
.form-info-text{margin:0;color:var(--muted);line-height:1.5}
.form-step{display:grid;gap:1.5rem;min-inline-size:0}
.form-step+.form-step{padding-block-start:1.5rem;border-block-start:1px solid var(--line)}
[data-odeon-form-stepped] .form-step{padding:0;border:0}
.form-step-title{margin:0;font-size:1.3rem}
.form-step-title:focus-visible,.form-progress-text:focus-visible{outline:none}
.form-step-title+.form-help{margin-block-start:-1rem}
.form-progress{display:grid;gap:.6rem}
.form-progress-text{margin:0;font-size:.85rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.form-progress-bar{display:flex;gap:.35rem;align-items:center}
.form-progress-bar span{flex:1;block-size:.25rem;border-radius:999px;background:var(--form-edge);opacity:.5}
.form-progress-bar [data-odeon-form-progress-step="done"]{background:var(--primary-icon);opacity:1}
.form-progress-bar [data-odeon-form-progress-step="current"]{block-size:.5rem;background:var(--primary-icon);opacity:1}
.form-actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-block-start:.25rem}
.form-actions .cta{min-block-size:3rem;min-inline-size:8rem;max-inline-size:100%}
.form-actions [aria-disabled="true"]{opacity:.7;cursor:progress}
.form-success,.form-closed,.form-error{padding-block:1.1rem;padding-inline:1.25rem;border-radius:var(--radius);background:var(--surface-2);border:1px solid var(--line)}
.form-error{margin-block:0 1.5rem;border:2px solid var(--text)}
.form-error p{margin:0;font-weight:700}
.form-error ul{margin-block:.5rem 0;margin-inline:0;padding-inline-start:1.1rem}
.form-error li+li{margin-block-start:.25rem}
.form-error a{color:var(--text)}
.form-success{display:grid;gap:1rem;padding-block:1.5rem;padding-inline:1.5rem}
.form-success::before{content:"✓"/"";display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;border-radius:50%;background:var(--primary);color:var(--on-primary);font-size:1.3rem;font-weight:700}
.form-success .md>:first-child{margin-block-start:0}
.form-success .md>:last-child{margin-block-end:0}
.form-success .md{font-size:1.1rem}
.form-success-action{margin:0}
.form-success-action .cta{max-inline-size:100%}
.form-forward{display:grid;gap:.75rem;justify-items:start;color:var(--muted)}
.form-success:focus-visible,.form-closed:focus-visible{outline-offset:4px}
.form-closed p{margin:0;font-weight:600}
.form-field-error{display:flex;gap:.45em;align-items:baseline;margin:0;color:var(--text);font-weight:700;font-size:.9rem;line-height:1.4}
.form-field-error::before{content:"!"/"";flex:none;display:inline-grid;place-items:center;inline-size:1.3em;block-size:1.3em;border-radius:50%;background:var(--text);color:var(--form-field);font-size:.85em}
.form-field>[aria-invalid="true"]:not([type="checkbox"]),.form-select [aria-invalid="true"]{border:2px solid var(--text)}
.form-check>input[aria-invalid="true"]{outline:2px solid var(--text);outline-offset:2px}
.form-choice input[aria-invalid="true"]+label,.form-pill input[aria-invalid="true"]+label{border:2px solid var(--text)}
.form-hp{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (max-width:30rem){.form-actions .cta{flex:1 1 8rem}}
`;
