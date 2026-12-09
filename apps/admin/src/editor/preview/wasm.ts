/**
 * The Rust core in the browser: the wasm binding's glue, initialised once. The glue fetches
 * `core_bg.wasm` (`new URL(..., import.meta.url)`, emitted by Vite as a hashed asset). Reached
 * only through `import()` from the preview, so nothing of it loads at sign-in.
 */
import init, * as glue from "@openodeon/core-wasm";
import { previewCore, type PreviewCore } from "./core.ts";

let loading: Promise<PreviewCore> | null = null;

/** The core, compiling the module on first use. A failure is not cached, so a retry fetches again. */
export function loadWasmCore(): Promise<PreviewCore> {
  loading ??= init().then(
    () => previewCore(glue),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}
