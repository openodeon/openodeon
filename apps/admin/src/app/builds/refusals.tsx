/**
 * A build the server did not start, said to the organizer with what to fix: the store that does
 * not take the event's credential or lacks the app (`store_refused`), and the event's domain that
 * does not answer the app's requests (`api_domain_unreachable`). Anything else is the error's own
 * message. What a build still lacks (`build_incomplete`) is the step's to show.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Alert, Button } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { OdeonApiError } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { sitePaths } from "../../site/publish/paths.ts";
import type { Platform } from "./model.ts";
import type { StepId } from "./steps.ts";

export const BR = {
  storeTitle: {
    apple: msg("admin.app.builds.store_refused.apple", "Apple is not ready for this build"),
    play: msg("admin.app.builds.store_refused.play", "Google Play is not ready for this build"),
  },
  store: {
    apple: {
      key: msg(
        "admin.app.builds.store_refused.apple.key",
        "Apple does not accept your App Store Connect API key. It may have been revoked, or its issuer id or key id may not be the key's. Create a new key and store it here.",
      ),
      access: msg(
        "admin.app.builds.store_refused.apple.access",
        "Apple accepts your App Store Connect API key, but the key may not do this. Create a team key with the App Manager role and store it here.",
      ),
      bundle_id: msg(
        "admin.app.builds.store_refused.apple.bundle_id",
        "Apple has no identifier for the bundle id {appId}. Register it with Apple first.",
      ),
      app: msg(
        "admin.app.builds.store_refused.apple.app",
        "App Store Connect has no app with the bundle id {appId}. Create it there yourself: New App. Apple lets nobody else do this.",
      ),
    },
    play: {
      key: msg(
        "admin.app.builds.store_refused.play.key",
        "Google does not accept the key of your service account. The key or the account may have been deleted. Create a new JSON key and store it here.",
      ),
      access: msg(
        "admin.app.builds.store_refused.play.access",
        "Google Play does not let your service account release this app. In the Play Console, under Users and permissions, invite its address with the right to release to testing tracks, and check that the Google Play Android Developer API is enabled in Google Cloud.",
      ),
      app: msg(
        "admin.app.builds.store_refused.play.app",
        "Google Play has no app with the application id {appId}, or has not received its first file yet. Create the app in the Play Console and make its first upload by hand.",
      ),
    },
  } satisfies Record<string, Record<string, MessageDescriptor>>,
  storeOpen: msg("admin.app.builds.store_refused.open", "Fix it in {step}"),
  apiRefusedTitle: msg(
    "admin.app.builds.api_refused.title",
    "Your domain does not answer the app's requests",
  ),
  apiRefused: {
    unreachable: msg(
      "admin.app.builds.api_refused.unreachable",
      "The app would call {url}, which could not be reached ({detail}).",
    ),
    status: msg(
      "admin.app.builds.api_refused.status",
      "The app would call {url}, which answered {status} instead of the event.",
    ),
    not_this_event: msg(
      "admin.app.builds.api_refused.not_this_event",
      "The app would call {url}, which answers, but not with this event from this install.",
    ),
  },
  apiRefusedFix: msg(
    "admin.app.builds.api_refused.fix",
    "If a proxy or CDN of yours serves the domain, check that it passes /_/api on to this install; if none does, tell the operator. Or remove the domain: the app then calls this install directly. The build starts once the domain answers.",
  ),
  apiDomains: msg("admin.app.builds.api_domains", "Open the domains"),
};

/** The step of a platform where what a store refused is set right. */
function storeRefusalStep(platform: Platform, reason: string): StepId {
  // On Android the app reaches Play by its first upload, a step of its own.
  return platform === "android" && reason === "app" ? "first" : "connect";
}

function StoreRefusal({
  details,
  platform,
  appId,
  stepName,
  onOpen,
}: {
  details: Record<string, unknown>;
  platform: Platform;
  appId: string;
  stepName: (id: StepId) => string;
  onOpen: (id: StepId) => void;
}) {
  const t = useT();
  const store = details.store === "play" ? "play" : "apple";
  const reasons: Record<string, MessageDescriptor> = BR.store[store];
  const reason = String(details.reason ?? "");
  const text = reasons[reason] ?? reasons.key!;
  const step = storeRefusalStep(platform, reason);
  return (
    <Alert
      tone="warning"
      title={t(BR.storeTitle[store])}
      action={
        <Button size="sm" variant="outline" onClick={() => onOpen(step)}>
          {t(BR.storeOpen, { step: stepName(step) })}
          <ArrowRight aria-hidden="true" className="rtl:rotate-180" />
        </Button>
      }
    >
      <p data-testid="build-store-refused" data-reason={reason}>
        {t(text, { appId })}
      </p>
    </Alert>
  );
}

/**
 * A build that did not start because the event's domain did not answer the event's pointer
 * (`api_domain_unreachable`): what failed, and the fix.
 */
function ApiDomainRefusal({ details }: { details: Record<string, unknown> }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const reason =
    details.reason === "status" || details.reason === "not_this_event"
      ? details.reason
      : "unreachable";
  return (
    <Alert
      tone="danger"
      title={t(BR.apiRefusedTitle)}
      action={
        can("settings:manage") ? (
          <Button asChild size="sm" variant="outline">
            <Link to={sitePaths(org.slug, ctx.event.slug, ctx.edition?.id ?? "").domains}>
              {t(BR.apiDomains)}
            </Link>
          </Button>
        ) : undefined
      }
    >
      <p data-testid="build-api-refused">
        {t(BR.apiRefused[reason], {
          url: String(details.url ?? ""),
          detail: String(details.detail ?? ""),
          status: String(details.status ?? ""),
        })}
      </p>
      <p>{t(BR.apiRefusedFix)}</p>
    </Alert>
  );
}

/** Why the server did not start a build, with the way to set it right. */
export function StartRefusal({
  error,
  platform,
  appId,
  stepName,
  onOpen,
}: {
  error: unknown;
  platform: Platform;
  appId: string;
  stepName: (id: StepId) => string;
  onOpen: (id: StepId) => void;
}) {
  const t = useT();
  if (error instanceof OdeonApiError && error.code === "store_refused") {
    return (
      <StoreRefusal
        details={error.details}
        platform={platform}
        appId={appId}
        stepName={stepName}
        onOpen={onOpen}
      />
    );
  }
  if (error instanceof OdeonApiError && error.code === "api_domain_unreachable") {
    return <ApiDomainRefusal details={error.details} />;
  }
  return <Alert tone="danger">{errorMessage(t, error)}</Alert>;
}
