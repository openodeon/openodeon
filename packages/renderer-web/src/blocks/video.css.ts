/** `video@1`: the player in a 16:9 frame, or a link. */
export const videoCss = `
.video-frame{aspect-ratio:16/9;max-inline-size:64rem;background:var(--surface);border-radius:var(--radius);overflow:hidden}
.video-frame iframe{display:block;inline-size:100%;block-size:100%;border:0}
.video .frame-placeholder{aspect-ratio:16/9;max-inline-size:64rem}
.video-link{margin:0}
`;
