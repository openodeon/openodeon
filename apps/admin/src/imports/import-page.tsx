/**
 * One import: its columns and mapping, the preview of what each row would do, applying it with
 * its progress, its result, and a new version of its file under the same mapping.
 */
import type { Import } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FileDrop,
  Progress,
  Spinner,
} from "@openodeon/ui";
import { RefreshCw } from "lucide-react";
import { codeMessage, errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader } from "../shell/page.tsx";
import { ColumnsTable } from "./columns-table.tsx";
import { targetFields } from "./fields.ts";
import { MappingEditor } from "./mapping-editor.tsx";
import { PreviewView } from "./preview.tsx";
import { ResultCard } from "./result.tsx";
import { useImport } from "./state.ts";
import { IM, ST_TONE } from "./strings.ts";

export function ImportPage({ id }: { id: string }) {
  const t = useT();
  const f = useFormat();
  const {
    can,
    base,
    resourceLabel,
    q,
    imp,
    draft,
    dirty,
    set,
    confirm,
    setConfirm,
    onlyErrors,
    setOnlyErrors,
    save,
    preview,
    apply,
    retarget,
    rerun,
  } = useImport(id, t);

  if (!can("import:run")) return <Alert tone="info">{t(IM.forbidden)}</Alert>;
  if (q.isLoading || !draft) return <Loading shape="form" />;
  if (q.error || !imp) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const locked = imp.status === "applying" || imp.status === "applied";
  const problems = imp.mappingProblems;
  const fields = targetFields(draft.target);
  const columns = imp.inspection?.columns.map((c) => c.name) ?? [];
  const previewCurrent = imp.preview && imp.status === "previewed" && !dirty;
  const job = imp.job;

  return (
    <>
      <PageHeader
        back={{ to: `${base}/import`, label: t(IM.back) }}
        title={
          <span>
            <span className="font-mono uppercase">{imp.kind}</span> → {resourceLabel(draft.target)}
          </span>
        }
        badge={<Badge tone={ST_TONE[imp.status]}>{t(IM.st[imp.status])}</Badge>}
        description={f.dateTime(imp.createdAt)}
      />

      {imp.status === "applying" || (imp.status === "failed" && job) ? (
        <ApplyProgress imp={imp} onRetry={() => apply.mutate()} />
      ) : null}

      {imp.status === "applied" ? (
        <ResultCard imp={imp} target={draft.target} fields={fields} />
      ) : null}

      {locked ? null : (
        <div className="flex flex-col gap-6">
          <section aria-labelledby="step-map" className="flex max-w-4xl flex-col gap-4">
            <h2 id="step-map" className="text-lg font-semibold">
              {t(IM.stepMap)}
            </h2>
            <ColumnsTable imp={imp} />
            <MappingEditor
              draft={draft}
              fields={fields}
              columns={columns}
              problems={problems}
              dirty={dirty}
              onChange={set}
              onTarget={(x) => retarget.mutate(x)}
            />
            {(preview.error ?? save.error) ? (
              <Alert tone="danger">{errorMessage(t, preview.error ?? save.error)}</Alert>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                disabled={!dirty || save.isPending || preview.isPending}
                onClick={() => save.mutate(draft)}
              >
                {t(IM.saveMapping)}
              </Button>
              <Button
                onClick={() => preview.mutate()}
                disabled={preview.isPending || (!dirty && problems.length > 0)}
              >
                {t(IM.preview)}
              </Button>
              {preview.isPending ? <Spinner label={t(IM.previewing)} /> : null}
            </div>
          </section>

          {imp.preview ? (
            <section aria-labelledby="step-preview" className="flex flex-col gap-4">
              <h2 id="step-preview" className="text-lg font-semibold">
                {t(IM.stepPreview)}
              </h2>
              {!previewCurrent ? <Alert tone="warning">{t(IM.previewStale)}</Alert> : null}
              <PreviewView
                imp={imp}
                fields={fields}
                onlyErrors={onlyErrors}
                setOnlyErrors={setOnlyErrors}
              />
              <div>
                <h2 className="mb-2 text-lg font-semibold">{t(IM.stepApply)}</h2>
                <Button onClick={() => setConfirm(true)} disabled={!previewCurrent}>
                  {t(IM.apply)}
                </Button>
              </div>
            </section>
          ) : null}
        </div>
      )}

      {locked && imp.status === "applied" ? (
        <RerunSection pending={rerun.isPending} onFile={(file) => rerun.mutate(file)} />
      ) : null}

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t(IM.applyTitle)}
        description={t(IM.applyBody, {
          create: imp.preview?.totals.create ?? 0,
          update: imp.preview?.totals.update ?? 0,
        })}
        confirmLabel={t(IM.apply)}
        cancelLabel={t(IM.cancel)}
        onConfirm={() => apply.attempt()}
      />
    </>
  );
}

/** An import being applied: its progress, or its failure with the way to resume it. */
function ApplyProgress({ imp, onRetry }: { imp: Import; onRetry: () => void }) {
  const t = useT();
  const f = useFormat();
  const job = imp.job;
  return (
    <Card className="mb-5 flex flex-col gap-2 p-4" aria-live="polite">
      {imp.status === "failed" ? (
        <Alert
          tone="danger"
          action={
            <Button size="sm" variant="outline" onClick={onRetry}>
              {t(IM.retryApply)}
            </Button>
          }
        >
          {t(IM.failed, { reason: codeMessage(t, imp.error ?? job?.error ?? "internal") })}
        </Alert>
      ) : null}
      {job ? (
        <>
          <Progress
            label={t(IM.applyingUnknown, { done: f.number(job.done) })}
            value={job.total === null ? null : job.done}
            max={job.total ?? 1}
          />
          <span className="text-sm text-muted-foreground tabular-nums">
            {job.total === null
              ? t(IM.applyingUnknown, { done: f.number(job.done) })
              : t(IM.applying, { done: f.number(job.done), total: f.number(job.total) })}
          </span>
        </>
      ) : null}
    </Card>
  );
}

/** The drop of a new version of an applied import's file. */
function RerunSection({ pending, onFile }: { pending: boolean; onFile: (file: File) => void }) {
  const t = useT();
  return (
    <section className="mt-6 flex max-w-3xl flex-col gap-2" aria-labelledby="rerun">
      <h2 id="rerun" className="text-lg font-semibold">
        {t(IM.rerun)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(IM.rerunHelp)}</p>
      <FileDrop
        onFiles={(files) => onFile(files[0]!)}
        accept=".csv,.ics,.txt,text/csv,text/calendar"
        pickLabel={t(IM.pick)}
        disabled={pending}
      >
        <RefreshCw className="size-6" aria-hidden="true" />
        <span className="font-medium text-foreground">{t(IM.drop)}</span>
      </FileDrop>
    </section>
  );
}
