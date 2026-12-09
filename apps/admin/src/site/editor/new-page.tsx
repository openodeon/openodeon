/**
 * The new page dialog: a title and a slug in the default locale, and a starting point, either an
 * empty page or a few blocks made from the block definitions' defaults. The page is created through
 * `pages.create` at the end of the list, handed to the draft store, and opened. It is part of the
 * next publish while the site has never been published, and left out of it on a site that is live.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { StoredBlock } from "@openodeon/schema";
import { Alert, Button, Dialog, Field, Input, cn, useFieldControl } from "@openodeon/ui";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api, errorCode } from "../../api/client.ts";
import { useEventCtx } from "../../content/context.tsx";
import { slugify } from "../../forms/patch.ts";
import { codeMessage, errorMessage } from "../../i18n/errors.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useDraftStore, usePagesDraft } from "../draft/context.tsx";
import type { PageDoc } from "../draft/edits.ts";
import { newBlockOf, type Starter } from "../../editor/catalog.ts";
import { useStarter } from "../../editor/picker.tsx";
import { useSetHomePage } from "./site-doc.ts";

export const NP = {
  open: msg("admin.site.editor.new.open", "New page"),
  title: msg("admin.site.editor.new.title", "New page"),
  pageTitle: msg("admin.site.editor.new.page_title", "Title"),
  slug: msg("admin.site.editor.new.slug", "Address"),
  slugHelp: msg(
    "admin.site.editor.new.slug_help",
    "The page's address in {language}: lowercase letters, digits and dashes. Other languages are set in the page settings.",
  ),
  start: msg("admin.site.editor.new.start", "Start from"),
  create: msg("admin.site.editor.new.create", "Create the page"),
  cancel: msg("admin.site.editor.new.cancel", "Cancel"),
  required: msg("admin.site.editor.new.required", "Fill in this field."),
  badSlug: msg(
    "admin.site.editor.new.bad_slug",
    "Use lowercase letters, digits and dashes, like getting-there.",
  ),
};

export interface Template {
  id: string;
  label: MessageDescriptor;
  description: MessageDescriptor;
  blocks: (starter: Starter) => StoredBlock[];
}

/** Starting points: an empty page, or a few blocks from the definitions' defaults. */
export const TEMPLATES: readonly Template[] = [
  {
    id: "blank",
    label: msg("admin.site.editor.template.blank", "Empty page"),
    description: msg("admin.site.editor.template.blank_help", "No blocks: add your own."),
    blocks: () => [],
  },
  {
    id: "welcome",
    label: msg("admin.site.editor.template.welcome", "Welcome"),
    description: msg(
      "admin.site.editor.template.welcome_help",
      "A hero, a text and a row of buttons.",
    ),
    blocks: (s) => [
      newBlockOf("hero@1", "image", {}, s),
      newBlockOf("richText@1", "prose", {}, s),
      newBlockOf("linkList@1", "buttons", {}, s),
    ],
  },
  {
    id: "program",
    label: msg("admin.site.editor.template.program", "Program"),
    description: msg(
      "admin.site.editor.template.program_help",
      "A heading, the lineup and the schedule by day.",
    ),
    blocks: (s) => [
      newBlockOf("hero@1", "minimal", {}, s),
      newBlockOf("lineup@1", "grid", {}, s),
      newBlockOf("schedule@1", "list", {}, s),
    ],
  },
  {
    id: "info",
    label: msg("admin.site.editor.template.info", "Practical information"),
    description: msg(
      "admin.site.editor.template.info_help",
      "A text, the questions and answers, and the places.",
    ),
    blocks: (s) => [
      newBlockOf("richText@1", "prose", {}, s),
      newBlockOf("faq@1", "accordion", {}, s),
      newBlockOf("places@1", "list", {}, s),
    ],
  },
];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_CODES = new Set([
  "slug_taken",
  "slug_reserved",
  "locale_conflicts_with_slug",
  "invalid_slug",
]);

/** The next position after every page. */
export function nextPosition(pages: readonly PageDoc[]): number {
  return pages.reduce((m, p) => Math.max(m, Number(p.position) || 0), -1) + 1;
}

