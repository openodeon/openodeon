/**
 * MCP resources and prompts: what an agent reads before it changes content.
 *
 * Resources:
 * - `openodeon://schema/content`: the contract's JSON Schemas (entities, items, blocks, queries),
 *   whose properties carry the field metadata as `x-field`, and the resources of the catalog with
 *   their owner, translatable fields and operations;
 * - `openodeon://blocks`: the block catalog, with the JSON Schema of each block's stored props
 *   and its fixtures;
 * - `openodeon://collections`: the organization's custom collections with their item schemas;
 * - `openodeon://docs/content`: how openodeon content works.
 *
 * Prompts: `import_lineup` (from a spreadsheet) and `translate_content` (into a language).
 */
import {
  blockCatalogDocument,
  resourceOperations,
  type CallerContext,
  type Services,
} from "@openodeon/core";
import { contractJsonSchema } from "@openodeon/schema";

export const RESOURCE_URIS = {
  schema: "openodeon://schema/content",
  blocks: "openodeon://blocks",
  collections: "openodeon://collections",
  docs: "openodeon://docs/content",
} as const;

let schemaText: string | null = null;

export function contentSchema(): string {
  schemaText ??= JSON.stringify({
    // Private resources are closed to agents: they are not described to them either.
    resources: resourceOperations()
      .filter((r) => !r.private)
      .map((r) => ({
        name: r.name,
        entity: r.entity,
        scope: r.scope,
        owner: r.parent,
        feed: r.feed,
        translatable: r.translatable,
        hasStatus: r.hasStatus,
        hasPosition: r.hasPosition,
        operations: r.operations.map((o) => o.name),
      })),
    contract: contractJsonSchema(),
  });
  return schemaText;
}

/** The block catalog with the JSON Schema of each block's stored props and its fixtures. */
export function blocksText(): string {
  return JSON.stringify(blockCatalogDocument());
}

