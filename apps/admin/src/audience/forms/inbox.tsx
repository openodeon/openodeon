/**
 * The inbox of the event's forms, the one place where submissions are handled: what visitors
 * sent through any of them in one list (submissions-inbox.tsx), each submission read with its own
 * form's fields. It opens on what waits to be handled. The status and the form the list is
 * narrowed to are in the address (`?status=done|all`, `?form=<id>`), and so is the open
 * submission (`?submission=<id>`), a step of the browser's history; the notification mail of a
 * submission leads here through `/go/form_submission/<id>` (audit/go.tsx). A form in the trash
 * still holds its submissions: they are listed, marked "Form deleted", though the counts (the
 * sidebar's, the filter's) leave them out, and the list is not narrowed to such a form. The CSV
 * download is per form, on its Results tab. Needs `forms:read`.
 */
import { Alert, Button, EmptyState } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { FormInput, Plus, ShieldX } from "lucide-react";
import { useMemo } from "react";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { formKeys } from "./queries.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useSetSearch } from "../../insights/insights.tsx";
import { Loading, LoadError, PageHeader, StatePanel, useDocumentTitle } from "../../shell/page.tsx";
import { useAudiencePaths } from "../paths.ts";
import { useSubmissionCounts } from "./counts.ts";
import {
  SubmissionsInbox,
  type InboxForm,
  type InboxView,
  type Status,
} from "./submissions-inbox.tsx";
import { answerFields } from "./submissions-model.ts";
import { SUB } from "./submissions-shared.tsx";

const STATUSES: readonly Status[] = ["open", "done", "all"];
/** The most forms one request lists. */
const PAGE = 200;

/** Every form of the event, those in the trash too: their submissions are still listed. */
async function everyForm(eventId: string): Promise<InboxForm[]> {
  const forms: InboxForm[] = [];
  for (const deleted of [false, true]) {
    let cursor: string | undefined;
    do {
      const page = await api.forms.list({
        event: eventId,
        limit: PAGE,
        ...(deleted ? { deleted: "true" as const } : {}),
        ...(cursor ? { cursor } : {}),
      });
      for (const form of page.items)
        forms.push({ id: form.id, name: form.name, fields: answerFields(form.fields), deleted });
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }
  return forms;
}

export function FormsInboxScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(SUB.inboxTitle));
  if (!can("forms:read")) {
    return (
      <StatePanel icon={<ShieldX />} title={t(SUB.inboxTitle)} description={t(SUB.forbidden)} />
    );
  }
  return <Inbox />;
}

function Inbox() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  const search = useSearch({ strict: false }) as {
    status?: string;
    form?: string;
    submission?: string;
  };
  const setSearch = useSetSearch("push");
  const counts = useSubmissionCounts({ fresh: true });
  // Under the forms list's key, so what changes a form there reads these again.
  const all = useQuery({
    queryKey: formKeys.inbox(org.id, ctx.event.id),
    queryFn: () => everyForm(ctx.event.id),
    staleTime: 30_000,
  });
  const forms = useMemo(() => new Map((all.data ?? []).map((x) => [x.id, x])), [all.data]);

  // A form in the trash, or one nothing is known of, is none to narrow the list to.
  const narrowedTo = search.form ? forms.get(search.form) : undefined;
  const view: InboxView = {
    status: STATUSES.find((s) => s === search.status) ?? "open",
    form: narrowedTo && !narrowedTo.deleted ? narrowedTo.id : "",
  };
  const openId = search.submission ?? null;
  // The forms to narrow to: those that hold submissions, and the one the address names.
  const options = useMemo(
    () =>
      (all.data ?? [])
        .filter((x) => !x.deleted)
        .map((x) => ({ id: x.id, name: x.name, ...counts.data?.get(x.id) }))
        .filter((x) => (x.total ?? 0) > 0 || x.id === view.form)
        .map((x) => ({ id: x.id, name: x.name, open: x.open ?? 0 }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [all.data, counts.data, view.form],
  );
  const total = !counts.data
    ? undefined
    : view.form
      ? counts.data.get(view.form)?.total
      : [...counts.data.values()].reduce((n, c) => n + c.total, 0);

  return (
    <>
      <PageHeader title={t(SUB.inboxTitle)} />
      {all.isLoading ? (
        <Loading shape="list" />
      ) : all.error ? (
        <LoadError error={all.error} retry={() => void all.refetch()} />
      ) : forms.size === 0 ? (
        <EmptyState
          icon={<FormInput aria-hidden="true" />}
          title={t(SUB.noForms)}
          description={t(SUB.noFormsHelp)}
          action={
            can("content:write") ? (
              <Button asChild>
                <Link to={paths.form("new")}>
                  <Plus aria-hidden="true" />
                  {t(SUB.newForm)}
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {!can("forms:write") ? <Alert tone="info">{t(SUB.readOnly)}</Alert> : null}
          <SubmissionsInbox
            forms={forms}
            view={view}
            // "To handle" and every form are what the address means without them.
            onView={(next) =>
              setSearch(
                {
                  status: next.status === "open" ? undefined : next.status,
                  form: next.form || undefined,
                },
                "replace",
              )
            }
            formOptions={options}
            total={total}
            openId={openId}
            // From one submission to the next is the same step: Back closes, it does not replay.
            onOpen={(id) =>
              setSearch({ submission: id ?? undefined }, id && openId ? "replace" : "push")
            }
          />
        </div>
      )}
    </>
  );
}
