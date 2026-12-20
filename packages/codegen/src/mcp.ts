/**
 * The MCP tool list, generated from the resource catalog the `/v1` API is built from
 * (`resourceCatalog()` of @openodeon/core: resources and their operations, the import operations and
 * the translation operations). Written to `apps/server/mcp/tools.json`, committed, and checked by
 * `pnpm codegen:check`. The server lists and runs tools from that file, so a new resource or
 * operation in the catalog becomes a tool with no code of its own.
 *
 * Naming, fixed once (a rename is a breaking change):
 *
 * - a resource's operation: `<resource>_<operation>`, both in snake case: `sessions_create`,
 *   `lineup_entries_bulk_upsert`, `collection_items_list`, `media_import_url`;
 * - an operation that is not a resource's, named `<group>.<operation>` in the catalog:
 *   `<group>_<operation>` in snake case: `imports_preview`, `glossary_create`,
 *   `string_overrides_update`, `translations_list_units`.
 * - the operation is a verb: `list`, `get`, `create`, `update`, `delete`, `restore`, followed by a
 *   noun for a part (`builds_list_logs`), or a verb of its own for any other action (`publish`).
 *
 * Out of MCP: an operation needing a permission tokens never carry (`settings:manage`,
 * `members:manage`; so no event writes), and creating, deleting or restoring events and editions.
 *
 * Titles and descriptions are English: they document the tools for AI agents, as the OpenAPI
 * document's summaries do for developers, and are not interface strings.
 */

/** The catalog as `resourceCatalog()` returns it (plain JSON). */
export interface CatalogJson {
  resources: {
    name: string;
    entity: string;
    entityType: string;
    scope: string;
    parent: { field: string; kind: string } | null;
    feed: string | null;
    /** Private data closed to MCP: no tool is emitted for it. */
    private?: boolean;
    translatable: string[];
    hasStatus: boolean;
    hasPosition: boolean;
    operations: CatalogOperation[];
  }[];
  operations: (CatalogOperation & { alsoRequires?: string[] })[];
  translations: CatalogOperation[];
  /** The website's operations. */
  site?: CatalogOperation[];
  /** The app's operations. */
  app?: CatalogOperation[];
  /** Push reads. Nothing that sends is in the catalog. */
  push?: CatalogOperation[];
  /** Native app build drafts and reads. Nothing that starts a build is in the catalog. */
  builds?: CatalogOperation[];
  /** Reading the usage counters. */
  insights?: CatalogOperation[];
  /** Ticketing: prices on many sessions, copying a catalog. Nothing of credentials or orders. */
  tickets?: CatalogOperation[];
}

interface CatalogOperation {
  name: string;
  permission: string;
  alsoAllowed?: string[];
  confirm: boolean;
  input: JsonSchema;
  output: JsonSchema | null;
  http: { method: string; path: string; status: number };
}

type JsonSchema = Record<string, unknown>;

export interface McpTool {
  name: string;
  title: string;
  description: string;
  /** What the server calls. */
  operation:
    | { kind: "resource"; resource: string; name: string }
    | { kind: "operation"; name: string }
    | { kind: "translation"; name: string }
    | { kind: "site"; name: string }
    | { kind: "app"; name: string }
    | { kind: "push"; name: string }
    | { kind: "builds"; name: string }
    | { kind: "insights"; name: string }
    | { kind: "tickets"; name: string };
  /** Permission needed to list and start the tool. */
  permission: string;
  /** Other permissions that also let a caller start it (a translator's update). */
  alsoAllowed: string[];
  /** Two calls: a preview with a confirmation token, then the change. */
  confirm: boolean;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean };
  inputSchema: JsonSchema;
  outputSchema: JsonSchema | null;
  /** Set for a deprecated tool: why, and what to use. Listed until the next major. */
  deprecated?: string;
}

export interface McpToolList {
  $comment: string;
  /** Bumped only if this file's own shape changes. */
  toolsVersion: 1;
  /** The permissions a token may carry, which are the OAuth scopes. */
  scopes: string[];
  tools: McpTool[];
}

/** Permission names tokens may carry (`TOKEN_SCOPES` in @openodeon/core). */
export const MCP_SCOPES = [
  "content:read",
  "content:write",
  "content:publish",
  "media:write",
  "translations:write",
  "import:run",
  "audit:read",
  "site:write",
  "site:publish",
  "app:write",
  "app:publish",
  "forms:read",
  "forms:write",
  "push:write",
  "builds:write",
  "insights:read",
  "tickets:write",
  "orders:read",
  "checkin:scan",
];

/** Resources an agent may only read and update. */
const READ_AND_UPDATE_ONLY = new Set(["events", "editions"]);
const READ_AND_UPDATE = new Set(["list", "get", "update"]);

const snake = (s: string) =>
  s
    .replace(/-/g, "_")
    .replace(/\./g, "_")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();

export function toolName(group: string, operation: string): string {
  return `${snake(group)}_${snake(operation)}`;
}

const READ_OPERATIONS = new Set([
  "list",
  "get",
  "listUnused",
  "listUsage",
  "imports.list",
  "imports.get",
  "imports.listItems",
  "translations.listUnits",
  "translations.getProgress",
  "translations.export",
  "translations.getImport",
  "glossary.list",
  "glossary.get",
  "glossary.match",
  "stringOverrides.list",
  "stringOverrides.listMessages",
  "stringOverrides.get",
  "site.get",
  "site.preview",
  "site.diff",
  "siteVersions.list",
  "siteVersions.get",
  "blocks.list",
  "app.get",
  "app.preview",
  "app.diff",
  "appVersions.list",
  "appVersions.get",
  "appControls.get",
  "push.getAudience",
  "push.listDeliveries",
  "builds.list",
  "builds.get",
  "builds.listLogs",
  "appIdentity.get",
  "insights.get",
]);

// ---------------------------------------------------------------------------------------------
// JSON Schema shaping

/**
 * MCP wants an object at the root of a tool's schema. Catalog schemas named with an id are a
 * `$ref` into `$defs`: the referenced object is lifted to the root, `$defs` kept for nested refs.
 * The uuid `pattern` zod writes next to `format: uuid` is dropped: `format` says the same, and the
 * pattern repeated in every id field makes the list several times larger for an agent to read.
 */
