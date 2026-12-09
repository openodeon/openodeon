// Node entry: instantiates the module synchronously from the bundled .wasm file, so Node
// callers can use the functions right away. Browsers use pkg/core.js and call its default
// export (`await init()`) first.
import { readFileSync } from "node:fs";
import { initSync } from "./pkg/core.js";

initSync({ module: readFileSync(new URL("./pkg/core_bg.wasm", import.meta.url)) });

export * from "./pkg/core.js";
