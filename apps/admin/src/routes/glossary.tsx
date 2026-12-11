/**
 * The organization's glossary: terms to keep as they are or to translate a fixed way in
 * each language, with a note for translators, and a tester that shows which terms a text contains.
 * Terms match in any language, case-insensitively, at word edges.
 */
import { msg } from "@openodeon/i18n";
import { F } from "../forms/schema-form.tsx";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Table,
  TBody,
  Td,
  Textarea,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookMarked, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { glossaryQuery, translationKeys } from "../translations/queries.ts";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import {
  FilterBar,
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";

type Term = Awaited<ReturnType<typeof api.glossary.get>>;
type Match = Awaited<ReturnType<typeof api.glossary.match>>["items"][number];

const GL = {
  title: msg("admin.glossary.title", "Glossary"),
  intro: msg(
    "admin.glossary.intro",
    "Names and terms to keep as they are or to translate a fixed way, shared by all the organization's events. Translators and AI agents see them next to the texts that contain them.",
  ),
  add: msg("admin.glossary.add", "New term"),
  edit: msg("admin.glossary.edit", "Edit “{term}”"),
  term: msg("admin.glossary.term", "Term"),
  termHelp: msg(
    "admin.glossary.term_help",
    "Found in texts of any language, whatever the case, as a whole word.",
  ),
  keep: msg("admin.glossary.keep", "Keep as it is in"),
  translations: msg("admin.glossary.translations", "Fixed translations"),
  translationIn: msg("admin.glossary.translation_in", "In {language}"),
  note: msg("admin.glossary.note", "Note for translators"),
  save: msg("admin.editor.save", "Save"),
  create: msg("admin.editor.create", "Create"),
  cancel: msg("admin.status.cancel", "Cancel"),
  saved: msg("admin.editor.saved", "Saved."),
  delete: msg("admin.status.delete", "Delete"),
  deleteTitle: msg("admin.glossary.delete.title", "Delete “{term}” from the glossary?"),
  deleteBody: msg(
    "admin.glossary.delete.body",
    "Translators no longer see its rule. Texts are not changed.",
  ),
  deleted: msg("admin.status.done.delete", "Deleted."),
  none: msg("admin.glossary.none", "No term yet."),
  noMatch: msg("admin.glossary.no_match", "No term matches."),
  search: msg("admin.glossary.search", "Search the glossary"),
  rule: msg("admin.glossary.rule", "Rule"),
  keepIn: msg("admin.glossary.keep_in", "Kept in {languages}"),
  readOnly: msg("admin.glossary.read_only", "Your role can see the glossary but not change it."),
  tester: msg("admin.glossary.tester", "Try a text"),
  testerHelp: msg(
    "admin.glossary.tester_help",
    "Paste a text to see which terms it contains and their rule in a language.",
  ),
  text: msg("admin.glossary.text", "Text"),
  forLanguage: msg("admin.glossary.for_language", "Rules for"),
  test: msg("admin.glossary.test", "Find terms"),
  found: msg(
    "admin.glossary.found",
    "{count, plural, =0 {No term found.} one {# term found:} other {# terms found:}}",
  ),
  ruleKeep: msg("admin.translations.glossary.keep", "Keep “{term}” as it is"),
  ruleTranslate: msg(
    "admin.translations.glossary.translate",
    "Translate “{term}” as “{translation}”",
  ),
  ruleNone: msg("admin.translations.glossary.none", "“{term}”: no rule for this language"),
};

function ruleOf(t: ReturnType<typeof useT>, m: Match) {
  if (m.rule === "keep") return t(GL.ruleKeep, { term: m.term });
  if (m.rule === "translate")
    return t(GL.ruleTranslate, { term: m.term, translation: m.translation ?? "" });
  return t(GL.ruleNone, { term: m.term });
}

export function GlossaryPage() {
  const t = useT();
  const f = useFormat();
  const qc = useQueryClient();
  const { locale: ui } = useI18n();
  const { org, can } = useOrg();
  useDocumentTitle(t(GL.title));
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Term | "new" | null>(null);
  const [deleting, setDeleting] = useState<Term | null>(null);
  const writable = can("translations:write");
  const key = translationKeys.glossary(org.id);
  const q = useQuery(glossaryQuery(org.id));
  const shown = useMemo(() => {
    const n = query.trim().toLocaleLowerCase();
    const all = [...(q.data ?? [])].sort((a, b) => a.term.localeCompare(b.term, ui));
    if (!n) return all;
    return all.filter((x) =>
      [x.term, x.note ?? "", ...Object.values(x.translations)]
        .join(" ")
        .toLocaleLowerCase()
        .includes(n),
    );
  }, [q.data, query, ui]);
  const remove = useWrite({
    run: (term: Term) => api.glossary.delete(term.id),
    done: t(GL.deleted),
    invalidates: [key],
  });
  return (
    <>
      <PageHeader
        title={t(GL.title)}
        primaryAction={
          writable ? (
            <PrimaryActionButton onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" />
              <span>{t(GL.add)}</span>
            </PrimaryActionButton>
          ) : null
        }
      />
      {!writable ? (
        <Alert tone="info" className="mb-4">
          {t(GL.readOnly)}
        </Alert>
      ) : null}
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
        <section className="flex min-w-0 flex-col gap-3">
          <FilterBar bleed={false}>
            <label className="relative block max-w-sm">
              <span className="sr-only">{t(GL.search)}</span>
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(GL.search)}
                className="ps-8"
              />
            </label>
          </FilterBar>
          {q.isLoading ? (
            <Loading shape="table" />
          ) : q.error ? (
            <LoadError error={q.error} retry={() => void q.refetch()} />
          ) : !q.data?.length ? (
            <EmptyState icon={<BookMarked />} title={t(GL.none)} description={t(GL.intro)} />
          ) : !shown.length ? (
            <p className="text-sm text-muted-foreground">{t(GL.noMatch)}</p>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>{t(GL.term)}</Th>
                  <Th>{t(GL.rule)}</Th>
                  {writable ? <Th className="w-24" /> : null}
                </Tr>
              </THead>
              <TBody>
                {shown.map((x) => (
                  <Tr key={x.id} data-testid="glossary-term">
                    <Td className="font-medium">
                      <bdi>{x.term}</bdi>
                      {x.note ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {x.note}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="text-sm">
                      <span className="flex flex-wrap gap-1">
                        {x.keepLocales.length ? (
                          <Badge tone="info">
                            {t(GL.keepIn, {
                              languages: f.list(x.keepLocales.map((l) => languageName(l, ui))),
                            })}
                          </Badge>
                        ) : null}
                        {Object.entries(x.translations).map(([l, v]) => (
                          <Badge key={l} tone="neutral">
                            <span className="font-mono uppercase">{l}</span>
                            <bdi lang={l}>{v}</bdi>
                          </Badge>
                        ))}
                      </span>
                    </Td>
                    {writable ? (
                      <Td>
                        <span className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setEditing(x)}
                            aria-label={t(GL.edit, { term: x.term })}
                          >
                            <Pencil aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-destructive"
                            onClick={() => setDeleting(x)}
                            aria-label={`${t(GL.delete)}: ${x.term}`}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </span>
                      </Td>
                    ) : null}
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </section>
        <Tester />
      </div>
      {editing ? (
        <TermDialog
          term={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => void qc.invalidateQueries({ queryKey: key })}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t(GL.deleteTitle, { term: deleting?.term ?? "" })}
        description={t(GL.deleteBody)}
        confirmLabel={t(GL.delete)}
        cancelLabel={t(GL.cancel)}
        destructive
        onConfirm={() => (deleting ? remove.attempt(deleting) : undefined)}
      />
    </>
  );
}

function TermDialog({
  term,
  onClose,
  onSaved,
}: {
  term: Term | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const locales = [
    ...new Set([
      ...ctx.locales,
      ...(term?.keepLocales ?? []),
      ...Object.keys(term?.translations ?? {}),
    ]),
  ];
  const [text, setText] = useState(term?.term ?? "");
  const [keep, setKeep] = useState<string[]>(term?.keepLocales ?? []);
  const [translations, setTranslations] = useState<Record<string, string>>(
    term?.translations ?? {},
  );
  const [note, setNote] = useState(term?.note ?? "");
  const save = useWrite({
    run: () => {
      const body = {
        term: text.trim(),
        keepLocales: keep,
        translations: Object.fromEntries(
          Object.entries(translations).filter(([l, v]) => v.trim() && !keep.includes(l)),
        ),
        note: note.trim() || null,
      };
      return term ? api.glossary.update(term.id, body) : api.glossary.create(body);
    },
    done: t(GL.saved),
    after: () => {
      onSaved();
      onClose();
    },
    failure: "inline",
  });
  const error = save.error ? errorMessage(t, save.error) : undefined;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={term ? t(GL.edit, { term: term.term }) : t(GL.add)}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t(GL.term)} help={t(GL.termHelp)} error={error} requiredLabel={t(F.required)}>
          <Input
            value={text}
            required
            autoFocus={!term}
            maxLength={200}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <Field group label={t(GL.keep)}>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {locales.map((l) => (
              <label key={l} className="inline-flex items-center gap-2 text-sm">
                <Checkbox
                  checked={keep.includes(l)}
                  onChange={(e) =>
                    setKeep((k) => (e.target.checked ? [...k, l] : k.filter((x) => x !== l)))
                  }
                />
                {languageName(l, ui)}
              </label>
            ))}
          </div>
        </Field>
        <Field group label={t(GL.translations)}>
          <div className="grid gap-3 sm:grid-cols-2">
            {locales
              .filter((l) => !keep.includes(l))
              .map((l) => (
                <Field key={l} label={t(GL.translationIn, { language: languageName(l, ui) })}>
                  <Input
                    lang={l}
                    value={translations[l] ?? ""}
                    onChange={(e) => setTranslations((x) => ({ ...x, [l]: e.target.value }))}
                  />
                </Field>
              ))}
          </div>
        </Field>
        <Field label={t(GL.note)}>
          <Textarea
            rows={2}
            className="min-h-16"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            {t(GL.cancel)}
          </Button>
          <Button
            type="submit"
            disabled={save.isPending || !text.trim()}
            aria-busy={save.isPending}
          >
            {term ? t(GL.save) : t(GL.create)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Which terms a pasted text contains, and their rule in a language. */
function Tester() {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const [text, setText] = useState("");
  const [locale, setLocale] = useState(
    ctx.locales.find((l) => l !== ctx.defaultLocale) ?? ctx.defaultLocale,
  );
  const run = useWrite({ run: () => api.glossary.match({ text, locale }), failure: "inline" });
  return (
    <section
      aria-labelledby="glossary-tester"
      className="flex h-fit flex-col gap-4 rounded-lg border bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="glossary-tester" className="font-semibold">
          {t(GL.tester)}
        </h2>
        <p className="text-sm text-muted-foreground">{t(GL.testerHelp)}</p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !run.isPending) run.mutate();
        }}
      >
        <Field label={t(GL.text)}>
          <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field label={t(GL.forLanguage)}>
            <Select
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              className="w-auto min-w-40"
            >
              {ctx.locales.map((l) => (
                <option key={l} value={l}>
                  {languageName(l, ui)}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            type="submit"
            variant="secondary"
            disabled={!text.trim() || run.isPending}
            aria-busy={run.isPending}
          >
            {t(GL.test)}
          </Button>
        </div>
      </form>
      {run.error ? <Alert tone="danger">{errorMessage(t, run.error)}</Alert> : null}
      {run.data ? (
        <div role="status" className="flex flex-col gap-1 text-sm" data-testid="glossary-matches">
          <p className="font-medium">{t(GL.found, { count: run.data.items.length })}</p>
          <ul className="flex flex-col gap-1">
            {run.data.items.map((m) => (
              <li key={m.id}>
                {ruleOf(t, m)}
                {m.note ? <span className="text-muted-foreground"> · {m.note}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