export function rootObject(schema: JsonSchema): JsonSchema {
  let out = compact(schema) as JsonSchema;
  const ref = out.$ref;
  if (typeof ref === "string" && ref.startsWith("#/$defs/")) {
    const defs = out.$defs as Record<string, JsonSchema>;
    const target = defs[ref.slice("#/$defs/".length)]!;
    const { $ref: _r, ...rest } = out;
    out = { ...target, ...rest };
  }
  if (out.type !== "object") throw new Error("tool schemas must be objects");
  return pruneDefs(out);
}

const SAFE_INT = Number.MAX_SAFE_INTEGER;

function compact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(compact);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (k === "pattern" && o.format === "uuid") continue;
      // zod's bounds of a safe integer say nothing an agent needs.
      if ((k === "minimum" && x === -SAFE_INT) || (k === "maximum" && x === SAFE_INT)) continue;
      out[k] = compact(x);
    }
    return out;
  }
  return v;
}

/** Keeps only the `$defs` the schema refers to, directly or through other defs. */
function pruneDefs(schema: JsonSchema): JsonSchema {
  const defs = schema.$defs as Record<string, JsonSchema> | undefined;
  if (!defs) return schema;
  const { $defs: _d, ...body } = schema;
  const used = new Set<string>();
  const visit = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "$ref" && typeof x === "string" && x.startsWith("#/$defs/")) {
          const name = x.slice("#/$defs/".length);
          if (!used.has(name)) {
            used.add(name);
            visit(defs[name]);
          }
        } else visit(x);
      }
    }
  };
  visit(body);
  if (used.size === 0) return body;
  return { ...body, $defs: Object.fromEntries([...used].sort().map((n) => [n, defs[n]!])) };
}

/** Adds `confirmationToken` to a confirmed tool's input. */
function withConfirmation(input: JsonSchema): JsonSchema {
  return {
    ...input,
    properties: {
      ...(input.properties as JsonSchema),
      confirmationToken: {
        type: "string",
        description:
          "Leave out on the first call, which changes nothing and returns a preview and a token. Call again with the same arguments and this token to apply.",
      },
    },
  };
}

