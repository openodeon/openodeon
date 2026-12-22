import type { CheckInCounts } from "@openodeon/schema";
import { expect, it } from "vitest";
import { sharedCounts, type ListRow } from "../src/tickets/checkin/lists.ts";

const list = (id: string) => ({ id }) as ListRow;
const turn = () => new Promise((r) => setTimeout(r, 0));

/** Counts that end when told to: each gives how many had started when it did. */
function slowReads() {
  const running: { id: string; end: (fail?: boolean) => void }[] = [];
  let started = 0;
  const read = sharedCounts((_org, l) => {
    const n = ++started;
    return new Promise((resolve, reject) => {
      running.push({
        id: l.id,
        end: (fail) =>
          fail
            ? reject(new Error("down"))
            : resolve({ listId: l.id, admitted: n } as CheckInCounts),
      });
    });
  });
  return { read, running };
}

it("shares the next count of a list, never the one that runs", async () => {
  const { read, running } = slowReads();
  const first = read("o", list("a"));
  const later = [read("o", list("a")), read("o", list("a")), read("o", list("a"))];
  await turn();
  expect(running).toHaveLength(1);
  running[0]!.end();
  expect((await first).admitted).toBe(1);
  await turn();
  expect(running).toHaveLength(2);
  const last = read("o", list("a"));
  running[1]!.end();
  expect((await Promise.all(later)).map((c) => c.admitted)).toEqual([2, 2, 2]);
  await turn();
  running[2]!.end();
  expect((await last).admitted).toBe(3);
});

it("counts other lists beside it, and goes on after a failure", async () => {
  const { read, running } = slowReads();
  const failing = read("o", list("a"));
  const other = read("o", list("b"));
  const next = read("o", list("a"));
  expect(running.map((r) => r.id)).toEqual(["a", "b"]);
  running[1]!.end();
  expect((await other).listId).toBe("b");
  running[0]!.end(true);
  await expect(failing).rejects.toThrow("down");
  await turn();
  running[2]!.end();
  expect((await next).admitted).toBe(3);
});
