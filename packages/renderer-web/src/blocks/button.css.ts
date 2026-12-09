/** `button@1`: one button on its own band. Inside a section it sits with its siblings. */
export const buttonCss = `
.block-button{padding-block:0 clamp(2.25rem,5vw,4rem)}
.band:has(+.block-button){padding-block-end:1.75rem}
.section .band:has(+.block-button){padding-block-end:0}
.block-button .cta{min-block-size:3rem;font-size:1.05rem}
`;