/** Every live custom collection of the organization, with its schema, events first. */
export async function collectionsText(services: Services, ctx: CallerContext): Promise<string> {
  const out: unknown[] = [];
  let cursor: string | undefined;
  do {
    const page = await services.resource("collections").list(ctx, {
      limit: 500,
      ...(cursor ? { cursor } : {}),
    });
    for (const c of page.items as Record<string, unknown>[]) {
      out.push({
        id: c.id,
        eventId: c.eventId,
        key: c.key,
        name: c.name,
        jsonSchema: c.jsonSchema,
        updatedAt: c.updatedAt,
      });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return JSON.stringify({ collections: out });
}

export const CONTENT_DOC = `# How openodeon content works

## Hierarchy
- An organization holds events and a media library. An event has editions (one per year or run),
  participants (artists, speakers, teams), activities (what is on: a film, a show, a talk, with
  its title, description, picture and an activity type's fields), activity types, places (stages,
  rooms), partners, categories, tags, articles, FAQs, pages and custom collections. A venue (\`perpetual: true\`) has one edition without
  dates, and seasons: named runs of days (\`startsOn\` to \`endsOn\`) that never overlap.
- An edition holds sessions and maps. What is in an edition of the event's participants,
  activities, places and partners is said by entries: a lineup entry puts a participant on the
  edition's lineup with a billing rank, an activity entry puts an activity in it, a place entry a
  place, a partner entry a partner with that year's tags. The same participant, activity, place or
  partner is in as many editions as it has entries, so look for an existing one before creating
  another.
- A session is one occurrence: when, where, how to get in. What is on is its \`activityIds\` (in
  order: a short before a feature), its \`participants\` (each with a \`billing\`, \`headliner\` or
  \`support\`) or its \`label\` ("Doors open"), at least one. It has no title of its own: it is
  called by its label, else its first activity's title, else its headliners' names. A film shown
  three times is one activity and three sessions; \`sessions_duplicate\` copies a session.
- An article or an FAQ is in every edition, or only in the one its \`editionId\` names. Categories
  and tags are the event's and the same in every edition.
- Custom collections are event-defined types: a collection has a key and a JSON Schema; its items
  hold \`data\` that validates against it.
- Every item has a uuid \`id\` and an \`updatedAt\` version. Tools that create an item take its owner:
  \`event\` for an item made in an event, else \`editionId\` or \`collectionId\`; the owner never
  changes. Every tool scoped to an event names it \`event\`.

## Locales
- Translatable fields hold one value per BCP 47 locale: \`{"en": "Main stage", "fr": "Grande scène"}\`.
- The event's default locale is the source. The others are translations, tracked as \`missing\`,
  \`outdated\` (the source changed since) or \`current\`.
- Readers get one locale, falling back along \`fr-CA\`, \`fr\`, then the default locale.
- Updating a field replaces it whole. To add or change one locale of many fields, use
  \`translations_list_units\` and \`translations_update_units\`, which also keep the tracking right.

## Status and scheduling
- Items with \`status\` (sessions, lineup, activity, place and partner entries, articles, FAQs,
  pages, collection items) start as \`draft\`. They are public when \`status\` is \`published\` and
  \`publishedAt\` is absent or past; a future \`publishedAt\` schedules them. A participant, an
  activity, a place and a partner have no status: each is public in an edition exactly when its
  entry there is. A session is served once what it names is public.
- Publishing, unpublishing, scheduling and deleting ask for confirmation: the first call returns a
  preview and a token, the second call with the token applies it.
- Deleted items can be restored (\`*_restore\`); lists show them with \`deleted: "true"\`.

## References
- Fields ending in \`Id\` or \`Ids\` name other items by uuid: sessions and maps of the same
  edition; participants, activities, activity types, places, partners, categories, tags,
  collections and editions of the same event; media of the organization. A session that names a
  place, an activity or a participant not yet in its edition puts it there, with the session's own
  status, and an activity entry does the same for the activity's participants: publish the entry
  to announce it when it was written as a draft. A missing one fails with \`reference_not_found\`
  and the \`field\`.
- An activity's \`data\` holds its type's fields and must match the type's \`jsonSchema\`
  (\`invalid_data\` with the \`path\`); a participant's \`role\` is a key of the type's \`roles\`.
- Markdown refers to media as \`media:<id>\`: \`![Site map](media:<id>)\`.
- Custom collection schemas mark references with \`x-odeon-ref\` and translatable strings with
  \`x-odeon-translatable\`.

## The website
- A site is drafted, then published as numbered versions. The draft is the site document
  (\`site_get\`, \`site_update\`: theme, navigation, footer, home page) and the pages with their
  blocks (\`pages_*\`, \`page_blocks_*\`; read \`blocks_list\` first).
- A page's \`status\` says whether it is part of the next publish. Nothing a draft holds is public
  until \`site_publish\`, which asks for confirmation with the diff. \`site_diff\` shows it before,
  \`site_preview\` compiles the draft, \`site_rollback\` makes an earlier version live again.
- Writing the draft needs \`site:write\`, putting it live \`site:publish\`.

## Errors and limits
- Errors are \`{ "error": { "code", ... } }\` codes, never prose. \`forbidden\` names the missing
  \`permission\`: your access is the person's role, narrowed to the token's scopes.
- Lists are paginated with \`cursor\` and \`nextCursor\`. Bulk upserts take up to 500 items.
- \`q\` on a list finds items by what names them (names, titles, slugs; an entry by its item's
  name, a session by its label, its activities' titles and its participants' names), in any locale, ignoring case and accents; every word must match and
  the last may be the start of a word. Use it to find an id before changing an item.
- Every call is recorded in the organization's audit log with your client's name.
`;

export const IMPORT_LINEUP_PROMPT = (a: { eventId: string; editionId: string }) =>
  `Import a lineup from a spreadsheet into openodeon (event ${a.eventId}, edition ${a.editionId}).

1. Ask me for the spreadsheet as CSV text (UTF-8) if I have not given it.
2. Call \`imports_create\` with \`event\`, \`editionId\`, \`target: "participants"\` (or "activities"
   for films or shows, then "sessions" for a schedule with times and stages naming the activities
   by their keys) and the file as \`content\`.
3. Read the suggested mapping and the column samples. Fix it with \`imports_update_mapping\`: map the
   name column, the bio columns per locale (\`{ column, locale }\`), \`rank\` for billing, and set a
   \`key\` column if the file has stable ids so re-importing updates instead of duplicating.
4. Call \`imports_preview\` and show me the totals and every row with \`error\`, with its codes.
5. When I agree, call \`imports_apply\`: it returns a preview and a confirmation token; show it to me,
   then call it again with the token. Follow progress with \`imports_get\`.
Items are created as drafts unless the mapping's \`status\` says otherwise.`;

export const TRANSLATE_PROMPT = (a: { eventId: string; locale: string }) =>
  `Translate the content of openodeon event ${a.eventId} into ${a.locale}.

1. Call \`translations_get_progress\` with \`event\` and \`locale\` to see how much is missing or outdated.
2. Call \`glossary_list\` and follow it: terms in \`keepLocales\` stay as they are; terms with a
   translation for ${a.locale} use it.
3. Call \`translations_list_units\` with \`event\`, \`locale: "${a.locale}"\` and \`state: "missing,outdated"\`,
   a page at a time (\`cursor\`).
4. Translate each unit's \`source\`. Respect \`kind\` (keep markdown syntax and \`media:<id>\` links;
   slugs are lowercase with hyphens), \`maxLength\`, and the entity label and field as context.
5. Write each page back with \`translations_update_units\` (\`event\`, \`locale\`, \`units\` of
   \`{ id, target, sourceHash }\`). Units reported \`outdated\` changed meanwhile: fetch and redo them.
6. Repeat until no unit is missing or outdated, then report the counts.`;
