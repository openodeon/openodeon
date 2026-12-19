/** What the build screens share: state and review badges, targets, and failure codes in words. */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Badge } from "@openodeon/ui";
import { Loader2 } from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";
import type { BuildState } from "./model.ts";

export const BS = {
  title: msg("admin.nav.app_builds", "Builds"),
  state: {
    draft: msg("admin.app.builds.state.draft", "Draft"),
    requested: msg("admin.app.builds.state.requested", "Waiting for a build machine"),
    claimed: msg("admin.app.builds.state.claimed", "A build machine took it"),
    building: msg("admin.app.builds.state.building", "Building"),
    built: msg("admin.app.builds.state.built", "Built"),
    uploaded: msg("admin.app.builds.state.uploaded", "Uploaded"),
    failed: msg("admin.app.builds.state.failed", "Failed"),
    cancelled: msg("admin.app.builds.state.cancelled", "Cancelled"),
  } satisfies Record<BuildState, MessageDescriptor>,
  target: {
    internal: msg("admin.app.builds.target.internal", "Testers"),
    store: msg("admin.app.builds.target.store", "Store review"),
    file: msg("admin.app.builds.target.file", "A file to download"),
  },
  targetLong: {
    ios: {
      internal: msg("admin.app.builds.target.ios.internal", "TestFlight, internal testing"),
      store: msg("admin.app.builds.target.ios.store", "App Store review"),
      file: msg("admin.app.builds.target.ios.file", "a signed file to download, uploaded nowhere"),
    },
    android: {
      internal: msg("admin.app.builds.target.android.internal", "the Play track set in Identity"),
      store: msg("admin.app.builds.target.android.store", "Play production, for review"),
      file: msg(
        "admin.app.builds.target.android.file",
        "a signed file to download, uploaded nowhere",
      ),
    },
  },
  dryRun: msg("admin.app.builds.dry_run", "Dry run"),
  promotion: msg("admin.app.builds.promotion", "Sent without rebuilding"),
  review: {
    processing: msg("admin.app.builds.review.processing", "Processing at the store"),
    waiting_for_review: msg("admin.app.builds.review.waiting_for_review", "Waiting for review"),
    in_review: msg("admin.app.builds.review.in_review", "In review"),
    approved: msg("admin.app.builds.review.approved", "Approved"),
    rejected: msg("admin.app.builds.review.rejected", "Rejected"),
    live: msg("admin.app.builds.review.live", "Live in the store"),
  },
};

const TONE = {
  draft: "neutral",
  requested: "info",
  claimed: "info",
  building: "info",
  built: "success",
  uploaded: "success",
  failed: "danger",
  cancelled: "neutral",
} as const;

export function BuildStateBadge({ state }: { state: BuildState }) {
  const t = useT();
  const busy = state === "claimed" || state === "building";
  return (
    <Badge tone={TONE[state]} data-state={state}>
      {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
      {t(BS.state[state])}
    </Badge>
  );
}

/** Why a build failed, as the server and the agent name it, said to the person with what to do. */
export const BUILD_FAILURES: Record<string, MessageDescriptor> = {
  dist_cert_not_stored: msg(
    "admin.app.builds.failure.dist_cert_not_stored",
    "The build made a new Apple distribution certificate and could not store it. Revoke that certificate in the Apple developer account, then start a new build.",
  ),
  upload_key_not_stored: msg(
    "admin.app.builds.failure.upload_key_not_stored",
    "The build made a new Android upload key and could not store it, so it signed nothing. Start a new build.",
  ),
  agent_stopped: msg(
    "admin.app.builds.failure.agent_stopped",
    "The build machine was stopped while building it. Start a new build.",
  ),
  uploaded_not_recorded: msg(
    "admin.app.builds.failure.uploaded_not_recorded",
    "The build reached the store, but this could not be recorded here. Check it in the store account before starting another build.",
  ),
  claim_expired: msg(
    "admin.app.builds.failure.claim_expired",
    "The build machines stopped answering three times while building it. Start a new build; if it happens again, tell the operator.",
  ),
  rollout_stopped: msg(
    "admin.app.builds.failure.rollout_stopped",
    "The rollout it belonged to was stopped before a build machine took it.",
  ),
  manifest_invalid: msg(
    "admin.app.builds.failure.manifest_invalid",
    "The build machine could not read the build's manifest: it runs an older version than this server. Tell the operator.",
  ),
  manifest_mismatch: msg(
    "admin.app.builds.failure.manifest_mismatch",
    "The manifest the build machine received did not match its fingerprint. Start a new build; if it happens again, tell the operator.",
  ),
  toolchain_mismatch: msg(
    "admin.app.builds.failure.toolchain_mismatch",
    "The build machine has other versions of Xcode, the JDK, Node or fastlane than the build asks for. The log names them.",
  ),
  credentials_missing: msg(
    "admin.app.builds.failure.credentials_missing",
    "A store credential was removed after the build started. Set it up again in Store accounts and start a new build.",
  ),
  credentials_unreadable: msg(
    "admin.app.builds.failure.credentials_unreadable",
    "A store credential must be entered again (the install's secrets key changed). Replace it in Store accounts.",
  ),
  lane_dry_run_failed: msg(
    "admin.app.builds.failure.lane_dry_run_failed",
    "The app did not compile. The end of the log says why.",
  ),
  lane_build_failed: msg(
    "admin.app.builds.failure.lane_build_failed",
    "Signing or compiling failed. The log says why: often a certificate, a profile or the app id in the store account.",
  ),
  lane_upload_failed: msg(
    "admin.app.builds.failure.lane_upload_failed",
    "The app was built but the store refused the upload. The log has the store's answer: often a build number already used or a missing app record.",
  ),
  lane_promote_failed: msg(
    "admin.app.builds.failure.lane_promote_failed",
    "The store refused to take the build for review. The log has its answer: often the listing is incomplete, or the build is not at the store yet.",
  ),
  agent_error: msg(
    "admin.app.builds.failure.agent_error",
    "The build machine hit an error it did not expect. The log has its message.",
  ),
};

/** A failure code in words, or the code itself when unknown. */
export function useFailureText() {
  const t = useT();
  return (code: string) => (BUILD_FAILURES[code] ? t(BUILD_FAILURES[code]) : null);
}
