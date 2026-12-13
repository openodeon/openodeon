/**
 * `media.thumbhashes`: gives every image file that has no ThumbHash its own, and the media items
 * made from it with it, which sends them to the apps again. A file gets its ThumbHash when it is
 * stored; this is for the files stored before that. The server enqueues it when it starts
 * (main.ts), one job however many servers start, and a run that finds nothing reads one row per
 * organization.
 *
 * It works on every organization, each batch in its own transaction through withOrg. An image
 * that cannot be read is logged and left without one.
 */
import { IMAGE_TYPES } from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { thumbhashOf } from "../../media/thumbhash.ts";
import { defineTask } from "../task.ts";

const BATCH = 20;

export const mediaThumbhashesTask = defineTask({
  name: "media.thumbhashes",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  // Tried again when it fails as a whole: a server may start before the migrate step is done.
  maxAttempts: 5,
  async run(_payload, ctx) {
    const orgs = await ctx.db.select({ id: schema.organizations.id }).from(schema.organizations);
    let made = 0;
    for (const { id: orgId } of orgs) {
      let after = "00000000-0000-0000-0000-000000000000";
      for (;;) {
        if (ctx.signal.aborted) throw new Error("aborted");
        const files = (
          await withOrg(ctx.db, orgId, (tx) =>
            tx.execute(sql`
              SELECT id::text AS id, key FROM files
              WHERE thumbhash IS NULL AND id > ${after}::uuid
                AND content_type = ANY(${`{${IMAGE_TYPES.join(",")}}`}::text[])
              ORDER BY id LIMIT ${BATCH}`),
          )
        ).rows as { id: string; key: string }[];
        if (!files.length) break;
        after = files.at(-1)!.id;
        const hashes: { id: string; thumbhash: string }[] = [];
        for (const f of files) {
          try {
            const obj = await ctx.deps.storage.get(f.key);
            if (!obj) throw new Error("file missing from storage");
            const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
            hashes.push({ id: f.id, thumbhash: await thumbhashOf(bytes) });
          } catch (err) {
            ctx.log.error("media.thumbhash_failed", { orgId, file: f.id, error: String(err) });
          }
        }
        if (!hashes.length) continue;
        await withOrg(ctx.db, orgId, async (tx) => {
          for (const h of hashes) {
            await tx.execute(
              sql`UPDATE files SET thumbhash = ${h.thumbhash} WHERE id = ${h.id}::uuid`,
            );
            // The write moves each item forward in the media feed (its `media_touch` trigger).
            await tx.execute(sql`UPDATE media SET thumbhash = ${h.thumbhash}
              WHERE file_id = ${h.id}::uuid AND thumbhash IS DISTINCT FROM ${h.thumbhash}`);
          }
        });
        made += hashes.length;
      }
    }
    if (made) ctx.log.info("media.thumbhashes_made", { files: made });
  },
});