/** A confirmed tool's output: a preview with its token, or the change applied. */
function confirmedOutput(output: JsonSchema | null): JsonSchema {
  const result = output ? rootObject(output) : { type: "object", properties: {} };
  const { $defs, ...resultSchema } = result;
  return {
    type: "object",
    properties: {
      status: { type: "string", enum: ["confirmation_required", "applied"] },
      preview: {
        type: "object",
        description: "What the change would do: the affected items with their labels and changes.",
      },
      confirmationToken: { type: "string" },
      expiresAt: { type: "string", format: "date-time" },
      result: resultSchema,
    },
    required: ["status"],
    ...($defs ? { $defs } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Titles and descriptions

const LOCALES =
  'Translatable fields are objects keyed by BCP 47 locale, e.g. `{"en": "Main stage", "fr": "Grande scène"}`; the event\'s default locale is the source the others are translated from.';
const PAGING =
  "Returns `{ items, nextCursor }`: pass `nextCursor` as `cursor` for the next page until it is null. `limit` defaults to 100 (at most 500).";
const IDS = "Ids are uuids.";
const VERSION =
  "Pass `ifMatch` (the item's `updatedAt` as read) to fail with `version_mismatch` if someone changed it since.";
const ERRORS =
  'Errors come back as a tool error whose text is JSON `{ "error": { "code", ... } }` with a machine-readable code (`forbidden` with the missing `permission`, `not_found`, `reference_not_found` with `field`, ...).';
const CONFIRM =
  'Needs confirmation: the first call changes nothing and returns `status: "confirmation_required"`, a `preview` of the affected items and a `confirmationToken` valid for 5 minutes; show the preview to the user, then call again with the same arguments plus `confirmationToken`. The token works once, only for this user, client and arguments, and is refused if an affected item changed meanwhile.';

function words(name: string) {
  return name.replace(/-/g, " ");
}
function singular(name: string) {
  const w = words(name);
  if (w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w === "media") return "media item";
  return w.endsWith("s") ? w.slice(0, -1) : w;
}
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

type Resource = CatalogJson["resources"][number];

function ownerText(r: Resource) {
  if (!r.parent) {
    return r.scope === "organization" ? "It belongs to the organization." : "";
  }
  return `It belongs to an ${r.parent.kind}: \`${r.parent.field}\` names it on creation and never changes.`;
}

/**
 * A page's status makes nothing public by itself: it says whether the page is part of
 * the next publish of the site.
 */
const PAGE_TEXT: Record<string, { title: string; description: string }> = {
  publish: {
    title: "Include a page in the next publish",
    description: `Sets a page's \`status\` to \`published\`: it is part of the next publish of the site. Nothing becomes public until \`site_publish\`. ${VERSION} ${CONFIRM}`,
  },
  unpublish: {
    title: "Leave a page out of the next publish",
    description: `Takes a page back to \`draft\`: the next publish of the site leaves it out. The live site keeps it until then. ${VERSION} ${CONFIRM}`,
  },
  schedule: {
    title: "Include a page from a time on",
    description: `Sets a page's \`publishedAt\` (UTC, \`2027-07-14T18:00:00Z\`): a publish of the site after that time includes it. ${VERSION} ${CONFIRM}`,
  },
  publication: {
    title: "Include or leave out many pages",
    description: `Applies one \`action\` to up to 500 pages in one transaction: \`publish\` includes them in the next publish of the site, \`unpublish\` leaves them out, \`schedule\` includes them in a publish after \`publishedAt\` (UTC). \`items\` lists \`{ id, ifMatch? }\`. Nothing becomes public until \`site_publish\`. One failing item fails all, with its \`index\`. ${CONFIRM}`,
  },
  delete: {
    title: "Delete a page",
    description: `Deletes a page (it can be restored with \`pages_restore\`). The live site keeps it until the next publish. ${VERSION} ${CONFIRM}`,
  },
};

function resourceText(r: Resource, op: CatalogOperation): { title: string; description: string } {
  if (r.name === "pages" && PAGE_TEXT[op.name]) return PAGE_TEXT[op.name]!;
  const one = singular(r.name);
  const many = words(r.name);
  const translatable = r.translatable.length
    ? ` Translatable fields: ${r.translatable.map((f) => `\`${f}\``).join(", ")}. ${LOCALES}`
    : "";
  const status = r.hasStatus
    ? " New items are `draft`; publishing is a separate, confirmed tool."
    : "";
  switch (op.name) {
    case "list":
      return {
        title: `List ${many}`,
        description: `Lists ${many}, filtered by owner (\`event\`, \`edition\` or \`collection\` uuid), ${r.hasStatus ? "`status`, " : ""}and \`deleted=true\` for deleted ones, sorted by \`sort\`. ${PAGING} Each item is the full ${one} with \`id\`, \`updatedAt\` and translatable fields in every locale.`,
      };
    case "get":
      return {
        title: `Get a ${one}`,
        description: `Returns one ${one} by \`id\`, with every locale of its translatable fields and its \`updatedAt\` version. ${IDS}`,
      };
    case "create":
      return {
        title: `Create a ${one}`,
        description: `Creates a ${one} and returns it. ${ownerText(r)}${status}${r.hasPosition ? " It goes to the end of its siblings unless `position` is given." : ""} \`id\` is optional (choose it for an idempotent create).${translatable} References (\`...Id\`, \`...Ids\`) must name live items of the same event or edition. ${ERRORS}`,
      };
    case "update":
      return {
        title: `Update a ${one}`,
        description: `Changes fields of a ${one}: \`changes\` holds only the fields to change; a field set to null is removed. A field you send replaces the whole field: for a translatable field, send every locale you keep (read the item first), or use \`translations_update_units\` to add one locale.${r.translatable.length ? " A translator may change translatable fields outside the source locale only." : ""}${r.hasStatus && r.name !== "pages" ? " Setting `status` or `publishedAt` needs `content:publish`." : ""}${r.name === "pages" ? " `blocks` is the page's whole list of stored blocks; to change one block use the `page_blocks_*` tools." : ""} ${VERSION} Returns the item.${translatable}`,
      };
    case "delete":
      return {
        title: `Delete a ${one}`,
        description: `Deletes a ${one} (it can be restored with \`${toolName(r.name, "restore")}\`). Deleting a published one needs \`content:publish\`. ${VERSION} ${CONFIRM}`,
      };
    case "restore":
      return {
        title: `Restore a ${one}`,
        description: `Restores a deleted ${one} by \`id\` and returns it. Find deleted items with \`${toolName(r.name, "list")}\` and \`deleted: "true"\`.`,
      };
    case "reorder":
      return {
        title: `Reorder ${many}`,
        description: `Sets \`position\` of several ${many} at once: \`items\` is a list of \`{ id, position }\`. Returns the reordered items.`,
      };
    case "publish":
      return {
        title: `Publish a ${one}`,
        description: `Publishes a ${one} now: \`status\` becomes \`published\` and it appears in public feeds. ${VERSION} ${CONFIRM}`,
      };
    case "unpublish":
      return {
        title: `Unpublish a ${one}`,
        description: `Takes a ${one} back to \`draft\`: it disappears from public feeds. ${VERSION} ${CONFIRM}`,
      };
    case "schedule":
      return {
        title: `Schedule a ${one}`,
        description: `Publishes a ${one} at \`publishedAt\` (UTC, \`2027-07-14T18:00:00Z\`): it is public from then on. ${VERSION} ${CONFIRM}`,
      };
    case "publication":
      return {
        title: `Publish, unpublish or schedule many ${many}`,
        description: `Applies one \`action\` to up to 500 ${many} in one transaction: \`publish\` (public now), \`unpublish\` (back to \`draft\`) or \`schedule\` (public from \`publishedAt\`, UTC, \`2027-07-14T18:00:00Z\`). \`items\` lists \`{ id, ifMatch? }\`; each item is written as its own publish, unpublish or schedule. One failing item fails all, with its \`index\`. Returns the items. ${CONFIRM}`,
      };
    case "bulkUpsert":
      return {
        title: `Create or update many ${many}`,
        description: `Creates or updates up to 500 ${many} in one transaction: each item is matched by \`id\`, or by \`ref\` (its id in an external system named by \`source\`), and otherwise created. An item with neither is created. Fields follow \`${toolName(r.name, "create")}\`; for an existing item, fields given replace the stored ones (translatable fields whole). Returns per item \`created\`, \`updated\` or \`unchanged\` with its id. One failing item fails all, with its \`index\`.${translatable}`,
      };
    case "createUploadLink":
      return {
        title: "Get an address to upload a file to",
        description:
          'Returns `{ url, expiresAt, maxBytes }`: an address that takes a file from disk into the media library, since a tool call cannot carry one. Send the file yourself as the body of a `PUT` to `url` (`curl -sS -T picture.jpg "<url>"`): the answer is the new media item, JSON with its `id`. The type is sniffed from the bytes (JPEG, PNG, WebP, AVIF, GIF, SVG, PDF, MP4, WebM; `unsupported_type` otherwise), at most `maxBytes`. The link lasts 15 minutes and takes several files, one request each; anyone holding it uploads as you, so it goes nowhere but that command. Then set `alt` and `credit` with `media_update`. For a file already on the web, `media_import_url` needs no link.',
      };
    case "importUrl":
      return {
        title: "Upload media from a URL",
        description:
          "The server downloads a JPEG, PNG, WebP, AVIF, GIF, SVG or PDF from a public `http(s)` URL into the media library and returns the new media item (with its public `url` when the server has one). Private and local addresses are refused (`url_not_allowed`), as are other types (`unsupported_type`). `alt` and `credit` are `{locale: text}`. Refer to it from content by its `id` (`imageId`, ...) or in markdown as `media:<id>`.",
      };
    case "listUnused":
      return {
        title: "Find unused media",
        description: `Lists live media items nothing refers to (no media field, custom item reference or \`media:<id>\` in markdown), oldest first. ${PAGING}`,
      };
    case "deleteUnused":
      return {
        title: "Delete unused media",
        description: `Deletes the given media items (\`ids\`, up to 500) that are still unused when applied; used or unknown ones are left alone. Returns \`{ deleted, inUse, notFound }\`; \`media_list_usage\` tells where an item in \`inUse\` is used. ${CONFIRM}`,
      };
    case "copy":
      return {
        title: "Copy a map into an edition",
        description: `Copies map \`id\` and its features into edition \`editionId\` (last year's map into this year's) and returns \`{ map, features, scenery }\`. The copy is a draft. A feature standing for a place takes the place of the new edition with the same slug; one with no match becomes scenery named as the place was. A feature standing for a custom item keeps it when the item is in the new edition's event. \`scenery\` lists the copied features that lost their target. Copying a published feature needs \`content:publish\`. ${ERRORS}`,
      };
    case "rebuildTiles":
      return {
        title: "Prepare a map's streets again",
        description: `Cuts map \`id\`'s tile file from the install's tile source again, for when the operator has updated the source; changing \`bounds\` or \`basemap\` does it by itself. Returns the map; a job sets \`tiles.state\` to \`building\`, then \`ready\` or \`failed\` with a \`code\` (\`tiles_too_large\`: smaller bounds). \`map_tiles_unavailable\` when the install has no tile source, \`map_without_streets\` for \`basemap: none\`, \`map_without_bounds\` without bounds. ${ERRORS}`,
      };
    case "duplicate":
      return {
        title: "Duplicate a session",
        description: `Creates a draft copy of session \`id\` at the end of its edition's sessions, with the same activities, participants, label, place, category, times, admission, tags and links, not cancelled or postponed, and returns it. Change its times with \`${toolName("sessions", "update")}\`: a film shown twice is one activity named by two sessions. ${ERRORS}`,
      };
    case "listUsage":
      return {
        title: "Find where a media item is used",
        description: `Lists the live items referring to media item \`id\`, drafts included: one entry per item and field, with its \`resource\` (as in these tools' names), \`id\`, \`label\` (in \`locale\` when translated), \`eventId\`/\`editionId\`/\`collectionId\`, \`draft\`, and how it refers: \`kind: "field"\` (a media field such as \`imageId\`), \`"markdown"\` (\`media:<id>\` in a markdown \`field\`, with the \`locales\` of the texts) or \`"collection"\` (a custom item's \`data\` at \`path\`). Empty exactly when the item is unused (\`media_list_unused\`). Check it before deleting a media item: deleting empties the fields that show it and breaks the links to it in texts. ${PAGING}`,
      };
  }
  return {
    title: `${cap(words(op.name))} ${many}`,
    description: `Runs \`${op.http.method.toUpperCase()} /v1${op.http.path}\`.`,
  };
}

