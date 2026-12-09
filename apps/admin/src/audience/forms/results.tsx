/**
 * The Results tab of a form: what its submissions say (`form-submissions`), as the summary of a
 * period (submissions-summary.tsx), with the CSV download of all of them. Submissions are handled
 * in the inbox of every form (inbox.tsx): one line leads there, narrowed to this form, and says
 * how many wait. Needs `forms:read`.
 */
import { Alert, Badge, Button } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Download, Inbox } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../../api/client.ts";
import type { Resource } from "../../content/resources.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useAudiencePaths } from "../paths.ts";
import { useSubmissionCounts } from "./counts.ts";
import { answerFields } from "./submissions-model.ts";
import { SUB } from "./submissions-shared.tsx";
import { SubmissionsSummary } from "./submissions-summary.tsx";

export function ResultsTab({ form }: { form: Resource }) {
  const t = useT();
  const f = useFormat();
  const counts = useSubmissionCounts({ fresh: true });
  const paths = useAudiencePaths();
  const fields = useMemo(() => answerFields(form.fields), [form.fields]);
  const [exporting, setExporting] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const waiting = counts.data?.get(form.id)?.open ?? 0;

  const download = async () => {
    setFailure(null);
    setExporting(true);
    try {
      const res = await api.formSubmissions.export({ form: form.id });
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `${String(form.key ?? "form")}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (err) {
      setFailure(err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border bg-surface px-4 py-3"
        data-testid="form-results-bar"
      >
        <Link
          to={paths.formsInbox}
          // What waits is what the inbox lists without a status; with nothing waiting, all of it.
          search={{ form: form.id, ...(waiting ? {} : { status: "all" }) } as never}
          className="group inline-flex min-w-0 items-center gap-2 rounded-sm text-sm font-medium"
          data-testid="form-results-inbox"
        >
          <Inbox aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {waiting ? (
            // The number alone carries the warning's colour; the words after it complete it.
            <span className="flex min-w-0 items-center gap-2">
              <Badge tone="warning" className="shrink-0 px-1.5 tabular-nums">
                {f.number(waiting)}
              </Badge>{" "}
              <span className="min-w-0 underline-offset-4 group-hover:underline">
                {t(SUB.toHandleInInbox, { count: waiting })}
              </span>
            </span>
          ) : (
            <span className="min-w-0 underline-offset-4 group-hover:underline">
              {t(SUB.seeInInbox)}
            </span>
          )}
          <ArrowRight
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
          />
        </Link>
        {/* Beside the line on a wide screen; under it, apart, on a narrow one. */}
        <div className="flex items-center gap-x-3 gap-y-2 max-sm:w-full max-sm:flex-col-reverse max-sm:items-start max-sm:border-t max-sm:pt-3">
          <span className="text-xs text-muted-foreground">{t(SUB.exportHelp)}</span>
          <Button variant="outline" size="sm" onClick={() => void download()} disabled={exporting}>
            <Download aria-hidden="true" />
            {exporting ? t(SUB.exporting) : t(SUB.export)}
          </Button>
        </div>
      </div>
      {failure ? <Alert tone="danger">{errorMessage(t, failure)}</Alert> : null}
      <SubmissionsSummary
        form={form}
        fields={fields}
        inbox={{ to: paths.formsInbox, search: { form: form.id, status: "all" } }}
      />
    </div>
  );
}
