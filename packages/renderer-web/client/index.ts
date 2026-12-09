/**
 * The website's client runtime, built as `site.{hash}.js` and loaded as an ES module. Everything
 * here is an enhancement: a page works without it, form posts excepted.
 */
import { start } from "./enhance.ts";

start(document);
