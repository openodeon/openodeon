/**
 * The trackers module, built as `trackers.{hash}.js`. A page of a site with trackers
 * loads it as an ES module, after the data block and the banner it reads.
 */
import { startTrackers } from "./trackers.ts";

startTrackers(document);
