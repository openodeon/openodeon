/**
 * Turns the OpenAPI 3.1 document of `/v1` into the SDK's generated sources. Pure: the same document
 * always gives the same text, in document order. No dependency beyond Node: openapi-typescript
 * needs the TypeScript 5 compiler API, which TypeScript 7 does not expose, so the JSON Schema to
 * TypeScript step is written here.
 *
 * - `api.ts`: a type per named schema, and the `Api` interface with one method per operation,
 *   grouped by the first path segment (`client.sessions.list`, `client.feeds.sessions`).
 * - `operations.ts`: the table the runtime builds the methods from (method, path, declared header
 *   parameters, body and response kinds), the SDK version and the sync protocol it speaks.
 *
 * Method names: the operation's `operationId` when it has one, else derived from the method and the
 * path, never from the other operations, so an endpoint added later never renames an existing
 * method:
 *
 *   GET /r → list, POST /r → create, GET /r/{id} → get, PATCH /r/{id} → update,
 *   PUT /r/{id} → replace, DELETE /r/{id} → delete,
 *   GET or POST with literal segments after the first (/r/{id}/publish, /feeds/sessions,
 *   /r/bulk) → those segments in camel case (publish, sessions, bulk); other methods prefix them
 *   with the method (DELETE /r/{id}/members/{m} → deleteMembers).
 *
 * Two operations of a group that get the same name fail the generator: give one an operationId.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Schema = { [k: string]: Json } | boolean;

interface Parameter {
  name: string;
  in: "query" | "path" | "header" | "cookie";
  required?: boolean;
  description?: string;
  schema?: Schema;
}

interface MediaType {
  schema?: Schema;
}

interface Operation {
  operationId?: string;
  summary?: string;
  description?: string;
  deprecated?: boolean;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content?: Record<string, MediaType> };
  responses?: Record<string, { description?: string; content?: Record<string, MediaType> }>;
}

export interface OpenApiDocument {
  openapi: string;
  servers?: { url: string }[];
  paths: Record<string, Record<string, Operation | Parameter[] | string>>;
  components?: { schemas?: Record<string, Schema>; parameters?: Record<string, Parameter> };
}

export interface EmitOptions {
  /** The SDK's version (its package.json). */
  version: string;
  /** The sync protocol the SDK speaks, `PROTOCOL.current` of the schema package. */
  proto: number;
  /** Where the document came from, for the header comment. */
  source: string;
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
/** Headers the runtime sets itself; not offered as parameters. */
const MANAGED_HEADERS = new Set(["x-odeon-client", "authorization", "content-type", "accept"]);
/** Names a generated type must not take: globals the runtime or users rely on. */
const RESERVED_TYPES = new Set([
  "Api",
  "Array",
  "Blob",
  "BodyInit",
  "Date",
  "Error",
  "Headers",
  "Map",
  "Object",
  "Promise",
  "Record",
  "Request",
  "RequestOptions",
  "Response",
  "Set",
  "String",
]);

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function camel(s: string): string {
  const parts = s.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return parts
    .map((p, i) => (i === 0 ? p[0]!.toLowerCase() + p.slice(1) : p[0]!.toUpperCase() + p.slice(1)))
    .join("");
}
const pascal = (s: string) => {
  const c = camel(s);
  return c[0]!.toUpperCase() + c.slice(1);
};
const isParam = (seg: string) => /^\{[^}]+\}$/.test(seg);
const key = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));

