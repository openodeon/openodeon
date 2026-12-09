/**
 * The insights module, built as `insights.{hash}.js`. A page of a site that measures
 * loads it as an ES module, after the data block it reads.
 */
import { startInsights } from "./insights.ts";

startInsights(document);
