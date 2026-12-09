/** The generator's naming rules on small documents. */
import { describe, expect, it } from "vitest";
import { collectOperations, emit, operationName, type OpenApiDocument } from "../scripts/emit.ts";

const ok = { "200": { description: "ok" } };
const doc = (paths: OpenApiDocument["paths"], schemas = {}): OpenApiDocument => ({
  openapi: "3.1.0",
  servers: [{ url: "/v1" }],
  paths,
  components: { schemas },
});

describe("operation names", () => {
  it.each([
    ["GET", "/sessions", "list"],
    ["POST", "/sessions", "create"],
    ["GET", "/sessions/{id}", "get"],
    ["PATCH", "/sessions/{id}", "update"],
    ["PUT", "/sessions/{id}", "replace"],
    ["DELETE", "/sessions/{id}", "delete"],
    ["POST", "/sessions/{id}/restore", "restore"],
    ["POST", "/sessions/bulk", "bulk"],
    ["GET", "/feeds/sessions", "sessions"],
    ["GET", "/feeds/collections/{key}", "collections"],
    ["GET", "/snapshots/current", "current"],
    ["GET", "/job-runs/{id}", "get"],
    ["POST", "/imports/{id}/dry-run", "dryRun"],
    ["DELETE", "/events/{id}/members/{member}", "deleteMembers"],
  ])("%s %s → %s", (method, path, name) => {
    expect(operationName(method, path)).toBe(name);
  });

  it("prefers the operationId", () => {
    expect(operationName("GET", "/sessions", "listSessions")).toBe("listSessions");
    expect(operationName("GET", "/sessions", "sessions.search")).toBe("search");
  });

  it("groups by the first segment, in camel case", () => {
    const ops = collectOperations(doc({ "/lineup-entries": { get: { responses: ok } } }));
    expect(ops.map((o) => `${o.group}.${o.name}`)).toEqual(["lineupEntries.list"]);
  });

  it("fails when two operations get the same name", () => {
    const d = doc({
      "/things/{id}/tags": { get: { responses: ok } },
      "/things/tags": { get: { responses: ok } },
    });
    expect(() => collectOperations(d)).toThrow(/both become client\.things\.tags/);
  });
});

describe("emit", () => {
  const d = doc(
    {
      "/things/{id}": {
        patch: {
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "if-match", in: "header", schema: { type: "string" } },
            { name: "x-odeon-client", in: "header", schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
          responses: { "200": { description: "ok", content: { "application/json": {} } } },
        },
      },
      "/things/{id}/file": {
        post: {
          requestBody: { content: { "text/csv": {} } },
          responses: { "200": { description: "ok", content: { "text/csv": {} } } },
        },
      },
    },
    {
      Error: {
        type: "object",
        properties: { "a-b": { type: ["string", "null"] }, n: { enum: [1, 2] } },
        required: ["n"],
        additionalProperties: {},
      },
    },
  );

  it("names a schema that shadows a global with a suffix and quotes odd keys", () => {
    const { api } = emit(d, { version: "1.2.3", proto: 1, source: "test" });
    expect(api).toContain("export type ErrorSchema = {");
    expect(api).toContain('"a-b"?: string | null;');
    expect(api).toContain("n: 1 | 2;");
    expect(api).toContain("[key: string]: unknown;");
  });

  it("maps declared headers, skips managed ones, and passes raw bodies through", () => {
    const { operations, api } = emit(d, { version: "1.2.3", proto: 1, source: "test" });
    expect(operations).toContain('export const SDK_VERSION = "1.2.3";');
    expect(operations).toContain(
      '"update":{"m":"PATCH","p":"/things/{id}","b":"json","h":{"ifMatch":"if-match"},"q":1}',
    );
    expect(operations).toContain(
      '"file":{"m":"POST","p":"/things/{id}/file","b":"text/csv","r":"raw"}',
    );
    expect(api).not.toContain("xOdeonClient");
    expect(api).toContain('body?: NonNullable<RequestInit["body"]>');
  });
});
