/**
 * An operation of the API, declared once with everything about it: its name, the permission it
 * needs, its input and output schemas, the code that runs it and how HTTP reaches it. The `/v1`
 * routes, the OpenAPI document, the SDK and the MCP tools are built from the operations the
 * catalogs list (`resourceCatalog()`, `operationOf()` in `resources/catalog.ts`), so adding one is
 * one declaration.
 */
import type { Db } from "@openodeon/db";
import { z } from "zod";
import type { CallerContext } from "./access/context.ts";
import type { Permission } from "./access/permissions.ts";
import type { AppService } from "./app/service.ts";
import type { AppIdentityService } from "./builds/apps.ts";
import type { BuildService } from "./builds/service.ts";
import type { ImportService } from "./import/service.ts";
import type { MediaService } from "./media/service.ts";
import type { PushService } from "./push/notifications.ts";
import type { Services } from "./resources/index.ts";
import type { SiteService } from "./site/service.ts";
import type { GlossaryService } from "./translation/glossary.ts";
import type { StringOverrideService } from "./translation/overrides.ts";
import type { TranslationService } from "./translation/service.ts";

export interface TranslationServices {
  translations: TranslationService;
  glossary: GlossaryService;
  stringOverrides: StringOverrideService;
}

/** Every service an operation may run on. An operation names the ones it takes. */
export interface OperationServices {
  db: Db;
  services: Services;
  site: SiteService;
  app: AppService;
  media: MediaService;
  imports: ImportService;
  translation: TranslationServices;
  push: PushService;
  builds: { builds: BuildService; apps: AppIdentityService };
}

/** The list of the catalog, and of the MCP tool list, an operation is in. */
export type OperationKind =
  | "resource"
  | "operation"
  | "translation"
  | "site"
  | "app"
  | "push"
  | "builds"
  | "insights"
  | "tickets";

/** How the tool list names an operation: its kind, its name and, for a resource's, the resource. */
export type OperationRef =
  | { kind: "resource"; resource: string; name: string }
  | { kind: Exclude<OperationKind, "resource">; name: string };

export type HttpErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 412 | 413 | 422 | 429 | 503;

interface HttpAddress {
  method: "get" | "post" | "put" | "patch" | "delete";
  /** Under `/v1`, with `{name}` for a path parameter: `/site-versions/{version}`. */
  path: string;
  /** The success status. 204 for an operation without output. */
  status: 200 | 201 | 202 | 204;
}

/**
 * A JSON route the server builds from the operation: where each key of the input comes from, and
 * what the OpenAPI document says. Path values arrive as the strings they are, unchecked: `run`
 * and the service answer a malformed one as an item that does not exist.
 */
export interface HttpRoute extends HttpAddress {
  summary: string;
  /** What the success response is described as, when not the summary. */
  response?: string;
  /** The route's description, when `needs()` of the operation does not say it all. */
  description?: string;
  /** The OpenAPI tag, when not the part of the name before the dot. */
  tag?: string;
  /** `<SDK group>.<SDK method>`, when not the operation's name. */
  operationId?: string;
  /** Input keys read from the path. */
  params?: string[];
  /**
   * Input keys read from the query string: the keys named, `true` for every key the path does not
   * take, or a schema of its own where the route checks them otherwise than the input does.
   */
  query?: true | string[] | z.ZodObject;
  /** The page size the server uses without `limit`, declared on the query's `limit`. */
  limitDefault?: number;
  /**
   * The JSON body: the input key it is the whole of, `true` for the keys nothing else takes as an
   * object, or a schema of its own whose keys are input keys.
   */
  body?: true | string | z.ZodType;
  /** The input's `ifMatch` is the `If-Match` header. */
  ifMatch?: true;
  /** The response carries the result's `updatedAt` in `ETag`. */
  etag?: true;
  /** The response is a draft: `Cache-Control: private, no-store`, refusals included. */
  noStore?: true;
  errors: HttpErrorStatus[];
}

/**
 * A route written by hand in `apps/server/src/v1`: one whose body or response is a file, whose
 * status depends on the result, or that the server limits or documents in its own way. The
 * operation only says where it is.
 */
export interface HttpCustom extends HttpAddress {
  custom: true;
}

