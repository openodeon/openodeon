/** `linkList@1`: ruled lines with an arrow at the inline end, or a wrapping row of buttons. */
export const linkListCss = `
.linklist-items{list-style:none;margin:0;padding:0}
.linklist-list .linklist-items{max-inline-size:44rem;border-block-start:1px solid var(--line)}
.linklist-list a{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-block-size:3rem;padding-block:.7rem;border-block-end:1px solid var(--line);font-weight:700;text-decoration:none}
.linklist-list a::after{content:"→";content:"→"/"";color:var(--accent-text)}
.linklist-list a:hover{color:var(--accent-text)}
.linklist-buttons .linklist-items{display:flex;flex-wrap:wrap;gap:.75rem}
`;