/** A JSDoc block, or nothing. */
function doc(lines: (string | undefined)[], indent = ""): string {
  const text = lines
    .filter((l): l is string => !!l && l.trim() !== "")
    .join("\n\n")
    .replace(/\*\//g, "*\\/");
  if (!text) return "";
  const body = text.split("\n").map((l) => `${indent} *${l ? " " + l : ""}`);
  return `${indent}/**\n${body.join("\n")}\n${indent} */\n`;
}

export interface NamedOperation {
  group: string;
  name: string;
  method: string;
  path: string;
  op: Operation;
}

/** The SDK name of an operation (see the file comment). */
export function operationName(method: string, path: string, operationId?: string): string {
  if (operationId) return camel(operationId.split(".").at(-1)!);
  const rest = path.split("/").filter(Boolean).slice(1);
  const literals = rest.filter((s) => !isParam(s));
  const m = method.toLowerCase();
  if (literals.length === 0) {
    const item = rest.length > 0;
    switch (m) {
      case "get":
        return item ? "get" : "list";
      case "post":
        return item ? "post" : "create";
      case "patch":
        return "update";
      case "put":
        return item ? "replace" : "put";
      default:
        return m;
    }
  }
  const base = camel(literals.join("-"));
  return m === "get" || m === "post" ? base : m + base[0]!.toUpperCase() + base.slice(1);
}

/** Every operation of the document with its group and name, in document order. */
export function collectOperations(d: OpenApiDocument): NamedOperation[] {
  const out: NamedOperation[] = [];
  const seen = new Map<string, string>();
  for (const [path, item] of Object.entries(d.paths)) {
    const first = path.split("/").filter(Boolean)[0];
    if (!first || isParam(first))
      throw new Error(`${path}: the first path segment must be a literal (it names the group)`);
    const group = camel(first);
    for (const method of METHODS) {
      const op = item[method] as Operation | undefined;
      if (!op) continue;
      const name = operationName(method, path, op.operationId);
      const id = `${group}.${name}`;
      const where = `${method.toUpperCase()} ${path}`;
      if (seen.has(id))
        throw new Error(
          `${where} and ${seen.get(id)} both become client.${id}: give one an operationId`,
        );
      seen.set(id, where);
      out.push({ group, name, method: method.toUpperCase(), path, op });
    }
  }
  return out;
}

class Printer {
  readonly names = new Map<string, string>();
  constructor(d: OpenApiDocument) {
    for (const n of Object.keys(d.components?.schemas ?? {})) {
      let t = pascal(n);
      if (RESERVED_TYPES.has(t)) t += "Schema";
      if ([...this.names.values()].includes(t))
        throw new Error(`schema ${n}: its type name ${t} is taken`);
      this.names.set(n, t);
    }
  }

  ref(r: string): string {
    const m = /^#\/components\/schemas\/(.+)$/.exec(r);
    const name =
      m && this.names.get(decodeURIComponent(m[1]!.replace(/~1/g, "/").replace(/~0/g, "~")));
    if (!name) throw new Error(`unsupported $ref ${r}`);
    return name;
  }

  type(s: Schema | undefined, indent = ""): string {
    if (s === undefined || s === true) return "unknown";
    if (s === false) return "never";
    if (typeof s.$ref === "string") return this.ref(s.$ref);
    if ("const" in s) return this.nullable(JSON.stringify(s.const), s);
    if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(" | ") || "never";
    for (const k of ["anyOf", "oneOf"] as const) {
      const xs = s[k];
      if (Array.isArray(xs)) return union(xs.map((x) => this.type(x as Schema, indent)));
    }
    if (Array.isArray(s.allOf))
      return s.allOf.map((x) => wrap(this.type(x as Schema, indent))).join(" & ");
    const types = Array.isArray(s.type) ? (s.type as string[]) : s.type ? [s.type as string] : [];
    if (types.length === 0) {
      if (s.properties || s.additionalProperties !== undefined) return this.object(s, indent);
      if (s.items) return this.array(s, indent);
      return "unknown";
    }
    return union(
      types.map((t) => {
        switch (t) {
          case "string":
            return "string";
          case "integer":
          case "number":
            return "number";
          case "boolean":
            return "boolean";
          case "null":
            return "null";
          case "array":
            return this.array(s, indent);
          case "object":
            return this.object(s, indent);
          default:
            throw new Error(`unsupported type ${t}`);
        }
      }),
    );
  }

  private nullable(t: string, s: { [k: string]: Json }): string {
    const types = Array.isArray(s.type) ? s.type : [];
    return types.includes("null") ? `${t} | null` : t;
  }

  private array(s: { [k: string]: Json }, indent: string): string {
    return `Array<${this.type(s.items as Schema | undefined, indent)}>`;
  }

  object(s: { [k: string]: Json }, indent: string): string {
    const props = (s.properties ?? {}) as Record<string, Schema>;
    const required = new Set((s.required ?? []) as string[]);
    const inner = indent + "  ";
    const lines: string[] = [];
    for (const [k, v] of Object.entries(props)) {
      const description = typeof v === "object" ? (v.description as string | undefined) : undefined;
      lines.push(
        doc([description], inner) +
          `${inner}${key(k)}${required.has(k) ? "" : "?"}: ${this.type(v, inner)};`,
      );
    }
    const extra = s.additionalProperties;
    if (extra !== undefined && extra !== false) {
      // Declared properties must fit the index signature, so it is `unknown` next to them.
      const t = lines.length ? "unknown" : this.type(extra as Schema, inner);
      lines.push(`${inner}[key: string]: ${t};`);
    }
    if (!lines.length) return "{}";
    return `{\n${lines.join("\n")}\n${indent}}`;
  }
}

const union = (ts: string[]) => {
  const u = [...new Set(ts)];
  if (u.includes("unknown")) return "unknown";
  return u.length ? u.map(wrap).join(" | ") : "never";
};
const wrap = (t: string) => (/^[\w.<>[\]"@:-]+$/.test(t) || t.startsWith("{") ? t : `(${t})`);

function isJson(media: string): boolean {
  return /^application\/(.+\+)?json$/.test(media.split(";")[0]!.trim());
}

interface RuntimeOp {
  m: string;
  p: string;
  /** Declared header parameters: SDK name → header name. */
  h?: Record<string, string>;
  /** Body: "json", or the media type of a raw body. */
  b?: string;
  /** 1 when the method takes a params object (query and declared header parameters). */
  q?: 1;
  /** Response: "none" (no content) or "raw" (the Response itself); JSON when absent. */
  r?: "none" | "raw";
}

function resolveParam(d: OpenApiDocument, p: Parameter | { $ref: string }): Parameter {
  if ("$ref" in p) {
    const m = /^#\/components\/parameters\/(.+)$/.exec(p.$ref);
    const found = m && d.components?.parameters?.[m[1]!];
    if (!found) throw new Error(`unsupported $ref ${p.$ref}`);
    return found;
  }
  return p;
}

export function emit(d: OpenApiDocument, o: EmitOptions): { api: string; operations: string } {
  if (!d.openapi?.startsWith("3.")) throw new Error(`not an OpenAPI 3 document: ${d.openapi}`);
  const pr = new Printer(d);
  const ops = collectOperations(d);
  const basePath = (d.servers?.[0]?.url ?? "").replace(/\/+$/, "");
  const header = `// Generated by packages/sdk-js/scripts/generate.ts from ${o.source}. Do not edit: run \`pnpm sdk:generate\`.\n`;

  const types: string[] = [];
  for (const [n, s] of Object.entries(d.components?.schemas ?? {})) {
    const description = typeof s === "object" ? (s.description as string | undefined) : undefined;
    types.push(`${doc([description])}export type ${pr.names.get(n)} = ${pr.type(s)};\n`);
  }

  const groups = new Map<string, string[]>();
  const table = new Map<string, [string, RuntimeOp][]>();
  for (const { group, name, method, path, op } of ops) {
    const pathItem = d.paths[path]!;
    const shared = ((pathItem.parameters ?? []) as Parameter[]).map((p) => resolveParam(d, p));
    const own = (op.parameters ?? []).map((p) => resolveParam(d, p));
    const params = [
      ...shared.filter((s) => !own.some((p) => p.name === s.name && p.in === s.in)),
      ...own,
    ];

    const args: string[] = [];
    const pathNames = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
    for (const n of pathNames) {
      const p = params.find((x) => x.in === "path" && x.name === n);
      args.push(`${camel(n)}: ${p?.schema ? pr.type(p.schema, "    ") : "string"}`);
    }

    const rt: RuntimeOp = { m: method, p: path };
    const content = op.requestBody?.content ?? {};
    const media = Object.keys(content);
    if (media.length) {
      const json = media.find(isJson);
      const opt = op.requestBody?.required ? "" : "?";
      if (json) {
        rt.b = "json";
        args.push(`body${opt}: ${pr.type(content[json]!.schema, "    ")}`);
      } else {
        rt.b = media[0]!;
        args.push(`body${opt}: NonNullable<RequestInit["body"]>`);
      }
    }

    const fields: string[] = [];
    const fieldNames = new Set<string>();
    let required = false;
    const headers: Record<string, string> = {};
    for (const p of params) {
      if (p.in === "path" || p.in === "cookie") continue;
      let name = p.name;
      if (p.in === "header") {
        if (MANAGED_HEADERS.has(p.name.toLowerCase())) continue;
        name = camel(p.name);
        headers[name] = p.name.toLowerCase();
      }
      if (fieldNames.has(name))
        throw new Error(`${method} ${path}: two parameters are named ${name}`);
      fieldNames.add(name);
      if (p.required) required = true;
      const description =
        p.description ??
        (typeof p.schema === "object" ? (p.schema.description as string) : undefined);
      fields.push(
        doc([description], "      ") +
          `      ${key(name)}${p.required ? "" : "?"}: ${pr.type(p.schema, "      ")};`,
      );
    }
    if (Object.keys(headers).length) rt.h = headers;
    if (fields.length) rt.q = 1;
    if (fields.length) args.push(`params${required ? "" : "?"}: {\n${fields.join("\n")}\n    }`);
    args.push("options?: RequestOptions");

    const responses = Object.entries(op.responses ?? {});
    const ok = responses.filter(([s]) => /^2\d\d$/.test(s) || s === "2XX");
    const outs: string[] = [];
    let raw = false;
    let none = false;
    for (const [, r] of ok) {
      const rm = Object.keys(r.content ?? {});
      if (!rm.length) {
        none = true;
        outs.push("void");
        continue;
      }
      const json = rm.find(isJson);
      if (json) outs.push(pr.type(r.content![json]!.schema, "    "));
      else {
        raw = true;
        outs.push("Response");
      }
    }
    if (raw) rt.r = "raw";
    else if (none && outs.every((t) => t === "void")) rt.r = "none";
    if (responses.some(([s]) => s === "304")) outs.push("undefined");
    const result = outs.length ? union(outs) : "void";

    const statusDocs = responses
      .filter(([s]) => !s.startsWith("2"))
      .map(([s, r]) => `- ${s}: ${r.description ?? ""}`.trimEnd());
    const comment = doc(
      [
        op.summary,
        op.description,
        `\`${method} ${basePath}${path}\``,
        responses.some(([s]) => s === "304")
          ? "Resolves to `undefined` when the server answers 304 (`ifNoneMatch` in the options)."
          : undefined,
        statusDocs.length
          ? `Fails with an \`OdeonApiError\`:\n${statusDocs.join("\n")}`
          : undefined,
        op.deprecated ? "@deprecated" : undefined,
      ],
      "    ",
    );
    const sig = `${comment}    ${key(name)}(${args.join(", ")}): Promise<${result}>;`;
    if (!groups.has(group)) {
      groups.set(group, []);
      table.set(group, []);
    }
    groups.get(group)!.push(sig);
    table.get(group)!.push([name, rt]);
  }

  const api =
    header +
    `import type { RequestOptions } from "../types.ts";\n\n` +
    types.join("\n") +
    "\n" +
    doc([
      "Every operation of the API, grouped by the first segment of its path. Built by `createClient`.",
    ]) +
    "export interface Api {\n" +
    [...groups].map(([g, sigs]) => `  ${key(g)}: {\n${sigs.join("\n")}\n  };`).join("\n") +
    "\n}\n";

  const operations =
    header +
    `\nexport const SDK_VERSION = ${JSON.stringify(o.version)};\n` +
    `/** The sync protocol the generated types describe, sent in \`X-Odeon-Client\`. */\n` +
    `export const PROTO = ${o.proto};\n` +
    `/** The API's path prefix (the document's first server). */\n` +
    `export const BASE_PATH = ${JSON.stringify(basePath)};\n\n` +
    `export interface OperationSpec {\n  m: string;\n  p: string;\n  h?: Record<string, string>;\n  b?: string;\n  q?: 1;\n  r?: "none" | "raw";\n}\n\n` +
    `export const OPERATIONS: Record<string, Record<string, OperationSpec>> = ${JSON.stringify(
      Object.fromEntries([...table].map(([g, xs]) => [g, Object.fromEntries(xs)])),
    )};\n`;

  return { api, operations };
}