/** What a confirmed operation would change, read before a token is issued for it. */
export interface Preview {
  /** What the agent shows the user. */
  preview: Record<string, unknown>;
  /** Hash of what the preview read; the change applies only while it is the same. */
  state: string;
  /** Input to apply with (a resource write pins the previewed version). */
  apply: Record<string, unknown>;
}

export interface Operation<S = OperationServices> {
  kind: OperationKind;
  /** The resource it is an operation of (`sessions`), for the kind `resource`. */
  resource?: string;
  /** `list` for a resource's; `site.publish`, `pageBlocks.create`, `imports.apply` otherwise. */
  name: string;
  /** Permission needed to start it. */
  permission: Permission;
  /**
   * Other permissions that also let a caller start it, with narrower rights inside: a translator
   * (`translations:write`) may update translatable values outside the event's default locale.
   */
  alsoAllowed: Permission[];
  /** Permissions it also checks, depending on what it is given (an import's mapping). */
  alsoRequires?: Permission[];
  /** An MCP tool shows a preview and asks for confirmation before applying it. */
  confirm: boolean;
  input: z.ZodType;
  /** Null when the operation returns nothing. */
  output: z.ZodType | null;
  http: HttpRoute | HttpCustom;
  /**
   * Runs it with input shaped as `input` says. The service checks permissions, writes and audits.
   * An MCP tool passes its arguments through `invoke`, which checks them against `input` first; a
   * route passes what its own validators let through.
   */
  run(services: S, ctx: CallerContext, input: any): Promise<unknown>;
  /**
   * For a confirmed operation: reads what it would change. `action` is the tool's name. Without
   * one the preview is the arguments.
   */
  preview?(
    services: OperationServices,
    ctx: CallerContext,
    input: any,
    action: string,
  ): Promise<Preview>;
}

/** What a declaration may leave out: no other permission, no confirmation. */
export type OperationSpec<S> = Omit<Operation<S>, "kind" | "alsoAllowed" | "confirm"> &
  Partial<Pick<Operation<S>, "alsoAllowed" | "confirm">>;

/** The operations of one kind, from their declarations. */
export function defineOperations<S>(
  kind: OperationKind,
  specs: OperationSpec<S>[],
): Operation<S>[] {
  return specs.map((s) => ({ kind, alsoAllowed: [], confirm: false, ...s }));
}

/** `lineup-entries` → `lineupEntries`: the SDK group of a first path segment. */
export function groupOf(segment: string): string {
  return segment.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/** Checks `input` against the operation's schema (a ZodError otherwise) and runs it. */
export function invoke<S>(
  op: Operation<S>,
  services: S,
  ctx: CallerContext,
  input: unknown,
): Promise<unknown> {
  return op.run(services, ctx, op.input.parse(input));
}

/**
 * The sentence a route's description says who may call it with: the permission, a second one the
 * service also asks for (`and`), the permissions of `alsoAllowed`, and whether MCP confirms.
 */
export function needs(
  op: Pick<Operation, "permission" | "alsoAllowed" | "confirm">,
  o: { and?: Permission; translatable?: "values" | "fields" } = {},
): string {
  return (
    `Needs \`${op.permission}\`` +
    (o.and ? ` and \`${o.and}\`` : "") +
    (op.alsoAllowed.length
      ? ` (or \`${op.alsoAllowed.join("`, `")}\` for translatable ${o.translatable ?? "values"} outside the event's default locale)`
      : "") +
    (op.confirm ? ". MCP tools confirm it before applying." : ".")
  );
}

const toJsonSchema = (s: z.ZodType) => {
  const out = z.toJSONSchema(s, {
    target: "draft-2020-12",
    io: "input",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  delete out.$schema;
  return out;
};

/** An operation as plain JSON for generators: input and output as JSON Schemas (draft 2020-12). */
export function catalogEntry(op: Operation<never>) {
  return {
    name: op.name,
    permission: op.permission,
    alsoAllowed: op.alsoAllowed,
    ...(op.alsoRequires ? { alsoRequires: op.alsoRequires } : {}),
    confirm: op.confirm,
    input: toJsonSchema(op.input),
    output: op.output ? toJsonSchema(op.output) : null,
    http: { method: op.http.method, path: op.http.path, status: op.http.status },
  };
}