const OPERATION_TEXT: Record<string, { title: string; description: string }> = {
  "imports.list": {
    title: "List imports",
    description: `Lists CSV and ICS imports, newest first, optionally of one \`event\`. ${PAGING}`,
  },
  "imports.create": {
    title: "Start an import",
    description:
      "Starts a CSV or ICS import into an event (`eventId`, and `editionId` for sessions, and to put imported participants, places and partners in that edition): pass the file's text as `content`. Returns the import with its columns (up to five sample values each) and a suggested `mapping` for `target` (default `sessions`). Nothing is written to the content yet. Next: check or change the mapping with `imports_update_mapping`, then `imports_preview`.",
  },
  "imports.get": {
    title: "Get an import",
    description:
      "Returns an import: status (`uploaded`, `previewed`, `applying`, `applied`, `failed`), columns, mapping and its problems, the stored preview, and counts. `suggest` proposes a mapping for another target.",
  },
  "imports.updateMapping": {
    title: "Set an import's mapping",
    description:
      "Replaces the mapping of columns to fields (`{ version: 1, target, key?, source?, status, dateFormat?, fields: { <field>: { column } | [{ column, locale }] | { constant } } }`; relations by name with `create: true` to create missing places, categories, participants or tags). The import goes back to `uploaded`; mapping problems are listed as codes and block the preview.",
  },
  "imports.preview": {
    title: "Preview an import",
    description:
      "Runs every row exactly as applying would and writes nothing: per row `create`, `update`, `unchanged` or `error` (codes, field, column), totals, related items it would create, and sample documents. Needs `content:write` too.",
  },
  "imports.apply": {
    title: "Apply an import",
    description: `Applies a previewed import as a background job and returns the import in status \`applying\`; follow it with \`imports_get\`. Needs a current preview. The confirmation preview shows the import's stored preview totals. ${CONFIRM}`,
  },
  "imports.listItems": {
    title: "List what an import did",
    description: `Lists, in row order, what applying an import did: per row of the file (\`kind: "row"\`) its \`outcome\` (\`created\`, \`updated\`, \`unchanged\`, \`failed\` with \`errors\` codes) and the item (\`resource\`, \`id\`, current \`label\`, \`exists\`, \`deleted\`), and the related items rows created by name (\`kind: "related"\`: places, tags, participants...). Filter by \`outcome\`, \`kind\` or \`resource\`. ${PAGING}`,
  },
  "translations.listUnits": {
    title: "Fetch translation units",
    description: `Fetches translation units of an event (\`event\`) for one target \`locale\`, in batches: each unit has its \`id\`, the \`source\` text (event's default locale), the current \`target\`, its \`state\` (\`missing\`, \`outdated\`, \`current\`), the entity label and field (context), \`kind\` (\`text\`, \`markdown\`, \`slug\`), \`maxLength\`, the glossary terms found in the source and \`sourceHash\`. Filter with \`state: "missing,outdated"\`, \`entityType\` or \`entity\`. ${PAGING} Keep markdown syntax, \`media:<id>\` references and placeholders as they are.`,
  },
  "translations.getProgress": {
    title: "Translation progress",
    description:
      "Counts units per locale and entity type (`total`, `missing`, `outdated`, `current`) for an event, for one `locale` or every enabled locale but the source.",
  },
  "translations.updateUnits": {
    title: "Write translations",
    description:
      "Writes up to 500 translations of an event (`eventId`) in one target `locale`: `units` is a list of `{ id, target, sourceHash }` with ids and hashes from `translations_list_units`. A unit whose source changed since is not written (`outdated`, with the new hash). Returns a result per unit: `written`, `unchanged`, `confirmed`, `outdated` or `failed` with a code (`too_long`, `invalid_slug`, `list_incomplete`, ...). The source locale cannot be written here.",
  },
  "translations.export": {
    title: "Export translations",
    description:
      'Exports an event\'s units in one locale as XLIFF 2.0 or CSV text (`format`), all or only missing and outdated ones (`scope: "todo"`). Returns `{ body, contentType, filename }`.',
  },
  "translations.import": {
    title: "Import translations",
    description:
      "Imports an XLIFF 2.0 or CSV file of one locale (`content`, with `event`, `locale`, `format`). Up to 500 units are applied at once; a larger file is applied by a job (`translations_get_import`). Returns counts per result.",
  },
  "translations.getImport": {
    title: "Get a translation import",
    description: "Progress and report of a translation import applied by a job.",
  },
  "glossary.list": {
    title: "List glossary terms",
    description: `Lists the organization's glossary: terms with the locales they stay as they are in, translations per locale and a note. ${PAGING}`,
  },
  "glossary.get": {
    title: "Get a glossary term",
    description: "Returns one glossary term by `id`.",
  },
  "glossary.create": {
    title: "Add a glossary term",
    description:
      "Adds a term: `term`, `keep` (locales it is never translated in), `translations` (`{locale: text}`) and an optional `note`. A locale is either kept or translated, not both.",
  },
  "glossary.update": {
    title: "Update a glossary term",
    description: "Changes fields of a glossary term (`changes`). Returns the term.",
  },
  "glossary.delete": {
    title: "Delete a glossary term",
    description: `Deletes a glossary term. ${CONFIRM}`,
  },
  "glossary.match": {
    title: "Find glossary terms in a text",
    description:
      "Returns the glossary terms found in `text` (case-insensitive, at word boundaries), with how each should be rendered in `locale`.",
  },
  "stringOverrides.list": {
    title: "List interface string overrides",
    description:
      "Lists an event's overrides of interface strings (the public site's `site` and the apps' `app` catalogs), by catalog and locale.",
  },
  "stringOverrides.listMessages": {
    title: "List interface strings",
    description:
      "Lists the messages of the `site` or `app` catalog that can be overridden: id, English text, the catalog's text in `locale` and the event's override if any.",
  },
  "stringOverrides.get": {
    title: "Get an interface string override",
    description: "Returns one override by event, catalog, locale and message id.",
  },
  "stringOverrides.update": {
    title: "Override an interface string",
    description:
      "Sets the event's text for one interface message in one locale. `value` is ICU MessageFormat and must use exactly the English message's placeholders (`{count}`, plurals). Overriding the default locale needs `content:write`.",
  },
  "stringOverrides.delete": {
    title: "Remove an interface string override",
    description: `Removes an override: the catalog's text is used again. ${CONFIRM}`,
  },
};

