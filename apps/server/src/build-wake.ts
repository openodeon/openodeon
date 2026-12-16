/**
 * Starting a build machine. The build agent runs on a machine started for one build (a CI
 * runner): the install names an address here, and the server posts to it once for each build
 * that needs a machine. What answers starts the agent, which claims a build as any agent does:
 * the call carries no build and no secret of one.
 *
 *   ODEON_BUILD_HOOK_URL    where to POST. Unset: nothing is called, and builds wait for an
 *                           agent started by hand.
 *   ODEON_BUILD_HOOK_TOKEN  sent as `Authorization: Bearer`.
 *   ODEON_BUILD_HOOK_BODY   the JSON body, `{platform}` replaced by `ios` or `android`;
 *                           `{"platform":"{platform}"}` when unset.
 *
 * The body is the install's to shape, so the address can be what starts a CI workflow, for
 * example GitHub's `POST /repos/{owner}/{repo}/actions/workflows/{file}/dispatches` with
 * `{"ref":"main","inputs":{"platform":"{platform}"}}` and a token that may only start workflows.
 *
 * Called when a person starts a build, when a build is queued again after its machine failed,
 * and by the job `builds.wake` for a build no machine came for. A machine started for a build
 * another one took finds nothing to build and stops.
 */
import type { BuildPlatform } from "@openodeon/schema";
import type { Logger } from "./log.ts";

export interface BuildHookConfig {
  url: string;
  token: string | null;
  /** The body's template; null for the default. */
  body: string | null;
}

/** Starts a machine for one build of a platform. Never throws: a failure is logged and the sweep calls again. */
export type BuildWake = (platform: BuildPlatform) => Promise<boolean>;

export const BUILD_HOOK_DEFAULT_BODY = '{"platform":"{platform}"}';
const TIMEOUT_MS = 10_000;

/** The body sent for a platform. */
export function buildHookBody(template: string | null, platform: BuildPlatform): string {
  return (template ?? BUILD_HOOK_DEFAULT_BODY).replaceAll("{platform}", platform);
}

export function createBuildWake(
  hook: BuildHookConfig,
  log: Logger,
  fetchFn: (url: string, init: RequestInit) => Promise<Response> = fetch,
): BuildWake {
  return async (platform) => {
    try {
      const res = await fetchFn(hook.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "user-agent": "openodeon",
          ...(hook.token ? { authorization: `Bearer ${hook.token}` } : {}),
        },
        body: buildHookBody(hook.body, platform),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        log.error("builds.wake_failed", { platform, status: res.status });
        return false;
      }
      log.info("builds.wake", { platform });
      return true;
    } catch (err) {
      log.error("builds.wake_failed", {
        platform,
        error: err instanceof Error ? err.name : "error",
      });
      return false;
    }
  };
}
