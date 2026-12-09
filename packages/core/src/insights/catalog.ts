/**
 * Insights in the resource catalog: one operation, `insights.get`, served at
 * `GET /v1/insights` and given to MCP as `insights_get`. It needs `insights:read`.
 */
import type { Db } from "@openodeon/db";
import { defineOperations, type Operation } from "../operation.ts";
import { readInsights } from "./read.ts";
import { insightsQuerySchema, insightsSchema } from "./schemas.ts";

export type InsightsOperation = Operation<{ db: Db }>;

let cached: InsightsOperation[] | null = null;

export function insightsOperations(): InsightsOperation[] {
  cached ??= defineOperations("insights", [
    {
      name: "insights.get",
      permission: "insights:read",
      input: insightsQuerySchema,
      output: insightsSchema,
      http: { method: "get", path: "/insights", status: 200, custom: true },
      run: ({ db }, ctx, a) => readInsights(db, ctx, a),
    },
  ]);
  return cached;
}
