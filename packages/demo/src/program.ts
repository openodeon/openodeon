/**
 * A data set's activities, collected as its sessions name them. The same activity written again
 * (the same title, type and participants: a play on three evenings, a club night that comes back)
 * is one activity with several sessions; a later writing adds what the first left out (its
 * description, its picture). One that differs gets a ref of its own.
 */
import type { DActivity, T } from "./types.ts";

/** `the-paper-lanterns` from "The Paper Lanterns". */
export const slugify = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const firstText = (t: T) => (typeof t === "string" ? t : (t.en ?? Object.values(t)[0] ?? ""));

export interface Program {
  readonly activities: DActivity[];
  /** Adds the activity, or finds the same one, and returns its ref for a session's `activities`. */
  activity(a: Omit<DActivity, "ref"> & { ref?: string }): string;
}

export function program(): Program {
  const activities: DActivity[] = [];
  const same = (a: Omit<DActivity, "ref">) =>
    JSON.stringify([a.type ?? null, a.title, a.participants ?? []]);
  return {
    activities,
    activity(a) {
      const found = activities.find((x) => same(x) === same(a));
      if (found) {
        for (const [k, v] of Object.entries(a)) {
          if (k !== "ref" && (found as unknown as Record<string, unknown>)[k] === undefined) {
            (found as unknown as Record<string, unknown>)[k] = v;
          }
        }
        return found.ref;
      }
      const base = a.ref ?? slugify(firstText(a.title));
      let ref = base;
      for (let n = 2; activities.some((x) => x.ref === ref); n++) ref = `${base}-${n}`;
      activities.push({ ...a, ref });
      return ref;
    },
  };
}
