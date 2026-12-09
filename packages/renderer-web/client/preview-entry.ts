/**
 * The script of the editor's preview frame, built as `preview.{hash}.js`: the runtime, and the
 * bridge with idiomorph. `preview.html` loads this one script and has an empty body.
 * The first `odeon:render` fills it.
 */
import { start } from "./enhance.ts";
import { initBridge } from "./bridge.ts";

start(document);
initBridge(window);
