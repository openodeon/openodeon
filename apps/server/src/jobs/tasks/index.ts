/**
 * Every task this server runs. To add one, write `<name>.ts` next to this file with defineTask or
 * defineBatchTask (../task.ts) and list it here. graphile-worker only runs jobs whose task is listed,
 * and enqueue refuses a task that is not.
 */
import type { AnyTask } from "../task.ts";
import { appLinksCleanupTask } from "./app-links.ts";
import { authCleanupTask } from "./auth.ts";
import { buildsWakeTask } from "./builds.ts";
import { publishScheduledTask } from "./content.ts";
import { formsCleanupTask, formsNotifyTask, formsPurgeTask } from "./forms.ts";
import { importApplyTask } from "./import.ts";
import { insightsCleanupTask } from "./insights.ts";
import { mapTilesCleanupTask, mapTilesTask } from "./map.ts";
import { mediaThumbhashesTask } from "./media.ts";
import {
  deleteTask,
  exportsCleanupTask,
  movedCleanupTask,
  exportTask,
  inviteMailTask,
  supportExpireTask,
} from "./organizations.ts";
import { pushCleanupTask, pushRecoverTask, pushSendTask } from "./push.ts";
import { rateLimitsCleanupTask } from "./rate-limits.ts";
import { siteDomainCheckTask } from "./site.ts";
import {
  ticketsConfirmationTask,
  ticketsDisputeMailTask,
  ticketsHolderMailTask,
  ticketsLookupTask,
  ticketsReconcileTask,
  ticketsRefundMailTask,
  ticketsEmailCodesCleanupTask,
  ticketsRefundTask,
  ticketsSweepTask,
} from "./tickets.ts";
import { translationImportTask } from "./translation.ts";

export const tasks: readonly AnyTask[] = [
  publishScheduledTask,
  importApplyTask,
  translationImportTask,
  siteDomainCheckTask,
  formsNotifyTask,
  formsCleanupTask,
  formsPurgeTask,
  pushSendTask,
  pushRecoverTask,
  pushCleanupTask,
  insightsCleanupTask,
  appLinksCleanupTask,
  buildsWakeTask,
  mapTilesTask,
  mapTilesCleanupTask,
  mediaThumbhashesTask,
  inviteMailTask,
  exportTask,
  deleteTask,
  exportsCleanupTask,
  movedCleanupTask,
  supportExpireTask,
  rateLimitsCleanupTask,
  authCleanupTask,
  ticketsConfirmationTask,
  ticketsLookupTask,
  ticketsRefundTask,
  ticketsRefundMailTask,
  ticketsSweepTask,
  ticketsReconcileTask,
  ticketsDisputeMailTask,
  ticketsHolderMailTask,
  ticketsEmailCodesCleanupTask,
];