export function NewPageDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" title={t(NP.title)}>
      {open ? <NewPageForm onCancel={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function NewPageForm({ onCancel }: { onCancel(): void }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const store = useDraftStore();
  const pages = usePagesDraft();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as Record<string, string>;
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [template, setTemplate] = useState("blank");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ title?: string; slug?: string; form?: string }>({});
  const setHome = useSetHomePage(ctx.event.id);
  const dl = ctx.defaultLocale;
  // The template's texts in the page's language; a button it needs leads to the home page, or to
  // the first page while the site has none.
  const home = store.site()?.homePageId;
  const starter = useStarter(typeof home === "string" ? home : pages[0]?.id, dl);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!title.trim()) next.title = t(NP.required);
    if (!slug) next.slug = t(NP.required);
    else if (!SLUG.test(slug)) next.slug = t(NP.badSlug);
    setErrors(next);
    if (next.title || next.slug) return;
    setBusy(true);
    try {
      const blocks = TEMPLATES.find((x) => x.id === template)?.blocks(starter) ?? [];
      const page = (await api.pages.create(
        {
          title: { [dl]: title.trim() },
          slug: { [dl]: slug },
          // Until the site's first publish a new page is part of it, so the first Publish is not
          // refused for a home page left out. On a site that is live, a page waits for its switch:
          // a publish made for something else must not put a half-written page on line.
          status: store.site()?.liveVersion ? "draft" : "published",
          position: nextPosition(pages),
          blocks,
        } as never,
        { event: ctx.event.id },
      )) as unknown as PageDoc;
      store.replace(page);
      // The first page of a site without a home page becomes it.
      if (!store.site()?.homePageId) await setHome(page.id, { [dl]: ctx.event.slug });
      await navigate({
        to: "/o/$org/e/$event/ed/$edition/site/pages/$page",
        params: { ...params, page: page.id } as never,
      });
    } catch (err) {
      const code = errorCode(err);
      setErrors(
        SLUG_CODES.has(code) ? { slug: codeMessage(t, code) } : { form: errorMessage(t, err) },
      );
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
      <Field label={t(NP.pageTitle)} error={errors.title}>
        <TitleInput
          value={title}
          lang={dl}
          onChange={(v) => {
            setTitle(v);
            if (!slugTouched) setSlug(slugify(v));
          }}
        />
      </Field>
      <Field
        label={t(NP.slug)}
        help={t(NP.slugHelp, { language: languageName(dl, ui) })}
        error={errors.slug}
      >
        <SlugInput
          value={slug}
          onChange={(v) => {
            setSlugTouched(true);
            setSlug(v);
          }}
        />
      </Field>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-medium">{t(NP.start)}</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {TEMPLATES.map((x) => (
            <label
              key={x.id}
              className={cn(
                "flex cursor-pointer flex-col gap-0.5 rounded-md border p-2.5 text-sm hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                template === x.id &&
                  "border-primary bg-accent text-accent-foreground hover:bg-accent",
              )}
            >
              <input
                type="radio"
                name="page-template"
                value={x.id}
                checked={template === x.id}
                onChange={() => setTemplate(x.id)}
                className="sr-only"
              />
              <span className="font-medium">{t(x.label)}</span>
              <span className="text-xs text-muted-foreground">{t(x.description)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {errors.form ? <Alert tone="danger">{errors.form}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={busy}>
          {t(NP.cancel)}
        </Button>
        <Button type="submit" disabled={busy} aria-busy={busy}>
          {t(NP.create)}
        </Button>
      </div>
    </form>
  );
}

// The inputs read their id and ARIA attributes from the Field around them.
function TitleInput({
  value,
  lang,
  onChange,
}: {
  value: string;
  lang: string;
  onChange(v: string): void;
}) {
  const control = useFieldControl();
  return (
    <Input
      {...control}
      lang={lang}
      autoFocus
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function SlugInput({ value, onChange }: { value: string; onChange(v: string): void }) {
  const control = useFieldControl();
  return (
    <Input
      {...control}
      autoCapitalize="off"
      autoComplete="off"
      spellCheck={false}
      className="max-w-md font-mono"
      value={value}
      onChange={(e) => onChange(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
    />
  );
}
