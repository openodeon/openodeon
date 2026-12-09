/**
 * The engine chunk: the renderer, `compileSite` and the wasm glue. Imported only with `import()`
 * by the preview (`context.tsx`), so the admin's entry never carries them (`pnpm admin:size`).
 */
export { PreviewEngine } from "./engine.ts";
export { loadWasmCore } from "./wasm.ts";
