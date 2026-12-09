/** `faq@1`: questions that open (`accordion`) or with every answer in view (`list`). */
export const faqCss = `
.faq-group+.faq-group{margin-block-start:2.5rem}
.faq-category{font-size:1.25rem;margin-block:0 .75rem}
.faq-items{margin:0;max-inline-size:68ch;border-block-end:1px solid var(--line)}
.faq-item{border-block-start:1px solid var(--line);padding-block:1.05rem}
.faq-question{font-weight:700;font-size:1.05rem}
summary.faq-question:hover{color:var(--accent-text)}
@media(min-width:900px){.faq-group:has(.faq-category){display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2.2fr);column-gap:3rem;align-items:start}.faq-group .faq-category{position:sticky;inset-block-start:calc(var(--header-h) + 1.5rem);margin:0;padding-block-start:1rem}.faq-group:has(.faq-category) .faq-items{max-inline-size:none}}
.faq-answer{margin:0}
.faq-answer .md>:first-child{margin-block-start:.6rem}
.faq-answer .md>:last-child{margin-block-end:0}
.faq-answer .links{margin-block-start:.6rem}
summary.faq-question{cursor:pointer;list-style:none;display:flex;justify-content:space-between;gap:1rem}
summary.faq-question::-webkit-details-marker{display:none}
summary.faq-question::after{content:"";flex:0 0 auto;align-self:center;inline-size:.55em;block-size:.55em;margin-inline:.4em;border-inline-end:2px solid var(--accent-icon);border-block-end:2px solid var(--accent-icon);transform:translateY(-25%) rotate(45deg);transition:transform .2s ease-out}
details[open]>summary.faq-question::after{transform:translateY(15%) rotate(-135deg)}
`;
