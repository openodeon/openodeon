/** The reads of media items by id: how they are gathered, and what each id is answered. */
import { describe, expect, it } from "vitest";
import { IDS_MAX, rowReader } from "../src/media/batch.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A list endpoint that holds `held` and records the ids of each request. */
function library(held: (id: string) => boolean = () => true) {
  const asked: string[][] = [];
  const read = rowReader(async (ids) => {
    asked.push(ids);
    return ids.filter(held).map((id) => ({ id }));
  });
  return { asked, read };
}

describe("reading media by id", () => {
  it("asks for the ids of one render in one request, each once", async () => {
    const { asked, read } = library();
    const rows = await Promise.all([read(uuid(1)), read(uuid(2)), read(uuid(1))]);
    expect(rows.map((r) => r?.id)).toEqual([uuid(1), uuid(2), uuid(1)]);
    expect(asked).toEqual([[uuid(1), uuid(2)]]);
    await read(uuid(3));
    expect(asked).toHaveLength(2);
  });

  it("splits what one request cannot name", async () => {
    const { asked, read } = library();
    await Promise.all(Array.from({ length: IDS_MAX * 2 + 1 }, (_, i) => read(uuid(i))));
    expect(asked.map((ids) => ids.length)).toEqual([IDS_MAX, IDS_MAX, 1]);
  });

  it("answers null for an item the server left out, and for what is no id without asking", async () => {
    const { asked, read } = library((id) => id !== uuid(2));
    expect(await Promise.all([read(uuid(1)), read(uuid(2)), read("nope")])).toEqual([
      { id: uuid(1) },
      null,
      null,
    ]);
    expect(asked).toEqual([[uuid(1), uuid(2)]]);
  });

  it("fails when its request fails, which is not a missing item, and asks again after", async () => {
    let down = true;
    const read = rowReader(async (ids) => {
      if (down) throw new Error("down");
      return ids.map((id) => ({ id }));
    });
    await expect(read(uuid(1))).rejects.toThrow("down");
    down = false;
    expect(await read(uuid(1))).toEqual({ id: uuid(1) });
  });
});