const BLOCKS =
  "Read `blocks_list` first: a block is `{ id, type, variant?, props, moments?, children? }` with `type` a `name@major` of the catalog and stored `props` whose translatable values are `{ locale: value }`. Only a `section` holds `children`.";
const PAGE_VERSION =
  "Pass `ifMatch` (the page's `updatedAt` as read) to fail with `version_mismatch` if the page changed since. Returns the page.";

const SITE_TEXT: Record<string, { title: string; description: string }> = {
  "site.get": {
    title: "Get the site document",
    description:
      "Returns the site document of an event: title, home page, logo, SEO defaults, theme, design, navigation, footer, header button, redirects and detail pages, with `liveVersion` (the published version, or null) and its `updatedAt` version. `site_not_found` until its first write.",
  },
  "site.update": {
    title: "Update the site document",
    description: `Changes parts of an event's site document, theme tokens included: \`changes\` holds only the top-level parts to change (\`theme\`, \`navigation\`, \`footer\`, ...), each replaced whole; a part set to null is removed. The first write creates the document and needs \`title\`. A translator may change translatable values outside the source locale only. Nothing becomes public until \`site_publish\`. The response's \`warnings.contrast\` lists theme text pairs under 4.5:1. ${VERSION} ${LOCALES}`,
  },
  "site.preview": {
    title: "Preview the draft",
    description:
      "Compiles the draft of an event's site into a web layout snapshot for one `locale`: the site, navigation, theme and every page with its flattened blocks, pages outside the next publish marked `draft`. With `page`, that page is compiled whole and the others without their blocks. Nothing is stored or published.",
  },
  "site.diff": {
    title: "See what a publish would change",
    description:
      "Compares the draft with the live version (or two versions with `from` and `to`): pages added, removed and changed, per page the blocks added, removed, changed and moved, the parts of the site document that changed, changed slugs and string overrides, and warnings (links and markdown destinations to pages outside the version, `form` blocks whose form is not public, contrast, scheduled pages left out, missing and outdated translations per locale). `blockers` lists why a publish would fail (`home_page_missing`). `unchanged` is true when a publish would write nothing.",
  },
  "site.createPreviewLink": {
    title: "Make a preview link of the draft",
    description:
      "Returns a link that opens the draft of an event's site as a visitor would see it, for someone without an account: `url` on the site's canonical host, good for `expiresIn` seconds (24 hours by default, 7 days at most). Anyone holding the link reads the draft until it expires, and it cannot be revoked: make one only when the user asks for it. `site_url_missing` when the install has no address to serve the site on.",
  },
  "site.publish": {
    title: "Publish the site",
    description: `Publishes the draft of an event's site as a new version: the site document, the pages whose \`status\` is \`published\` with their blocks, and the event's string overrides. Visitors see it at once. Fails with \`home_page_missing\` unless the site document names a home page that is part of the version, and with \`invalid_blocks\` (page and block ids) when a block fails its schema. The preview is the diff and the version number. ${CONFIRM}`,
  },
  "site.unpublish": {
    title: "Take the site offline",
    description: `Makes no version live: the website answers nothing and the \`pages\` feed empties. The draft and the versions stay. ${CONFIRM}`,
  },
  "site.rollback": {
    title: "Roll the site back to a version",
    description: `Makes an earlier \`version\` live again. The draft is not touched: it still holds what was rolled back. The preview is the diff between the live version and the target. ${CONFIRM}`,
  },
  "siteVersions.list": {
    title: "List the site's versions",
    description:
      "Lists the published versions of an event's site, newest first, each with its number, note, author, time, whether it is live and the diff summary stored at publish. Returns `{ items, nextCursor }`.",
  },
  "siteVersions.get": {
    title: "Get a version of the site",
    description:
      "Returns one published version with its `body`: the site document, the pages with their blocks and the string overrides it froze.",
  },
  "blocks.list": {
    title: "Get the block catalog",
    description:
      "Returns every block type that can be placed on a page: `type`, surfaces, variants (the first is the default), whether it holds children, its fallback, the paths of its translatable props, the JSON Schema of its stored props (field metadata as `x-field`) and fixtures to copy from.",
  },
  "pageBlocks.create": {
    title: "Add a block to a page",
    description: `Adds a block to a page, at \`position\` among its siblings (last when absent) and inside the section \`parentId\` when given. The block and its children get an id when they have none. ${BLOCKS} Media, page and item ids in props must exist (\`reference_not_found\` with \`path\`). ${PAGE_VERSION}`,
  },
  "pageBlocks.update": {
    title: "Change a block",
    description: `Changes one block of a page: \`changes.props\` is a JSON merge patch of its props (a key set to null is removed, a list is replaced whole), and \`variant\` and \`moments\` replace the placement (null removes). A translator may change translatable props outside the source locale only. ${PAGE_VERSION}`,
  },
  "pageBlocks.move": {
    title: "Move a block",
    description: `Moves a block of a page to \`position\` among its siblings, in the page or in the section \`parentId\`. ${PAGE_VERSION}`,
  },
  "pageBlocks.delete": {
    title: "Remove a block",
    description: `Removes a block from a page; a section goes with its children. ${PAGE_VERSION}`,
  },
};

