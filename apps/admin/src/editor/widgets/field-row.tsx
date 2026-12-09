/**
 * One field of a block's form in the page editor: the generated form's row, edited in the content
 * locale, and outside the default locale the default locale's text under it as the source, with a
 * mark when the translation is missing, or outdated (its source changed since it was translated,
 * as the translation view says, with a link there to confirm or redo it).
 * Nested values (a card's heading, a link's label) use the same row, so they are translated in
 * place, each under its own path (`translation-path.tsx`).
 */
import { msg } from "@openodeon/i18n";
import { Badge } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { isEmpty } from "../../forms/patch.ts";
import { FieldRow } from "../../forms/schema-form.tsx";
import type { FieldError } from "../../forms/validate.ts";
import type { Widget } from "../../forms/widget.ts";
import { holdsTranslatable, leafEditable, useEditorField } from "./context.ts";
import { PathPart, useOutdated } from "./translation-path.tsx";

export const FR = {
  source: msg("admin.site.editor.field.source", "{language}:"),
  sourceEmpty: msg("admin.site.editor.field.source_empty", "Not written yet."),
  missing: msg("admin.site.editor.field.missing", "To translate"),
  missingLong: msg("admin.site.editor.field.missing_long", "Not translated into {language} yet"),
  outdated: msg("admin.site.editor.field.outdated", "Outdated"),
  outdatedLong: msg(
    "admin.site.editor.field.outdated_long",
    "The {source} text changed after this was translated. Review it in the translation view.",
  ),
};

/** The text of a translatable value in one locale, as a line. */
function textOf(value: unknown, locale: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const v = (value as Record<string, unknown>)[locale];
  return typeof v === "string" ? v : "";
}

export function EditorFieldRow({
  field,
  value,
  onChange,
  error,
  disabled = false,
  widget,
}: {
  field: FieldDesc;
  value: unknown;
  onChange: (value: unknown) => void;
  error?: FieldError | undefined;
  /** What the form above says; the role and the locale are applied here. */
  disabled?: boolean;
  widget?: Widget;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEditorField();
  const editable = leafEditable(ctx, holdsTranslatable(field), disabled) && !field.readOnly;
  const other = field.translatable && ctx.locale !== ctx.defaultLocale;
  const source = other ? textOf(value, ctx.defaultLocale) : "";
  const missing = other && !isEmpty(source) && isEmpty(textOf(value, ctx.locale));
  const outdatedAt = useOutdated(field.name);
  const outdated = other && !missing && outdatedAt;
  return (
    <div className="flex flex-col gap-1" data-field={field.name}>
      <PathPart part={field.name}>
        <FieldRow
          field={field}
          value={value}
          onChange={onChange}
          error={error}
          locales={[...ctx.locales]}
          locale={ctx.locale}
          disabled={!editable}
          {...(widget ? { widget } : {})}
        />
      </PathPart>
      {other ? (
        <div className="flex flex-wrap items-start gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {missing ? (
            <Badge
              tone="warning"
              title={t(FR.missingLong, { language: languageName(ctx.locale, ui) })}
            >
              {t(FR.missing)}
            </Badge>
          ) : null}
          {outdated ? (
            <Link
              to={outdated.to}
              search={outdated.search as never}
              className="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`${t(FR.outdated)}. ${t(FR.outdatedLong, { source: languageName(ctx.defaultLocale, ui) })}`}
              title={t(FR.outdatedLong, { source: languageName(ctx.defaultLocale, ui) })}
              data-outdated={field.name}
            >
              <Badge tone="warning" className="hover:underline">
                {t(FR.outdated)}
              </Badge>
            </Link>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              {t(FR.source, { language: languageName(ctx.defaultLocale, ui) })}
            </span>{" "}
            {source ? (
              <span lang={ctx.defaultLocale} className="line-clamp-3 break-words">
                {source}
              </span>
            ) : (
              <span>{t(FR.sourceEmpty)}</span>
            )}
          </span>
        </div>
      ) : null}
    </div>
  );
}
