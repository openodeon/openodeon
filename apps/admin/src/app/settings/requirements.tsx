/**
 * What a real build of each platform needs, as the
 * server names it in `missing` and `build_incomplete`: a checklist with where each thing is set.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { PLATFORM_CREDENTIALS, type BuildPlatform } from "@openodeon/schema";
import { cn } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, CircleDashed } from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";
import { useAppPaths, type AppPaths } from "../shell/paths.ts";

export const RQ = {
  iosBundleId: msg("admin.app.requirement.ios_bundle_id", "Bundle id"),
  androidApplicationId: msg("admin.app.requirement.android_application_id", "Application id"),
  displayName: msg(
    "admin.app.requirement.display_name",
    "Name under the icon, in the default language",
  ),
  icon: msg("admin.app.requirement.icon", "App icon"),
  appleTeamId: msg("admin.app.requirement.apple_team_id", "Apple team"),
  "credentials.asc_api_key": msg("admin.app.requirement.asc_api_key", "App Store Connect API key"),
  "credentials.android_upload_key": msg(
    "admin.app.requirement.android_upload_key",
    "Upload keystore",
  ),
  "credentials.play_service_account": msg(
    "admin.app.requirement.play_service_account",
    "Play service account",
  ),
  done: msg("admin.app.requirement.done", "Done"),
  todo: msg("admin.app.requirement.todo", "Still needed"),
  setIn: msg("admin.app.requirement.set_in", "Set it in {place}"),
  design: msg("admin.app.requirement.place.design", "Design"),
  steps: msg("admin.app.requirement.place.steps", "the steps to the store"),
  store: msg("admin.app.requirement.place.store", "Store accounts"),
  open: msg("admin.app.requirement.open", "Set it now"),
} satisfies Record<string, MessageDescriptor>;

/** The requirements of a real build of each platform, in the order a person sets them. */
export const REQUIREMENTS: Record<BuildPlatform, string[]> = {
  ios: [
    "iosBundleId",
    "displayName",
    "icon",
    "appleTeamId",
    ...PLATFORM_CREDENTIALS.ios.map((k) => `credentials.${k}`),
  ],
  android: [
    "androidApplicationId",
    "displayName",
    "icon",
    ...PLATFORM_CREDENTIALS.android.map((k) => `credentials.${k}`),
  ],
};

/** A requirement's label, or its code when the server names one this admin does not know. */
export function requirementLabel(t: (m: MessageDescriptor) => string, code: string): string {
  const m = (RQ as Record<string, MessageDescriptor>)[code];
  return m ? t(m) : code;
}

/** Where a requirement is set. */
export function requirementPlace(
  paths: AppPaths,
  platform: BuildPlatform,
  code: string,
): { to: string; label: MessageDescriptor } | null {
  if (code === "icon") return { to: paths.theme, label: RQ.design };
  if (code.startsWith("credentials.")) return { to: paths.settings, label: RQ.store };
  return { to: paths.lane(platform), label: RQ.steps };
}

/**
 * A platform's checklist: each requirement done or still needed, with a link to where it is set
 * (none for the screen it is on). Requirements the server adds beyond the known ones are listed too.
 */
export function RequirementList({
  platform,
  missing,
  here,
  only,
  onOpen,
}: {
  platform: BuildPlatform;
  missing: readonly string[];
  /** The path of the current screen: no link to it. */
  here?: string;
  /** List what is missing alone, without what is done. */
  only?: boolean;
  /** Opens where a requirement is set on this screen, in place of the link to its settings. */
  onOpen?: (code: string) => void;
}) {
  const t = useT();
  const paths = useAppPaths();
  const codes = only
    ? [...missing]
    : [...REQUIREMENTS[platform], ...missing.filter((m) => !REQUIREMENTS[platform].includes(m))];
  return (
    <ul className="flex flex-col gap-1.5 text-sm" data-testid={`requirements-${platform}`}>
      {codes.map((code) => {
        const ok = !missing.includes(code);
        const place = requirementPlace(paths, platform, code);
        return (
          <li key={code} className="flex items-start gap-2" data-missing={!ok || undefined}>
            {ok ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            ) : (
              <CircleDashed className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">
              <span className="sr-only">{t(ok ? RQ.done : RQ.todo)}: </span>
              <span className={cn(!ok && "font-medium")}>{requirementLabel(t, code)}</span>
              {!ok && onOpen ? (
                <>
                  {" · "}
                  <button type="button" className="ui-link" onClick={() => onOpen(code)}>
                    {t(RQ.open)}
                  </button>
                </>
              ) : !ok && place && place.to !== here ? (
                <>
                  {" · "}
                  <Link to={place.to} className="ui-link">
                    {t(RQ.setIn, { place: t(place.label) })}
                  </Link>
                </>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
