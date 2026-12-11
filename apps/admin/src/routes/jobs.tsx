/** Background job runs of the organization, with progress for running ones. */
import { msg } from "@openodeon/i18n";
import type { JobRun } from "@openodeon/sdk";
import { Badge, EmptyState, Progress, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Timer } from "lucide-react";
import { useOrg } from "../auth/session.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { jobRunsQuery } from "./queries.ts";

const J = {
  title: msg("admin.nav.jobs", "Background jobs"),
  none: msg("admin.jobs.none", "No job has run yet."),
  kind: msg("admin.jobs.kind", "Task"),
  status: msg("admin.jobs.status", "Status"),
  progress: msg("admin.jobs.progress", "Progress"),
  started: msg("admin.jobs.started", "Started"),
  progressOf: msg("admin.jobs.progress_of", "{done} of {total}"),
  progressDone: msg("admin.jobs.progress_done", "{done} done"),
  attempts: msg("admin.jobs.attempts", "{count, plural, one {# attempt} other {# attempts}}"),
  error: msg("admin.jobs.error", "Error: {code}"),
  queued: msg("admin.jobs.queued", "Waiting"),
  running: msg("admin.jobs.running", "Running"),
  succeeded: msg("admin.jobs.succeeded", "Done"),
  failed: msg("admin.jobs.failed", "Failed"),
};

const TONE = {
  queued: "neutral",
  running: "info",
  succeeded: "success",
  failed: "danger",
} as const;

export function JobsPage() {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  useDocumentTitle(t(J.title));
  const q = useQuery({
    ...jobRunsQuery(org.id),
    // Poll while something is queued or running.
    refetchInterval: (query) =>
      query.state.data?.items.some((r: JobRun) => r.status === "running" || r.status === "queued")
        ? 2000
        : false,
  });
  if (q.isLoading) return <Loading shape="table" />;
  if (q.error) return <LoadError error={q.error} retry={() => q.refetch()} />;
  const runs = q.data?.items ?? [];
  return (
    <>
      <PageHeader title={t(J.title)} />
      {runs.length === 0 ? (
        <EmptyState icon={<Timer />} title={t(J.none)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(J.kind)}</Th>
              <Th>{t(J.status)}</Th>
              <Th className="w-1/3">{t(J.progress)}</Th>
              <Th className="hidden md:table-cell">{t(J.started)}</Th>
            </Tr>
          </THead>
          <TBody>
            {runs.map((r) => {
              const { done, total } = r.progress;
              const text =
                total === null
                  ? t(J.progressDone, { done: f.number(done) })
                  : t(J.progressOf, { done: f.number(done), total: f.number(total) });
              return (
                <Tr key={r.id}>
                  <Td>
                    <span className="block font-mono text-xs">{r.kind}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t(J.attempts, { count: r.attempts })}
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={TONE[r.status]}>{t(J[r.status])}</Badge>
                    {r.error ? (
                      <span className="mt-1 block font-mono text-xs text-destructive">
                        {t(J.error, { code: r.error })}
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    <div className="flex flex-col gap-1">
                      <Progress
                        label={`${r.kind}: ${text}`}
                        value={
                          r.status === "succeeded"
                            ? (total ?? done)
                            : r.status === "running" && total === null
                              ? null
                              : done
                        }
                        max={total ?? Math.max(done, 1)}
                      />
                      <span className="text-xs text-muted-foreground tabular-nums">{text}</span>
                    </div>
                  </Td>
                  <Td className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                    {r.startedAt ? f.dateTime(r.startedAt) : "–"}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      )}
    </>
  );
}
