/**
 * Turns at work that takes the process's one thread, shared fairly between callers.
 *
 * At most `max` tasks run at a time. The others wait in a queue per caller (`key`), and a free
 * slot goes to the callers in rotation, one task each: a caller that asks for a thousand tasks
 * delays another caller's task by one of its own, not by a thousand.
 *
 * A task several callers wait for is named (`id`): each caller that comes to wait for it puts it
 * in its own queue too (`join`), so it runs at the first of their turns and not behind everything
 * its first caller asked for.
 *
 * A task that has waited `waitMs` is refused (`TurnsFull`): whoever asked has stopped waiting by
 * then, and a caller that asks for more than the slots can do gets the excess back as refusals.
 * The counts bound memory only: a caller with `perCaller` tasks waiting is refused the next one,
 * and so is anyone while `waiting` tasks wait in all.
 */
export class TurnsFull extends Error {}

export interface TurnsOptions {
  max: number;
  waitMs: number;
  perCaller: number;
  waiting: number;
}

interface Waiter {
  id: string | undefined;
  /** The callers whose queues hold it. */
  keys: Set<string>;
  resume: () => void;
  timer: NodeJS.Timeout;
}

export interface Turns {
  /** Runs `task` at `key`'s turn. */
  run<T>(key: string, task: () => Promise<T>, id?: string): Promise<T>;
  /** `key` waits for the task `id` too: while it waits for a turn, it also waits at `key`'s. */
  join(id: string, key: string): void;
}

export function turns(o: TurnsOptions): Turns {
  let running = 0;
  let waiting = 0;
  /** Insertion order is the rotation: the first caller is served next and moves to the end. */
  const queues = new Map<string, Waiter[]>();
  const named = new Map<string, Waiter>();

  const enter = (waiter: Waiter, key: string) => {
    const queue = queues.get(key);
    if (queue) queue.push(waiter);
    else queues.set(key, [waiter]);
    waiter.keys.add(key);
  };
  /** Out of every queue it is in. */
  const leave = (waiter: Waiter) => {
    for (const key of waiter.keys) {
      const queue = queues.get(key)!;
      queue.splice(queue.indexOf(waiter), 1);
      if (!queue.length) queues.delete(key);
    }
    waiting--;
    clearTimeout(waiter.timer);
    if (waiter.id !== undefined && named.get(waiter.id) === waiter) named.delete(waiter.id);
  };
  const next = (): boolean => {
    for (const [key, queue] of queues) {
      const waiter = queue[0]!;
      leave(waiter);
      // The caller served goes to the end of the rotation with what it still waits for.
      const rest = queues.get(key);
      if (rest) {
        queues.delete(key);
        queues.set(key, rest);
      }
      waiter.resume();
      return true;
    }
    return false;
  };
  const wait = (key: string, id: string | undefined) =>
    new Promise<void>((resume, refuse) => {
      const waiter: Waiter = {
        id,
        keys: new Set(),
        resume,
        timer: setTimeout(() => {
          leave(waiter);
          refuse(new TurnsFull());
        }, o.waitMs),
      };
      enter(waiter, key);
      waiting++;
      if (id !== undefined && !named.has(id)) named.set(id, waiter);
    });

  return {
    async run(key, task, id) {
      if (running < o.max) running++;
      else {
        if ((queues.get(key)?.length ?? 0) >= o.perCaller || waiting >= o.waiting) {
          throw new TurnsFull();
        }
        await wait(key, id);
      }
      try {
        return await task();
      } finally {
        // The slot passes to the task resumed; without one it is free.
        if (!next()) running--;
      }
    },
    join(id, key) {
      const waiter = named.get(id);
      if (waiter && !waiter.keys.has(key)) enter(waiter, key);
    },
  };
}