const APP_VERSION =
  "Pass the `updatedAt` you read as `ifMatch` to fail with `version_mismatch` instead of overwriting a newer document.";
const APP_DRAFT = "Nothing reaches the apps until `app_publish`.";

/** The app's operations. */
const APP_TEXT: Record<string, { title: string; description: string }> = {
  "app.get": {
    title: "Get the app document",
    description:
      "Returns the app document of an event: name, icon and launch image, home screen, screens with their blocks, tab bar (`tabs`), More entries (`more`) and theme, with `liveVersion` (the published version, or null) and its `updatedAt` version. Before the first write it is the festival pack's default app, with `id` and `updatedAt` null.",
  },
  "app.update": {
    title: "Update the app document",
    description: `Changes parts of an event's app document, theme tokens included: \`changes\` holds only the top-level parts to change (\`tabs\`, \`more\`, \`theme\`, \`homeScreenId\`, \`screens\`, ...), each replaced whole; a part set to null is removed. Tabs (one to five), More entries and the home screen must name screens of the document, each screen once. Tab icons are one of a fixed set. The response's \`warnings.contrast\` lists text pairs of either palette under 4.5:1. ${APP_DRAFT} ${APP_VERSION}`,
  },
  "app.preview": {
    title: "Preview the app",
    description:
      "Compiles the draft of an event's app into an app layout snapshot for one `locale`: its screens with flattened blocks, the tab bar, the More entries and the theme, for a client that renders every app block. Nothing is stored or published.",
  },
  "app.createPreviewLink": {
    title: "Make a link that opens the draft app in openodeon Go",
    description:
      "Returns a link that opens the draft of an event's app in openodeon Go, the preview app for iOS and Android, for someone without an account: `url` on this server, good for `expiresIn` seconds (24 hours by default, 7 days at most). The phone follows the draft as it is edited. Anyone holding the link reads the draft until it expires, and it cannot be revoked: make one only when the user asks for it.",
  },
  "app.diff": {
    title: "Compare the app's draft and versions",
    description:
      "Compares the draft with the live version (or two versions with `from` and `to`): screens added, removed and changed, per screen the blocks added, removed, changed and moved, the other parts of the document that changed, changed string overrides of the `app` catalog, and warnings (contrast per palette, missing translations per locale). `unchanged` is true when a publish would write nothing.",
  },
  "app.publish": {
    title: "Publish the app",
    description: `Publishes the draft of an event's app as a new version: the app document and the event's overrides of the \`app\` catalog. Apps get it on their next check, connected ones within seconds. The website is not touched. The preview is the diff and the version number. ${CONFIRM}`,
  },
  "app.rollback": {
    title: "Roll the app back to a version",
    description: `Makes an earlier \`version\` of the app live again. The draft and the controls are not touched. The preview is the diff between the live version and the target. ${CONFIRM}`,
  },
  "appVersions.list": {
    title: "List the app's versions",
    description:
      "Lists the published versions of an event's app, newest first, each with its number, note, author, time, whether it is live and the diff summary stored at publish. Returns `{ items, nextCursor }`.",
  },
  "appVersions.get": {
    title: "Get a version of the app",
    description:
      "Returns one published version of the app with its `body`: the app document and the string overrides it froze.",
  },
  "appScreens.create": {
    title: "Add a screen to the app",
    description: `Adds a screen (\`title\` per locale, optional \`blocks\`) at \`position\` among the screens (last when absent). It gets an id when it has none; add it to \`tabs\` or \`more\` with \`app_update\` to make it reachable. ${APP_DRAFT} ${APP_VERSION}`,
  },
  "appScreens.update": {
    title: "Rename a screen",
    description: `Changes a screen's \`title\` (per locale). Its blocks change through the \`app_blocks_*\` tools. ${APP_VERSION}`,
  },
  "appScreens.delete": {
    title: "Remove a screen",
    description: `Removes a screen and its blocks. Refused (\`invalid_body\`) while a tab, a More entry or the home screen names it. ${APP_VERSION}`,
  },
  "appBlocks.create": {
    title: "Add a block to an app screen",
    description: `Adds a block to a screen, at \`position\` among its blocks (last when absent). A screen is a flat list of blocks whose type has the \`app\` surface (see \`blocks_list\`); another type is refused (\`invalid_body\`). The block gets an id when it has none. Media, page and item ids in props must exist (\`reference_not_found\` with \`path\`). ${APP_VERSION}`,
  },
  "appBlocks.update": {
    title: "Change a block of an app screen",
    description: `Changes one block of a screen: \`changes.props\` is a JSON merge patch of its props (a key set to null is removed, a list is replaced whole), and \`variant\` and \`moments\` replace the placement (null removes). ${APP_VERSION}`,
  },
  "appBlocks.move": {
    title: "Move a block of an app screen",
    description: `Moves a block of a screen to \`position\` among its blocks. ${APP_VERSION}`,
  },
  "appBlocks.delete": {
    title: "Remove a block from an app screen",
    description: `Removes a block from a screen. ${APP_VERSION}`,
  },
  "appControls.get": {
    title: "Get the app's controls",
    description:
      "Returns the app's emergency levers: `minSupportedBuild` and `recommendedBuild` per platform (`ios`, `android`), maintenance mode with its message, and the kill switches that are on (`block:<name>@<major>`), with their `updatedAt` version.",
  },
  "appControls.update": {
    title: "Change the app's controls",
    description:
      "Changes the app's emergency levers: `changes` holds the parts to change, each replaced whole. They apply at once, without a publish: builds below `minSupportedBuild` must update, maintenance mode hides the app behind its message, a `block:<name>@<major>` kill switch removes that block type from every screen. The preview is the controls before and after. Pass the `updatedAt` you read as `ifMatch`. " +
      CONFIRM,
  },
};

