/**
 * The page's settings in the inspector: title, slug, SEO fields,
 * `noindex`, and whether the page is part of the next publish, from a time on. Edits go to the
 * draft as `pages.update`. A slug the server refuses (reserved, taken by another page, a language
 * tag) shows under the slug.
 */
import { msg } from "@openodeon/i18n";
import { Page } from "@openodeon/schema";
import { Badge, Button, Field, Switch, useFieldControl } from "@openodeon/ui";
import { House } from "lucide-react";
import { useEffect, useMemo, useState, type ComponentProps, type RefObject } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { describeEntity, type FieldDesc } from "../../forms/describe.ts";
import { validateEntity, type FieldError } from "../../forms/validate.ts";
import { useFormat } from "../../i18n/format.ts";
import { codeMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useNow } from "../../shell/now.ts";
import { pageKey, useDraftActions, usePageDraft, useSaveState } from "../draft/context.tsx";
import { PUBLISHING_SECTION } from "../publish/paths.ts";
import { useSetHomePage, useSiteOrNull } from "./site-doc.ts";
import { useEditorField, type EditAccess } from "../../editor/widgets/context.ts";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { SECTION_TITLE } from "../../editor/inspector.tsx";

export const PS = {
  title: msg("admin.site.editor.page.title", "Page settings"),
  publishing: msg("admin.site.editor.page.publishing", "Publishing"),
  inNext: msg("admin.site.editor.page.in_next", "Part of the next publish"),
  inNextHelp: msg(
    "admin.site.editor.page.in_next_help",
    "Publishing the site puts the pages that have this on line. Turning it on publishes nothing by itself.",
  ),
  leftOut: msg("admin.site.editor.page.left_out", "Left out of the next publish."),
  next: msg("admin.site.editor.page.next", "Goes on line with the next publish."),
  scheduled: msg(
    "admin.site.editor.page.scheduled",
    "Left out of publishes until {when}, then part of the first publish after it.",
  ),
  home: msg("admin.site.editor.page.home", "Home page"),
  homeHelp: msg("admin.site.editor.page.home_help", "The site's address shows this page."),
  makeHome: msg("admin.site.editor.page.make_home", "Make this the home page"),
  seo: msg("admin.site.editor.page.seo", "Search engines and sharing"),
  slugError: msg("admin.site.editor.page.slug_error", "Not saved: {reason}"),
};

const SLUG_CODES = new Set([
  "slug_reserved",
  "slug_taken",
  "locale_conflicts_with_slug",
  "invalid_slug",
]);
const MAIN = ["title", "slug"];
const SEO = ["seoTitle", "seoDescription", "seoImageId", "noindex"];

export function PageSettings({
  pageId,
  access,
  headingRef,
}: {
  pageId: string;
  access: EditAccess;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useT();
  const f = useFormat();
  const ectx = useEventCtx();
  const ctx = useEditorField();
  const page = usePageDraft(pageId);
  const site = useSiteOrNull();
  const actions = useDraftActions();
  const setHome = useSetHomePage(ectx.event.id);
  const save = useSaveState();
  const now = useNow();
  const fields = useMemo(() => describeEntity(Page.schema), []);
  const byName = new Map(fields.map((x) => [x.name, x]));
  const [invalid, setInvalid] = useState<Record<string, { value: unknown; error: FieldError }>>({});
  useEffect(() => setInvalid({}), [pageId, ctx.locale]);
  if (!page) return null;
  const edit = access === "edit";
  const serverError =
    save.error && save.error.key === pageKey(pageId) && SLUG_CODES.has(save.error.code)
      ? save.error.code
      : null;

  const change = (field: FieldDesc, value: unknown) => {
    const doc = { ...page, [field.name]: value };
    if (value === undefined) delete doc[field.name];
    const error = validateEntity(Page.schema, "Page", fields, doc)[field.name];
    if (error) return setInvalid((s) => ({ ...s, [field.name]: { value, error } }));
    setInvalid((s) => {
      const { [field.name]: _gone, ...rest } = s;
      return rest;
    });
    actions.updatePage(pageId, { [field.name]: value ?? null });
  };
  const row = (name: string) => {
    const field = byName.get(name);
    if (!field) return null;
    const error =
      invalid[name]?.error ??
      (name === "slug" && serverError
        ? { message: PS.slugError, values: { reason: codeMessage(t, serverError) } }
        : undefined);
    return (
      <EditorFieldRow
        key={name}
        field={field}
        value={name in invalid ? invalid[name]!.value : page[name]}
        error={error}
        disabled={!edit && !field.translatable}
        onChange={(v) => change(field, v)}
      />
    );
  };

  const published = page.status === "published";
  const at = typeof page.publishedAt === "string" ? page.publishedAt : null;
  const scheduled = published && at && Date.parse(at) > now;
  const isHome = site?.homePageId === pageId;
  const publishedAt = byName.get("publishedAt");

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-2">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 flex-1 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t(PS.title)}
        </h2>
        {isHome ? (
          <Badge tone="primary">
            <House aria-hidden="true" />
            {t(PS.home)}
          </Badge>
        ) : null}
      </div>
      <div className="flex flex-col gap-5">{MAIN.map(row)}</div>
      <section
        className="flex flex-col gap-4 border-t pt-4"
        aria-labelledby="page-publishing-title"
        id={PUBLISHING_SECTION}
      >
        <h3 id="page-publishing-title" className={SECTION_TITLE}>
          {t(PS.publishing)}
        </h3>
        <Field inline label={t(PS.inNext)} help={t(PS.inNextHelp)}>
          <FieldSwitch
            checked={published}
            disabled={!edit}
            onCheckedChange={(on) =>
              actions.updatePage(pageId, { status: on ? "published" : "draft" })
            }
          />
        </Field>
        {publishedAt ? row("publishedAt") : null}
        <p className="text-xs text-muted-foreground" role="note">
          {!published
            ? t(PS.leftOut)
            : scheduled
              ? t(PS.scheduled, { when: f.dateTime(at!, ectx.timeZone) })
              : t(PS.next)}
        </p>
        {!isHome && edit ? (
          <div className="flex flex-col gap-1">
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => void setHome(pageId, { [ectx.defaultLocale]: ectx.event.slug })}
            >
              <House aria-hidden="true" />
              {t(PS.makeHome)}
            </Button>
            <span className="text-xs text-muted-foreground">{t(PS.homeHelp)}</span>
          </div>
        ) : null}
      </section>
      <section className="flex flex-col gap-5 border-t pt-4" aria-labelledby="page-seo">
        <h3 id="page-seo" className={SECTION_TITLE}>
          {t(PS.seo)}
        </h3>
        {SEO.map(row)}
      </section>
    </div>
  );
}

/** The switch of a `Field`: named by its label, described by its help. */
function FieldSwitch(props: ComponentProps<typeof Switch>) {
  const control = useFieldControl();
  return <Switch id={control.id} aria-describedby={control["aria-describedby"]} {...props} />;
}
