/** `richText@1`: markdown text, in a reading column or centred. */
export const richTextCss = `
.richtext .md{font-size:clamp(1rem,1.3vw,1.125rem);line-height:1.6}
.richtext-centered{text-align:center}
.richtext-centered .md{max-inline-size:58ch;text-wrap:balance}
.richtext-centered .md{margin-inline:auto}
.richtext .md>:first-child{margin-block-start:0}
.richtext .md>:last-child{margin-block-end:0}
`;
