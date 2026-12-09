/**
 * Before a build freezes an event's domain address, the server asks that address for
 * the event's app pointer, as an app would: `GET {url}/v1/snapshots/current?event=&surface=app`.
 * Only this install's answer names the same address (`apiUrl`), so a proxy that sends `/_/api`
 * nowhere, or somewhere else, is caught before an app ships with it.
 */
import { EVENT_HEADER } from "@openodeon/schema";
import { ServiceError } from "../errors.ts";

/** How long the probe waits for the domain's answer. */
export const API_PROBE_TIMEOUT_MS = 10_000;

export type ApiProbeFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Throws `409 api_domain_unreachable` with `url` and `reason`: `unreachable` (no answer: DNS,
 * TLS, connection, timeout; `detail` says which), `status` (an answer other than 200, with
 * `status`), or `not_this_event` (a 200 that is not this install's pointer of the event).
 */
export async function probeApiAddress(
  url: string,
  eventId: string,
  fetchFn: ApiProbeFetch = fetch,
): Promise<void> {
  const fail = (reason: string, more: Record<string, unknown> = {}) =>
    new ServiceError("api_domain_unreachable", 409, { url, reason, ...more });
  let res: Response;
  try {
    res = await fetchFn(
      `${url}/v1/snapshots/current?event=${encodeURIComponent(eventId)}&surface=app`,
      {
        headers: { accept: "application/json", [EVENT_HEADER]: eventId },
        redirect: "manual",
        signal: AbortSignal.timeout(API_PROBE_TIMEOUT_MS),
      },
    );
  } catch (err) {
    const cause = (err as { cause?: { code?: unknown } }).cause?.code;
    const name = (err as { name?: unknown }).name;
    throw fail("unreachable", {
      detail: typeof cause === "string" ? cause : name === "TimeoutError" ? "timeout" : String(err),
    });
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => {});
    throw fail("status", { status: res.status });
  }
  const body = (await res.json().catch(() => null)) as { name?: unknown; apiUrl?: unknown } | null;
  if (typeof body?.name !== "string" || body.apiUrl !== url) throw fail("not_this_event");
}
