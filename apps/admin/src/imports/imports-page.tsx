/** The imports of an event: a new one from a file, or from the file of an earlier import, and the earlier ones. */
import type { MessageDescriptor } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  FileDrop,
  Select,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { FileUp } from "lucide-react";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { LoadError, PageHeader, Loading } from "../shell/page.tsx";
import { TARGETS, type ImportTarget } from "./fields.ts";
import { useNewImport } from "./state.ts";
import { IM, ST_TONE } from "./strings.ts";

export function ImportsPage() {
  const t = useT();
  const f = useFormat();
  const { can, base, resourceLabel, target, setTarget, reuse, setReuse, list, create } =
    useNewImport(t);
  if (!can("import:run"))
    return (
      <>
        <PageHeader title={t(IM.title)} />
        <Alert tone="info">{t(IM.forbidden)}</Alert>
      </>
    );
  const past = list.data?.items ?? [];
  return (
    <>
      <PageHeader title={t(IM.title)} />
      <section aria-labelledby="new-import" className="mb-8 flex max-w-3xl flex-col gap-4">
        <h2 id="new-import" className="text-lg font-semibold">
          {t(IM.newTitle)}
        </h2>
        {create.error ? <Alert tone="danger">{errorMessage(t, create.error)}</Alert> : null}
        <Field label={t(IM.target)}>
          <Select
            value={target}
            onChange={(e) => setTarget(e.target.value as ImportTarget)}
            disabled={create.isPending}
            className="max-w-sm"
          >
            {(Object.keys(TARGETS) as ImportTarget[]).map((k) => (
              <option key={k} value={k}>
                {resourceLabel(k)}
              </option>
            ))}
          </Select>
        </Field>
        <FileDrop
          onFiles={(files) => create.mutate({ file: files[0]! })}
          accept=".csv,.ics,.txt,text/csv,text/calendar"
          pickLabel={t(IM.pick)}
          disabled={create.isPending}
        >
          <FileUp className="size-6" aria-hidden="true" />
          <span>
            <span className="block font-medium text-foreground">{t(IM.drop)}</span>
            <span className="block text-xs">{t(IM.dropHelp)}</span>
          </span>
        </FileDrop>
        {create.isPending ? <Spinner label={t(IM.uploading)} /> : null}
        {past.length ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t(IM.reuse)} className="min-w-56 max-w-md flex-1">
              <Select
                value={reuse}
                onChange={(e) => setReuse(e.target.value)}
                disabled={create.isPending}
              >
                <option value="">{t(IM.reuseNone)}</option>
                {past.map((p) => (
                  <option key={p.id} value={p.fileId}>
                    {`${p.kind.toUpperCase()} · ${resourceLabel(p.mapping.target)} · ${f.dateTime(p.createdAt)}`}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              variant="outline"
              disabled={!reuse || create.isPending}
              onClick={() => create.mutate({ fileId: reuse })}
            >
              {t(IM.reuseGo)}
            </Button>
          </div>
        ) : null}
      </section>
      <section aria-labelledby="past-imports" className="flex flex-col gap-3">
        <h2 id="past-imports" className="text-lg font-semibold">
          {t(IM.past)}
        </h2>
        {list.isLoading ? (
          <Loading shape="table" count={3} />
        ) : list.error ? (
          <LoadError error={list.error} retry={() => void list.refetch()} />
        ) : !past.length ? (
          <EmptyState icon={<FileUp />} title={t(IM.noPast)} />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>{t(IM.created)}</Th>
                <Th>{t(IM.file)}</Th>
                <Th>{t(IM.status)}</Th>
                <Th className="hidden md:table-cell">{t(IM.result)}</Th>
              </Tr>
            </THead>
            <TBody>
              {past.map((p) => (
                <Tr key={p.id}>
                  <Td>
                    <Link
                      to={`${base}/import/${p.id}`}
                      className="font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {f.dateTime(p.createdAt)}
                    </Link>
                  </Td>
                  <Td>
                    <span className="font-mono text-xs uppercase">{p.kind}</span> →{" "}
                    {resourceLabel(p.mapping.target)}
                  </Td>
                  <Td>
                    <Badge tone={ST_TONE[p.status]}>{t(IM.st[p.status])}</Badge>
                  </Td>
                  <Td className="hidden text-sm text-muted-foreground md:table-cell">
                    <Counts counts={p.counts} />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </section>
    </>
  );
}

function Counts({ counts }: { counts: Record<string, number> }) {
  const t = useT();
  const f = useFormat();
  const parts: string[] = [];
  const add = (k: string, m: MessageDescriptor) => {
    if (counts[k]) parts.push(`${t(m)} ${f.number(counts[k]!)}`);
  };
  add("created", IM.rCreated);
  add("updated", IM.rUpdated);
  add("unchanged", IM.rUnchanged);
  add("failed", IM.rFailed);
  return <>{parts.join(" · ")}</>;
}
