/**
 * The draft store's API (`DraftApi`) over the SDK: each edit is the operation an API client would
 * use, with the document's `updatedAt` as `If-Match`.
 */
import type { Client } from "@openodeon/sdk";
import type { OverridesByLocale } from "@openodeon/schema";
import type { Edit, PageDoc, SiteDoc } from "./edits.ts";
import type { DraftApi } from "./store.ts";

export function apiDraftSource(api: Client, eventId: string): DraftApi {
  const asPage = (p: unknown) => p as PageDoc;
  return {
    getSite: async () => {
      try {
        return (await api.site.get({ event: eventId })) as unknown as SiteDoc;
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    listPages: async () => {
      const out: PageDoc[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await api.pages.list({
          event: eventId,
          limit: 500,
          ...(cursor ? { cursor } : {}),
        });
        out.push(...page.items.map(asPage));
        if (!page.nextCursor) return out;
        cursor = page.nextCursor;
      }
    },
    getPage: async (id) => asPage(await api.pages.get(id)),
    readStrings: async () => {
      const { items } = await api.stringOverrides.list({ event: eventId, catalog: "site" });
      const out: OverridesByLocale = {};
      for (const o of items) (out[o.locale] ??= {})[o.messageId] = o.value;
      return out;
    },
    send: async (edit: Edit, ifMatch: string) => {
      switch (edit.kind) {
        case "block.update":
          return asPage(
            await api.pageBlocks.update(edit.pageId, edit.blockId, edit.patch as never, {
              ifMatch,
            }),
          );
        case "block.add":
          return asPage(
            await api.pageBlocks.create(
              edit.pageId,
              {
                block: edit.block as never,
                parentId: edit.parentId,
                ...(edit.position === undefined ? {} : { position: edit.position }),
              },
              { ifMatch },
            ),
          );
        case "block.move":
          return asPage(
            await api.pageBlocks.move(
              edit.pageId,
              edit.blockId,
              {
                parentId: edit.parentId,
                ...(edit.position === undefined ? {} : { position: edit.position }),
              },
              { ifMatch },
            ),
          );
        case "block.remove":
          return asPage(await api.pageBlocks.delete(edit.pageId, edit.blockId, { ifMatch }));
        case "page.update":
          return asPage(await api.pages.update(edit.pageId, edit.patch as never, { ifMatch }));
        case "site.update":
          return (await api.site.update(edit.patch as never, {
            event: eventId,
            ifMatch,
          })) as unknown as SiteDoc;
      }
    },
  };
}
