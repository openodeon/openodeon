/** What the build screens share: state and review badges, and targets. */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Badge } from "@openodeon/ui";
import { Loader2 } from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";
import type { BuildState } from "./model.ts";

export const BS = {
  title: msg("admin.nav.app_builds", "Builds"),
  state: {
    draft: msg("admin.app.builds.state.draft", "Draft"),
    requested: msg("admin.app.builds.state.requested", "Waiting to start"),
    claimed: msg("admin.app.builds.state.claimed", "Starting"),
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
