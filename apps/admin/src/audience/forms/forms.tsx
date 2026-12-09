/**
 * The event's forms: the list with status, key and, for roles that read submissions, how many
 * each form received, how many wait to be handled (a link to them in the inbox, inbox.tsx), how
 * many came in the last 7 days and when the last one did. A form belongs to no product: it is shown
 * on the website, in the app and on a page of its own whichever the event has.
 */
import { msg } from "@openodeon/i18n";
import { Badge } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { FormInput } from "lucide-react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import type { ResourceApi } from "../../content/resources.ts";
import { api } from "../../api/client.ts";
import { formKeys } from "./queries.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DataList, type Column } from "../../lists/data-list.tsx";
import { PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { useAudiencePaths } from "../paths.ts";
import { useSubmissionCounts } from "./counts.ts";

export const FL = {
  title: msg("admin.forms.title", "Forms"),
  purgeNote: msg(
    "admin.forms.purge_note",
    "Everything visitors sent through it is erased with it.",
  ),
  key: msg("admin.forms.column.key", "Key"),
  submissions: msg("admin.forms.column.submissions", "Submissions"),
  lastSubmission: msg("admin.forms.column.last_submission", "Last submission"),
  count: msg(
    "admin.forms.submission_count",
    "{count, plural, one {# submission} other {# submissions}}",
  ),
  unhandled: msg("admin.forms.unhandled", "{count, plural, one {# to handle} other {# to handle}}"),
  unhandledHelp: msg("admin.forms.unhandled_help", "Handle them in the Inbox"),
  recent: msg(
    "admin.forms.recent",
    "{count, plural, one {+# in the last 7 days} other {+# in the last 7 days}}",
  ),
  emptyHint: msg(
    "admin.forms.empty_hint",
    "Create the first form with the New button, then add a Form block to a page or a screen, or share its link.",
  ),
};

export function FormsScreen() {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  useDocumentTitle(t(FL.title));
  const readSubmissions = can("forms:read");
  const counts = useSubmissionCounts({ enabled: readSubmissions });
  const columns: Column[] = [
    {
      id: "key",
      header: t(FL.key),
      cell: (item) => <code className="font-mono text-xs">{String(item.key ?? "")}</code>,
    },
  ];
  if (readSubmissions) {
    columns.push(
      {
        id: "submissions",
        header: t(FL.submissions),
        cell: (item) => {
          if (!counts.data) return null;
          const c = counts.data.get(item.id);
          return (
            <span
              className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums"
              data-testid="form-counts"
            >
              {/* In its column the header names the number; on a phone's line nothing does. */}
              <span className="max-sm:hidden">{f.number(c?.total ?? 0)}</span>
              <span className="sm:hidden">{t(FL.count, { count: c?.total ?? 0 })}</span>
              {c?.open ? (
                // A link of its own in the row, beside the name's: what waits of this form, in
                // the inbox. The row's click leaves links alone (data-list.tsx).
                <Link
                  to={paths.formsInbox}
                  search={{ form: item.id } as never}
                  title={t(FL.unhandledHelp)}
                  data-testid="form-waiting"
                  className="rounded-md hover:brightness-95 dark:hover:brightness-125"
                >
                  <Badge tone="warning">{t(FL.unhandled, { count: c.open })}</Badge>
                </Link>
              ) : null}
              {c?.last7Days ? (
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  {t(FL.recent, { count: c.last7Days })}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: "lastSubmission",
        header: t(FL.lastSubmission),
        cell: (item) => {
          const at = counts.data?.get(item.id)?.lastAt;
          return at ? (
            <time
              dateTime={at}
              title={f.dateTime(at, ctx.timeZone)}
              className="text-xs whitespace-nowrap text-muted-foreground"
            >
              {f.relative(at)}
            </time>
          ) : null;
        },
      },
    );
  }
  return (
    <>
      <PageHeader title={t(FL.title)} />
      <DataList
        queryKey={formKeys.list(org.id, ctx.event.id)}
        ops={api.forms as unknown as ResourceApi}
        params={{ event: ctx.event.id }}
        sorts={["name", "createdAt", "updatedAt"]}
        hasStatus
        hasPosition={false}
        title={(item) => String(item.name ?? "")}
        itemLink={(item) => paths.form(item.id)}
        columns={columns}
        newLink={paths.form("new")}
        canWrite={can("content:write")}
        canPublish={can("content:publish")}
        timeZone={ctx.timeZone}
        emptyHint={t(FL.emptyHint)}
        purgeNote={t(FL.purgeNote)}
        icon={FormInput}
      />
    </>
  );
}
