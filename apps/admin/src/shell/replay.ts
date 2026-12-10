/**
 * Session replay, on an install whose operator turned it on (`ODEON_REPLAY_POSTHOG_KEY`):
 * `GET /v1/me` then names a PostHog project in `instance.replay`, and the admin records the
 * session and sends it there, so the operator sees where organizers struggle. Without it this
 * module loads nothing: the recorder is a chunk of its own, fetched only here.
 *
 * What a recording holds:
 * - The page as the member sees it, text and images included, so also the names of attendees and
 *   buyers on the screens that list them. Not what is typed into a field: some fields take
 *   secrets (a payment account's key, push credentials). Nothing of the preview frames either
 *   (another origin, which the recorder cannot read).
 * - Who it is: the user's id and name, their role, and the organization's id, name and slug.
 *
 * Nothing else is sent: no clicks as events, no page views, no network requests or console
 * output. Nothing is kept in the browser (no cookie, no storage), so a reload starts a new
 * recording. Instance admins and support access (the operator's own staff) are not recorded.
 */
import type { Me } from "@openodeon/sdk";

/** Whether this caller's sessions are recorded. */
export function recorded(me: Me): boolean {
  return (
    me.instance.replay !== null &&
    me.scopes === null &&
    !me.instanceAdmin &&
    !me.role.split(",").includes("support")
  );
}

type PostHog = typeof import("posthog-js/dist/module.no-external").posthog;

let started: Promise<PostHog> | null = null;

/** Starts recording, or names the caller on a recording that runs. Does nothing where none is set. */
export function record(me: Me): void {
  const { replay } = me.instance;
  if (!replay || !recorded(me)) {
    // The same person may be recorded in one organization and support staff in the next.
    void started?.then((posthog) => posthog.stopSessionRecording());
    return;
  }
  started ??= Promise.all([
    import("posthog-js/dist/module.no-external"),
    // The recorder itself, which the library would otherwise fetch from PostHog as a script.
    import("posthog-js/dist/posthog-recorder"),
  ]).then(([{ posthog }]) => {
    posthog.init(replay.key, {
      api_host: replay.host,
      defaults: "2026-08-30",
      disable_external_dependency_loading: true,
      persistence: "memory",
      // With nothing kept in the browser, the person is named from the start: every load would
      // otherwise begin as someone new, merged into this one afterwards.
      bootstrap: { distinctID: me.user.id, isIdentifiedID: true },
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_heatmaps: false,
      capture_dead_clicks: false,
      capture_exceptions: false,
      capture_performance: false,
      rageclick: false,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      advanced_disable_feature_flags: true,
      enable_recording_console_log: false,
      session_recording: { maskAllInputs: true, recordHeaders: false, recordBody: false },
    });
    return posthog;
  });
  void started.then((posthog) => {
    posthog.identify(me.user.id, { name: me.user.name, role: me.role });
    posthog.group("organization", me.organization.id, {
      name: me.organization.name,
      slug: me.organization.slug,
    });
    posthog.startSessionRecording();
  });
}