const PUSH_TEXT: Record<string, { title: string; description: string }> = {
  "push.getAudience": {
    title: "Count a push audience",
    description:
      "Counts the installs of an event (`eventId`) that an `audience` reaches now: those with a push token and notifications allowed, narrowed by every filter given (`favorited: { kind, id }`, `locales`, `platforms`, `topics`; `{}` is all). Returns `{ total, platforms: { ios, android }, locales }`. Use it to tell the user how many people a draft would reach.",
  },
  "push.listDeliveries": {
    title: "Read a push notification's results",
    description: `Lists what happened to a sent notification (\`id\`) per install: \`deviceId\`, \`platform\`, the \`locale\` of its text, \`status\` (\`pending\`, \`in_flight\`, \`sent\`, \`failed\`, \`invalid\` when the token was dead, \`cancelled\`), \`error\` and \`attempts\`. Filter with \`status\`. The totals are in the notification's \`results\` (\`push_notifications_get\`). ${PAGING}`,
  },
};

/** Push notifications are drafts for agents: a person sends them. */
const PUSH_DRAFTS =
  "Agents only draft: no tool sends, schedules or cancels a notification, a person does that from the admin. `state` (`draft`, `scheduled`, `sending`, `sent`, `cancelled`, `failed`), `results`, `startedAt`, `finishedAt` and `error` are set by the server; only a draft can be changed (`notification_not_draft`).";

/** The map's rules the schema leaves to the API. */
const MAP_TEXT: Record<string, string> = {
  maps: "Coordinates are WGS 84, rounded to 7 decimals by the server. `bounds` is at most 20 km a side. `tiles` is set by the server: with `basemap: streets` and bounds, the streets are prepared for the bounds in the background (`tiles.state`). A map with live features cannot be deleted (`map_not_empty`).",
  "map-features":
    "`geometry` is GeoJSON (`Point`, `LineString` or `Polygon` with one ring; `[longitude, latitude]`, rounded to 7 decimals by the server; a ring is closed for you). `target` is `{ entity, id }`: `place` and a place of the edition, or `collection:<key>` and an item of that collection; a feature with a target takes its name and has none of its own. A map holds one feature per target (`target_on_map`) and at most 2000 features (`map_full`). A feature is public only while its map and its target are.",
};

/** Builds are drafts for agents: a person starts them from the admin. */
const BUILD_DRAFTS =
  "Agents only prepare builds: no tool starts or cancels one, and store credentials and signing keys are never reachable here. A person starts a draft from the admin, which freezes its manifest and queues it for a build agent.";

const BUILD_STATES_TEXT =
  "`state`: `draft`, `requested`, `claimed`, `building`, then `built` (a dry run), `uploaded` (handed to the store, then `reviewStatus`: `processing`, `waiting_for_review`, `in_review`, `approved`, `rejected`, `live`), `failed` (with `error`) or `cancelled`.";

const BUILD_TEXT: Record<string, { title: string; description: string }> = {
  "builds.prepare": {
    title: "Prepare a build request",
    description: `Creates a draft build of an event's app (\`eventId\`) for \`platform\` (\`ios\`, \`android\`) from the app shell \`shellVersion\`, with optional \`buildNumber\` (else the next one), \`releaseNotes\` as \`{locale: text}\` and \`dryRun\` (an unsigned build, never uploaded). The server chooses where it goes (\`target\`: testers, or an Android file to upload by hand while Play does not take the app's builds) and its store \`version\`. Returns the build. ${BUILD_DRAFTS} Read \`app_identity_get\` first: its \`missing\` lists what a build still lacks.`,
  },
  "builds.updateDraft": {
    title: "Change a build request",
    description: `Changes a draft build (\`id\`): any field of \`builds_prepare\` but the event; \`null\` removes \`buildNumber\`. Only a draft (\`build_not_draft\`). ${BUILD_DRAFTS}`,
  },
  "builds.list": {
    title: "List an event's builds",
    description: `Lists the builds of an event (\`event\`), newest first, filtered by \`platform\` and \`state\`. ${BUILD_STATES_TEXT} ${PAGING}`,
  },
  "builds.get": {
    title: "Read a build and its store review status",
    description: `Returns one build (\`id\`): ${BUILD_STATES_TEXT} Also the agent, attempts, artifacts and the frozen manifest's name.`,
  },
  "builds.listLogs": {
    title: "Read a build's log",
    description:
      "Returns the build agent's log lines (`id`) after `after` (a `seq`), redacted. Ask again with the `last` returned until `done`.",
  },
  "appIdentity.get": {
    title: "Read the identity of an event's apps",
    description:
      "Returns an event's (`event`) app identity: bundle and application ids, the name per locale, icon and splash, version, store settings, rollout ring, and `missing`: what a real build of each platform still lacks. Changing it, and store credentials, are for a person in the admin.",
  },
};

function operationText(op: CatalogOperation) {
  if (SITE_TEXT[op.name]) return SITE_TEXT[op.name]!;
  if (APP_TEXT[op.name]) return APP_TEXT[op.name]!;
  if (PUSH_TEXT[op.name]) return PUSH_TEXT[op.name]!;
  if (BUILD_TEXT[op.name]) return BUILD_TEXT[op.name]!;
  if (INSIGHTS_TEXT[op.name]) return INSIGHTS_TEXT[op.name]!;
  if (TICKETS_TEXT[op.name]) return TICKETS_TEXT[op.name]!;
  return (
    OPERATION_TEXT[op.name] ?? {
      title: cap(words(op.name.replace(/\./g, " "))),
      description: `Runs \`${op.http.method.toUpperCase()} /v1${op.http.path}\` of the API with the same arguments.`,
    }
  );
}

