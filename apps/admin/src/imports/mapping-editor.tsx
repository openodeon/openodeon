/**
 * The mapping of an import: what it imports into, its key, status and dates, and for each field
 * of the target the columns or fixed values it takes, with the mapping's problems where they are.
 */
import type { ImportFieldSource, ImportProblem } from "@openodeon/sdk";
import { Alert, Button, Card, Checkbox, Field, Input, Select } from "@openodeon/ui";
import { Plus } from "lucide-react";
import { useEventCtx } from "../content/context.tsx";
import { useLabel } from "../forms/widget.ts";
import { useT } from "../i18n/i18n.tsx";
import type { Draft } from "./draft.ts";
import { localized, multiSource, TARGETS, type ImportTarget, type TargetField } from "./fields.ts";
import { problemText, useResourceLabel } from "./labels.ts";
import { SourceRow } from "./source-row.tsx";
import { IM } from "./strings.ts";

export function MappingEditor({
  draft,
  fields,
  columns,
  problems,
  dirty,
  onChange,
  onTarget,
}: {
  draft: Draft;
  fields: TargetField[];
  columns: string[];
  problems: ImportProblem[];
  dirty: boolean;
  onChange: (d: Draft) => void;
  onTarget: (t: ImportTarget) => void;
}) {
  const t = useT();
  const general = problems.filter((p) => !p.field || p.field === "key");
  const byField = (name: string) => (dirty ? [] : problems.filter((p) => p.field === name));
  const setField = (name: string, list: ImportFieldSource[]) =>
    onChange({ ...draft, fields: { ...draft.fields, [name]: list } });
  return (
    <div className="flex flex-col gap-4">
      {general.length && !dirty ? (
        <Alert tone="danger" title={t(IM.problems)}>
          <ul className="list-disc ps-5">
            {general.map((p, i) => (
              <li key={i}>{problemText(t, p)}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <MappingGeneral draft={draft} columns={columns} onChange={onChange} onTarget={onTarget} />
      <div>
        <h3 className="font-semibold">{t(IM.fields)}</h3>
        <p className="mb-2 text-sm text-muted-foreground">{t(IM.fieldsHelp)}</p>
        <ul className="flex flex-col gap-2">
          {fields.map((fd) => (
            <FieldSources
              key={fd.name}
              target={draft.target}
              field={fd}
              list={draft.fields[fd.name] ?? []}
              errs={byField(fd.name)}
              columns={columns}
              onChange={(list) => setField(fd.name, list)}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

/** What the whole mapping says: the target, the key column, and how rows are read. */
function MappingGeneral({
  draft,
  columns,
  onChange,
  onTarget,
}: {
  draft: Draft;
  columns: string[];
  onChange: (d: Draft) => void;
  onTarget: (t: ImportTarget) => void;
}) {
  const t = useT();
  const resourceLabel = useResourceLabel();
  return (
    <Card className="grid gap-4 p-4 sm:grid-cols-2">
      <h3 className="font-semibold sm:col-span-2">{t(IM.general)}</h3>
      <Field label={t(IM.target)} className="sm:col-span-2">
        <Select
          value={draft.target}
          onChange={(e) => onTarget(e.target.value as ImportTarget)}
          className="max-w-sm"
        >
          {(Object.keys(TARGETS) as ImportTarget[]).map((k) => (
            <option key={k} value={k}>
              {resourceLabel(k)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t(IM.key)} help={t(IM.keyHelp)} className="sm:col-span-2">
        <Select
          value={draft.key?.column ?? ""}
          onChange={(e) => {
            const { key: _k, ...rest } = draft;
            onChange(e.target.value ? { ...rest, key: { column: e.target.value } } : rest);
          }}
          className="max-w-sm"
        >
          <option value="">{t(IM.noKey)}</option>
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t(IM.newStatus)}>
        <Select
          value={draft.status ?? "draft"}
          onChange={(e) => onChange({ ...draft, status: e.target.value as "draft" | "published" })}
          className="max-w-sm"
        >
          <option value="draft">{t(IM.draft)}</option>
          <option value="published">{t(IM.published)}</option>
        </Select>
      </Field>
      <Field label={t(IM.dateFormat)}>
        <Select
          value={draft.dateFormat ?? "ymd"}
          onChange={(e) =>
            onChange({ ...draft, dateFormat: e.target.value as "ymd" | "dmy" | "mdy" })
          }
          className="max-w-sm"
        >
          <option value="ymd">{t(IM.ymd)}</option>
          <option value="dmy">{t(IM.dmy)}</option>
          <option value="mdy">{t(IM.mdy)}</option>
        </Select>
      </Field>
      {draft.target === "sessions" ? (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <Checkbox
            checked={draft.festivalDay ?? false}
            onChange={(e) => onChange({ ...draft, festivalDay: e.target.checked })}
          />
          {t(IM.festivalDay)}
        </label>
      ) : null}
      <Field label={t(IM.source)} help={t(IM.sourceHelp)} className="sm:col-span-2">
        <Input
          value={draft.source ?? ""}
          className="max-w-md font-mono"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            const { source: _s, ...rest } = draft;
            onChange(e.target.value ? { ...rest, source: e.target.value } : rest);
          }}
        />
      </Field>
    </Card>
  );
}

/** One field of the target: its sources, the way to add one, and its problems. */
function FieldSources({
  target,
  field: fd,
  list,
  errs,
  columns,
  onChange,
}: {
  target: ImportTarget;
  field: TargetField;
  list: ImportFieldSource[];
  errs: ImportProblem[];
  columns: string[];
  onChange: (list: ImportFieldSource[]) => void;
}) {
  const t = useT();
  const label = useLabel();
  const ctx = useEventCtx();
  const canAdd = list.length === 0 || multiSource(fd);
  return (
    <li
      className="rounded-md border bg-surface p-3"
      data-testid={`map-${fd.name}`}
      aria-invalid={errs.length > 0 || undefined}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">
          {label(fd.label)}
          {fd.required ? (
            <span className="ms-0.5 text-destructive" title={t(IM.required)}>
              <span aria-hidden="true">*</span>
              <span className="sr-only"> ({t(IM.required)})</span>
            </span>
          ) : null}
        </span>
        {list.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t(IM.unmapped)}</span>
        ) : null}
      </div>
      {list.map((s, i) => (
        <SourceRow
          key={i}
          target={target}
          field={fd}
          source={s}
          columns={columns}
          locales={ctx.locales}
          defaultLocale={ctx.defaultLocale}
          onChange={(n) => onChange(list.map((x, k) => (k === i ? n : x)))}
          onRemove={() => onChange(list.filter((_, k) => k !== i))}
        />
      ))}
      {canAdd ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2 mt-1"
          onClick={() =>
            onChange([
              ...list,
              {
                column: columns[0] ?? "",
                ...(localized(fd) && list.length
                  ? {
                      locale:
                        ctx.locales.find((l) => !list.some((x) => x.locale === l)) ??
                        ctx.defaultLocale,
                    }
                  : {}),
                ...(fd.type === "tags" ? { kind: "" } : {}),
              },
            ])
          }
        >
          <Plus aria-hidden="true" />
          {fd.type === "translatable" && list.length ? t(IM.addLanguage) : t(IM.addSource)}
        </Button>
      ) : null}
      {errs.length ? (
        <ul className="mt-1 text-xs font-medium text-destructive" role="alert">
          {errs.map((p, i) => (
            <li key={i}>{problemText(t, p)}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
