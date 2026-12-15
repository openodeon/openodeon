import { describe, expect, it, vi } from "vitest";
import { turns, TurnsFull } from "../../src/v1/turns.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("turns", () => {
  it("runs `max` tasks at a time and serves the waiting callers in rotation", async () => {
    const { run } = turns({ max: 1, waitMs: 60_000, perCaller: 10, waiting: 100 });
    let release!: () => void;
    const first = run("a", () => new Promise<void>((r) => (release = r)));
    const order: string[] = [];
    const task = (name: string) => async () => {
      order.push(name);
    };
    const all = [
      run("a", task("a1")),
      run("a", task("a2")),
      run("a", task("a3")),
      run("b", task("b1")),
      run("c", task("c1")),
      run("b", task("b2")),
    ];
    await tick();
    expect(order).toEqual([]);
    release();
    await Promise.all([first, ...all]);
    expect(order).toEqual(["a1", "b1", "c1", "a2", "b2", "a3"]);
  });

  it("refuses a caller past its own queue, and anyone past the whole queue, then takes tasks again", async () => {
    const { run } = turns({ max: 1, waitMs: 60_000, perCaller: 2, waiting: 3 });
    let release!: () => void;
    const first = run("a", () => new Promise<void>((r) => (release = r)));
    const held = [run("a", async () => 1), run("a", async () => 2)];
    await expect(run("a", async () => 3)).rejects.toBeInstanceOf(TurnsFull);
    held.push(run("b", async () => 4));
    await expect(run("c", async () => 5)).rejects.toBeInstanceOf(TurnsFull);
    release();
    await first;
    expect(await Promise.all(held)).toEqual([1, 2, 4]);
    // A failing task frees its slot.
    await expect(run("a", () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await run("a", async () => 6)).toBe(6);
  });

  it("refuses a task that has waited `waitMs`, and serves the ones behind it", async () => {
    vi.useFakeTimers();
    try {
      const { run } = turns({ max: 1, waitMs: 1000, perCaller: 10, waiting: 100 });
      let release!: () => void;
      const first = run("a", () => new Promise<void>((r) => (release = r)));
      const late = run("a", async () => "late");
      const lateRefused = expect(late).rejects.toBeInstanceOf(TurnsFull);
      await vi.advanceTimersByTimeAsync(600);
      const behind = run("a", async () => "behind");
      const other = run("b", async () => "other");
      await vi.advanceTimersByTimeAsync(600);
      await lateRefused;
      release();
      await first;
      expect(await Promise.all([behind, other])).toEqual(["behind", "other"]);
      // Nothing is left waiting: the slot is free.
      expect(await run("c", async () => "free")).toBe("free");
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs a task at the first turn of the callers that wait for it", async () => {
    const { run, join } = turns({ max: 1, waitMs: 60_000, perCaller: 10, waiting: 100 });
    let release!: () => void;
    const first = run("a", () => new Promise<void>((r) => (release = r)));
    const order: string[] = [];
    const task = (name: string) => async () => {
      order.push(name);
    };
    const all = [
      run("a", task("a1")),
      run("a", task("a2")),
      run("a", task("shared"), "k"),
      run("a", task("a3")),
      run("b", task("b1")),
    ];
    // b and c wait for the task a asked for third; a task that is not waiting takes no one.
    join("k", "b");
    join("k", "c");
    join("k", "c");
    join("gone", "c");
    release();
    await Promise.all([first, ...all]);
    expect(order).toEqual(["a1", "b1", "shared", "a2", "a3"]);
    // Nothing is left in a queue: three tasks of a new caller run in order.
    const after = ["x", "y", "z"].map((n) => run("c", task(n)));
    await Promise.all(after);
    expect(order.slice(5)).toEqual(["x", "y", "z"]);
  });
});
