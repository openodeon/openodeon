/** One source of a field: a column of the file or a fixed value, with what its kind of field asks. */
import type { MessageDescriptor } from "@openodeon/i18n";
import { fieldMeta, Participant, Place, sessionParticipantSchema } from "@openodeon/schema";
import type { ImportFieldSource } from "@openodeon/sdk";
import { Button, Checkbox, Field, Input, Select } from "@openodeon/ui";
import { Trash2 } from "lucide-react";
import { describeZodField } from "../forms/describe.ts";
import { useLabel } from "../forms/widget.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { localized, NAMED, type ImportTarget, type TargetField } from "./fields.ts";
import { IM } from "./strings.ts";

/** The billing of a session's participants, from the schema. */
const BILLING = describeZodField("billing", sessionParticipantSchema.shape.billing)!;

const KIND_OPTIONS: Record<string, readonly { value: string; label: MessageDescriptor }[]> = {
  participant: fieldMeta(Participant.schema.shape.kind)?.options ?? [],
  place: fieldMeta(Place.schema.shape.kind)?.options ?? [],
};

/** Changes some of a source's properties; an empty one is dropped. */
type SetSource = (p: Partial<ImportFieldSource>) => void;

export function SourceRow({
  target: importTarget,
  field,
  source,
  columns,
  locales,
  defaultLocale,
  onChange,
  onRemove,
}: {
  target: ImportTarget;
  field: TargetField;
  source: ImportFieldSource;
  columns: string[];
  locales: string[];
  defaultLocale: string;
  onChange: (s: ImportFieldSource) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const fromConstant = source.constant !== undefined;
  const relation = field.type === "relation" || field.type === "tags" || field.type === "media";
  const target = field.type === "tags" ? "tag" : field.type === "media" ? "media" : field.ref;
  const set = (p: Partial<ImportFieldSource>) => {
    const next: ImportFieldSource = { ...source, ...p };
    for (const k of Object.keys(next) as (keyof ImportFieldSource)[])
      if (next[k] === undefined || next[k] === "") delete next[k];
    onChange(next);
  };
  const kinds = target ? KIND_OPTIONS[target] : undefined;
  return (
    <div className="mt-2 flex items-start gap-2 border-t pt-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-end gap-x-3 gap-y-2">
        <SourceFrom field={field} source={source} columns={columns} onChange={onChange} set={set} />
        {localized(field) ? (
          <Field label={t(IM.language)}>
            <Select
              value={source.locale ?? defaultLocale}
              onChange={(e) =>
                set({ locale: e.target.value === defaultLocale ? undefined : e.target.value })
              }
              className="w-auto"
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {languageName(l, ui)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <RelationFields
          importTarget={importTarget}
          field={field}
          source={source}
          relation={relation}
          target={target}
          fromConstant={fromConstant}
          kinds={kinds}
          onChange={onChange}
          set={set}
        />
        <LinkFields field={field} source={source} set={set} />
        {field.slug ? (
          <label className="flex h-9 items-center gap-2 text-sm">
            <Checkbox
              checked={source.slugify ?? false}
              onChange={(e) => set({ slugify: e.target.checked || undefined })}
            />
            {t(IM.slugify)}
          </label>
        ) : null}
      </div>
      {/* Level with the controls of the first line, under their labels. */}
      <Button
        variant="ghost"
        size="icon-sm"
        className="mt-6.5 shrink-0"
        onClick={onRemove}
        aria-label={t(IM.removeSource)}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Where the value comes from: a column, or a fixed value. */
function SourceFrom({
  field,
  source,
  columns,
  onChange,
  set,
}: {
  field: TargetField;
  source: ImportFieldSource;
  columns: string[];
  onChange: (s: ImportFieldSource) => void;
  set: SetSource;
}) {
  const t = useT();
  const label = useLabel();
  const fromConstant = source.constant !== undefined;
  return (
    <>
      <Field label={t(IM.from)} className="w-36">
        <Select
          value={fromConstant ? "constant" : "column"}
          onChange={(e) =>
            e.target.value === "constant"
              ? onChange({ ...source, column: undefined, constant: "" } as ImportFieldSource)
              : onChange({
                  ...source,
                  constant: undefined,
                  column: columns[0] ?? "",
                } as ImportFieldSource)
          }
        >
          <option value="column">{t(IM.fromColumn)}</option>
          <option value="constant">{t(IM.fromConstant)}</option>
        </Select>
      </Field>
      {fromConstant ? (
        <Field label={t(IM.value)} className="min-w-40 max-w-sm flex-1">
          {field.type === "enum" && field.desc?.options ? (
            <Select
              value={String(source.constant ?? "")}
              onChange={(e) => onChange({ ...source, constant: e.target.value })}
            >
              <option value="" />
              {field.desc.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {label(o.label)}
                </option>
              ))}
            </Select>
          ) : (
            <Input
              value={String(source.constant ?? "")}
              onChange={(e) => onChange({ ...source, constant: e.target.value })}
            />
          )}
        </Field>
      ) : (
        <Field label={t(IM.fromColumn)} className="min-w-40 max-w-sm flex-1">
          <Select value={source.column ?? ""} onChange={(e) => set({ column: e.target.value })}>
            {columns.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </>
  );
}

/** How a relation's items are found, told apart in a cell, and created when missing. */
function RelationFields({
  importTarget,
  field,
  source,
  relation,
  target,
  fromConstant,
  kinds,
  onChange,
  set,
}: {
  importTarget: ImportTarget;
  field: TargetField;
  source: ImportFieldSource;
  relation: boolean;
  target: string | undefined;
  fromConstant: boolean;
  kinds: readonly { value: string; label: MessageDescriptor }[] | undefined;
  onChange: (s: ImportFieldSource) => void;
  set: SetSource;
}) {
  const t = useT();
  const label = useLabel();
  return (
    <>
      {relation && target !== "media" ? (
        <Field label={t(IM.match)}>
          {/* A session's activities are found by key unless told otherwise: a file of films
                is imported before the file of its screenings. */}
          <Select
            value={source.match ?? (target === "activity" ? "key" : "name")}
            onChange={(e) =>
              set({
                match: e.target.value as NonNullable<ImportFieldSource["match"]>,
              })
            }
            className="w-auto"
          >
            <option value="name">{t(IM.matchName)}</option>
            <option value="id">{t(IM.matchId)}</option>
            {target === "activity" ? <option value="key">{t(IM.matchKey)}</option> : null}
          </Select>
        </Field>
      ) : null}
      {field.name === "participants" && importTarget === "sessions" ? (
        <Field label={t(IM.billing)}>
          <Select
            value={source.billing ?? "headliner"}
            onChange={(e) =>
              set({ billing: e.target.value as NonNullable<ImportFieldSource["billing"]> })
            }
            className="w-auto"
          >
            {(BILLING.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {label(o.label)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {field.name === "participants" && importTarget === "activities" ? (
        <Field label={t(IM.role)}>
          <Input
            value={source.role ?? ""}
            className="w-36 font-mono"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => set({ role: e.target.value })}
          />
        </Field>
      ) : null}
      {field.type === "tags" ? (
        <Field label={t(IM.tagGroup)}>
          <Input
            value={source.kind ?? ""}
            className="w-36 font-mono"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange({ ...source, kind: e.target.value })}
          />
        </Field>
      ) : null}
      {relation && (field.many || field.type === "tags") && !fromConstant ? (
        <Field label={t(IM.separator)}>
          <Input
            value={source.separator ?? ""}
            className="w-16 text-center font-mono"
            maxLength={10}
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => set({ separator: e.target.value })}
          />
        </Field>
      ) : null}
      {relation && target && NAMED.has(target) && source.match !== "id" ? (
        <label className="flex h-9 items-center gap-2 text-sm">
          <Checkbox
            checked={source.create ?? false}
            onChange={(e) => set({ create: e.target.checked || undefined })}
          />
          {t(IM.create)}
        </label>
      ) : null}
      {relation && source.create && kinds?.length ? (
        <Field label={t(IM.kind)}>
          <Select
            value={source.kind ?? ""}
            onChange={(e) => set({ kind: e.target.value })}
            className="w-auto"
          >
            <option value="" />
            {kinds.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </>
  );
}

/** The kind and the label of a link, the label of a detail. */
function LinkFields({
  field,
  source,
  set,
}: {
  field: TargetField;
  source: ImportFieldSource;
  set: SetSource;
}) {
  const t = useT();
  return (
    <>
      {field.type === "links" ? (
        <Field label={t(IM.linkKind)}>
          <Select
            value={source.linkKind ?? "website"}
            onChange={(e) =>
              set({ linkKind: e.target.value as NonNullable<ImportFieldSource["linkKind"]> })
            }
            className="w-auto"
          >
            {(Object.keys(IM.linkKinds) as (keyof typeof IM.linkKinds)[]).map((k) => (
              <option key={k} value={k}>
                {t(IM.linkKinds[k])}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {field.type === "links" || field.type === "details" ? (
        <Field label={t(IM.label)}>
          <Input
            value={source.label ?? ""}
            className="w-36"
            onChange={(e) => set({ label: e.target.value })}
          />
        </Field>
      ) : null}
    </>
  );
}
