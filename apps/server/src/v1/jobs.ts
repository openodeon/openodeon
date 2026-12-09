/**
 * Read-only job runs of the active organization, for callers with `content:read`: the progress of
 * its resumable batch jobs, such as imports and content upgrades. Instance-level runs are never
 * listed here. A run's own cursor stays internal; the list pages with an opaque `cursor` like
 * every other list.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ServiceError } from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const jobRunSchema = z
  .object({
    id: z.uuid(),
    kind: z.string().openapi({ description: "The task, e.g. `import.csv`" }),
    key: z.string(),
    status: z.enum(["queued", "running", "succeeded", "failed"]),
    progress: z.object({
      done: z.number().int(),
      total: z.number().int().nullable().openapi({ description: "Null when not known" }),
    }),
    error: z
      .string()
      .nullable()
      .openapi({ description: "Machine-readable code of the last failure" }),
    attempts: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
  })
  .openapi("JobRun");

const jobRunPageSchema = z
  .object({
    items: z.array(jobRunSchema),
    nextCursor: z
      .string()
      .nullable()
      .openapi({ description: "Pass as `cursor` for the next page; null on the last page." }),
  })
  .openapi("JobRunPage");

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The cursor after a run: its creation time to the microsecond and its id. */
const encodeCursor = (at: string, id: string) =>
  Buffer.from(JSON.stringify([at, id])).toString("base64url");

function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === "string" &&
      INSTANT.test(v[0]) &&
      typeof v[1] === "string" &&
      UUID.test(v[1])
    ) {
      return [v[0], v[1]];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

type Row = typeof schema.jobRuns.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const resource = (r: Row): z.infer<typeof jobRunSchema> => ({
  id: r.id,
  kind: r.kind,
  key: r.key,
  status: r.status,
  progress: { done: r.done, total: r.total },
  error: r.error,
  attempts: r.attempts,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
  startedAt: iso(r.startedAt),
  finishedAt: iso(r.finishedAt),
});

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
export function jobRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db">) {
  const runs = schema.jobRuns;
  app.openapi(
    createRoute({
      method: "get",
      path: "/job-runs",
      operationId: "jobRuns.list",
      tags: ["jobs"],
      summary: "List job runs, newest first",
      description: "Needs `content:read` in the active organization. Only the organization's runs.",
      ...access.member("content:read"),
      request: {
        query: z.object({
          cursor: z
            .string()
            .optional()
            .openapi({ description: "`nextCursor` of the previous page." }),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
      responses: {
        200: json(jobRunPageSchema, "A page of job runs, newest first"),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      const where: SQL[] = [];
      if (q.cursor !== undefined) {
        const [at, id] = decodeCursor(q.cursor);
        where.push(sql`(${runs.createdAt}, ${runs.id}) < (${at}::timestamptz, ${id}::uuid)`);
      }
      const rows = await withOrg(deps.db, c.get("orgId"), (tx) =>
        tx
          .select({
            run: runs,
            at: sql<string>`to_char(${runs.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          })
          .from(runs)
          .where(and(...where))
          .orderBy(desc(runs.createdAt), desc(runs.id))
          .limit(q.limit + 1),
      );
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return c.json(
        {
          items: page.map((r) => resource(r.run)),
          nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.run.id) : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/job-runs/{id}",
      operationId: "jobRuns.get",
      tags: ["jobs"],
      summary: "Get a job run",
      description: "Needs `content:read` in the active organization.",
      ...access.member("content:read"),
      request: { params: z.object({ id: z.string() }) },
      responses: { 200: json(jobRunSchema, "Job run"), ...errors(401, 403, 404) },
    }),
    async (c) => {
      const id = c.req.valid("param").id;
      if (!UUID.test(id)) throw new ServiceError("not_found", 404);
      const [row] = await withOrg(deps.db, c.get("orgId"), (tx) =>
        tx.select().from(schema.jobRuns).where(eq(schema.jobRuns.id, id)).limit(1),
      );
      if (!row) throw new ServiceError("not_found", 404);
      return c.json(resource(row), 200);
    },
  );
}
