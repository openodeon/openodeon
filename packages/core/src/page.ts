/**
 * The envelope every list answers with: `{ items, nextCursor }`. `nextCursor` is null on the last
 * page, and on every answer of a list that returns everything at once, so a list that starts
 * paging later does not cut short a client that ignores the cursor.
 */
import { z } from "zod";

export const nextCursorSchema = z
  .string()
  .nullable()
  .describe("Pass as `cursor` for the next page; null on the last page.");

/** `{ items: item[], nextCursor }`, registered in the OpenAPI document as `id` when given. */
export function listSchema<T extends z.ZodType>(item: T, id?: string) {
  const s = z.object({ items: z.array(item), nextCursor: nextCursorSchema });
  return id ? s.meta({ id }) : s;
}
