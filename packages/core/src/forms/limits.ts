/**
 * What bounds a flood of form posts besides the proof of work: the visitor's address cut
 * to a prefix, and two rate limits kept in process memory. With
 * several server processes each keeps its own count, so the limits multiply by the number of
 * processes. The single-use challenge is the strict control; these only bound a flood.
 */
import { createWindowLimiter } from "../rate.ts";

/**
 * An address cut to /24 (IPv4) or /48 (IPv6), or null for anything that is not an address. What is
 * stored with a submission and what the rate limit counts by: never the address itself.
 */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0`;
  if (!ip.includes(":") || !/^[0-9a-f:.]+$/i.test(ip)) return null;
  // Hextets before "::" are explicit; "::" stands for as many zero groups as it takes.
  const [head = ""] = ip.split("::");
  const groups = head === "" ? [] : head.split(":");
  if (groups.some((g) => g === "" || g.length > 4 || g.includes("."))) return null;
  while (groups.length < 3) groups.push("0");
  return `${groups.slice(0, 3).join(":").toLowerCase()}::`;
}

/**
 * Submissions per form and sender in `FORM_SENDER_WINDOW_MS`. The sender is the address prefix.
 * Behind a proxy that `ODEON_TRUSTED_PROXIES` does not list, the server takes the proxy's address
 * for the visitor's: all its visitors share one prefix, and this limit refuses real ones after 5
 * posts together. A crowd on one venue network shares a prefix the same way, in a browser or in
 * an app's web view.
 */
export const FORM_SENDER_LIMIT = 5;
export const FORM_SENDER_WINDOW_MS = 10 * 60_000;
/** Submissions per form in `FORM_FLOOD_WINDOW_MS`, whoever sends them. */
export const FORM_FLOOD_LIMIT = 1000;
export const FORM_FLOOD_WINDOW_MS = 60 * 60_000;

export type RateDecision =
  | { ok: true }
  | {
      ok: false;
      /** Seconds until the window that refused ends. */
      retryAfter: number;
      /** The per-form ceiling tripped just now: its first refusal of the window. */
      flood: boolean;
    };

export interface FormRateLimiter {
  /** Counts one post to `formId` from the address `prefix` (null: an unknown address). */
  hit(formId: string, prefix: string | null): RateDecision;
}

/** Fixed windows per form and sender, then per form (`createWindowLimiter`). */
export function createFormRateLimiter(now: () => number = Date.now): FormRateLimiter {
  const windows = createWindowLimiter(now);
  return {
    hit(formId, prefix) {
      const sender = windows.hit(
        `s ${formId} ${prefix ?? ""}`,
        FORM_SENDER_LIMIT,
        FORM_SENDER_WINDOW_MS,
      );
      if (!sender.ok) return { ok: false, retryAfter: sender.retryAfter, flood: false };
      const form = windows.hit(`f ${formId}`, FORM_FLOOD_LIMIT, FORM_FLOOD_WINDOW_MS);
      if (!form.ok) return { ok: false, retryAfter: form.retryAfter, flood: form.first };
      return { ok: true };
    },
  };
}