const INSIGHTS_TEXT: Record<string, { title: string; description: string }> = {
  "insights.get": {
    title: "Read an event's usage statistics",
    description:
      "Reads one `section` of an event's (`event`) usage counters over local days `from` to `to` (included, at most 366): `overview` (installs now with platform, version and locale splits, installs first active in the range as `reach`, sessions, average session length, sessions per active install, ticket clicks and map opens in the apps, each day's active installs and the hourly curve), `content` (views in the apps and on the website and favorites per session, participant, place and article, views per screen and page), `partners` (impressions, views, clicks, click rate and reach per partner, in total, per surface and per day, with the promos naming it on their own lines; `partner` narrows to one, for a sponsor's report), `promos` (impressions, clicks and click rate per promo, in total, per surface, per slot and per day; with `edition`, the promos with an entry in it; `promo` narrows to one), `push` (per notification sent in the range: recipients, opens, installs that opened it and app sessions around the send; the share of installs with notifications on) or `website` (page views, daily visitors summed over the days, ticket clicks, map opens, referrers). The answer holds the section under its name. Counts are sums, never per person: reach exists in the apps only, and a website visitor on two days counts twice.",
  },
};

const TICKETS_TEXT: Record<string, { title: string; description: string }> = {
  "tickets.bulkApply": {
    title: "Put a price list and a capacity on many sessions",
    description: `Sets \`priceListId\` (null for none) and \`capacity\` (null for no limit), either or both, on the ticket sales of every live session of an edition (\`edition\`) the filters keep: \`category\`, \`place\`, \`season\`, \`activity\`, and \`sessionIds\`. A session without sales gets them. Returns the sessions \`created\`, \`updated\` and \`unchanged\`. At most 2,000 sessions. Needs the event's \`tickets\` product. ${IDS} ${ERRORS} ${CONFIRM}`,
  },
  "tickets.copy": {
    title: "Copy an edition's ticket catalog into another",
    description: `Copies the ticket types (as drafts, in order), price lists, edition pools of stock and ticket settings (sales closed) of edition \`from\` into edition \`to\` of the same event, which must have no ticket type yet (\`tickets_exist\`). When both editions have a first day, days and sale windows move by the days between them; otherwise sale windows are left out. Needs the event's \`tickets\` product. ${IDS} ${ERRORS}`,
  },
};

const AUDIT_TEXT = {
  title: "Read the audit log",
  description: `Lists the organization's audit log, newest first: every write through the admin, the API, MCP, jobs and the operator CLI, sign-ins, membership changes and refused permission checks. Filters: \`entityType\`, \`entityId\`, \`actor\` (user id), \`source\` (\`admin\`, \`api\`, \`mcp\`, \`job\`, \`operator\`), \`action\`, \`from\` and \`to\`. ${PAGING}`,
};

// ---------------------------------------------------------------------------------------------

function tool(
  name: string,
  text: { title: string; description: string },
  operation: McpTool["operation"],
  op: CatalogOperation,
  readOnly: boolean,
  deprecations: Record<string, string>,
): McpTool {
  const input = rootObject(op.input);
  const deprecated = deprecations[name];
  // A publication of many items may take them back to draft.
  const destructive = /delete|unpublish|remove|rollback|publication/i.test(op.name);
  return {
    name,
    title: text.title,
    description: [
      deprecated ? `DEPRECATED: ${deprecated}` : "",
      text.description,
      `Needs \`${op.permission}\`.`,
    ]
      .filter(Boolean)
      .join(" "),
    operation,
    permission: op.permission,
    alsoAllowed: op.alsoAllowed ?? [],
    confirm: op.confirm,
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: !readOnly && destructive,
      idempotentHint: readOnly,
    },
    inputSchema: op.confirm ? withConfirmation(input) : input,
    outputSchema: op.confirm
      ? confirmedOutput(op.output)
      : op.output
        ? rootObject(op.output)
        : null,
    ...(deprecated ? { deprecated } : {}),
  };
}

/**
 * The tool list of a catalog. `deprecations` (tool name to a message, from
 * `apps/server/mcp/deprecations.json`) marks tools that stay listed with a warning.
 */
export function emitMcpTools(
  catalog: CatalogJson,
  deprecations: Record<string, string> = {},
): McpToolList {
  const tools: McpTool[] = [];
  const allowed = (permission: string) => MCP_SCOPES.includes(permission);
  for (const r of catalog.resources) {
    // Private resources are closed to agents.
    if (r.private) continue;
    for (const op of r.operations) {
      if (!allowed(op.permission)) continue;
      if (READ_AND_UPDATE_ONLY.has(r.name) && !READ_AND_UPDATE.has(op.name)) continue;
      const name = toolName(r.name, op.name);
      let text = r.name === "audit" ? AUDIT_TEXT : resourceText(r, op);
      if (r.name === "push-notifications") {
        text = { ...text, description: `${text.description} ${PUSH_DRAFTS}` };
      }
      if (MAP_TEXT[r.name] && (op.name === "create" || op.name === "update")) {
        text = { ...text, description: `${text.description} ${MAP_TEXT[r.name]}` };
      }
      tools.push(
        tool(
          name,
          text,
          { kind: "resource", resource: r.name, name: op.name },
          op,
          READ_OPERATIONS.has(op.name),
          deprecations,
        ),
      );
    }
  }
  for (const op of catalog.operations) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "operation", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.translations) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "translation", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.site ?? []) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "site", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.app ?? []) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "app", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.push ?? []) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "push", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.builds ?? []) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "builds", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.insights ?? []) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "insights", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  for (const op of catalog.tickets ?? []) {
    if (!allowed(op.permission)) continue;
    const [group, name] = op.name.split(".") as [string, string];
    tools.push(
      tool(
        toolName(group, name),
        operationText(op),
        { kind: "tickets", name: op.name },
        op,
        READ_OPERATIONS.has(op.name),
        deprecations,
      ),
    );
  }
  const seen = new Set<string>();
  for (const t of tools) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(t.name)) throw new Error(`bad MCP tool name ${t.name}`);
    if (seen.has(t.name)) throw new Error(`two MCP tools named ${t.name}`);
    seen.add(t.name);
  }
  for (const d of Object.keys(deprecations)) {
    if (!seen.has(d)) throw new Error(`deprecations.json names ${d}, which is not a tool`);
  }
  return {
    $comment:
      "Generated by @openodeon/codegen from resourceCatalog() of @openodeon/core. Do not edit: run `pnpm codegen`. Tool names and input schemas only change additively (`pnpm mcp:breaking`).",
    toolsVersion: 1,
    scopes: MCP_SCOPES,
    tools,
  };
}
