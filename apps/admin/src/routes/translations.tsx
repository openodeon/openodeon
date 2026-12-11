/**
 * The translation view: per event and target language, the progress per language and
 * kind of item, and the units to translate side by side with their source, field context, limits,
 * glossary terms and a markdown preview. Units save one by one or all at once through the bulk
 * write, whose result is shown per unit; an outdated unit can be marked as still correct. XLIFF 2.0
 * and CSV export and import for agencies, with a job's progress and report for large files.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type {
  TranslationImportReport,
  TranslationProgress,
  TranslationUnit,
  TranslationWriteResult,
} from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Card,
  cn,
  ConfirmDialog,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  FileDrop,
  Progress,
  Select,
  Spinner,
  Textarea,
  Tooltip,
  useToast,
  Skeleton,
} from "@openodeon/ui";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCheck, Download, Equal, FileUp, Languages, Save, X } from "lucide-react";
import { micromark } from "micromark";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ENTITY_TYPES } from "../audit/audit.tsx";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { useLatest } from "../shell/latest.ts";
import {
  translationImportQuery,
  translationKeys,
  translationProgressQuery,
  translationUnitsQuery,
} from "../translations/queries.ts";
import { byteLength, SHOW_COUNTER_AT } from "../forms/limits.ts";
import { codeMessage, errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { Segmented } from "../lists/segmented.tsx";
import { LeaveGuard, LG } from "../shell/leave-guard.tsx";
import {
  APP_UNIT_TYPE_NAMES,
  appUnitGroup,
  SITE_UNIT_TYPES,
  SiteUnitPath,
  siteEntityPath,
  useSiteDocs,
  useSiteEntityLabel,
  type SiteDocs,
} from "./translation-site.tsx";
import {
  FilterBar,
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";

export const TR = {
  title: msg("admin.translations.title", "Translations"),
  noLocales: msg(
    "admin.translations.no_locales",
    "This event has only one language. Add languages in the event settings to translate its content.",
  ),
  progress: msg("admin.translations.progress", "Progress"),
  percent: msg("admin.translations.percent", "{percent} up to date"),
  counts: msg(
    "admin.translations.counts",
    "{missing, plural, =0 {nothing missing} one {# missing} other {# missing}}, {outdated, plural, =0 {nothing outdated} one {# outdated} other {# outdated}}",
  ),
  byType: msg("admin.translations.by_type", "By kind of item"),
  language: msg("admin.translations.language", "Translate into"),
  into: msg("admin.translations.into", "Into {language}"),
  state: msg("admin.translations.state", "Show"),
  todo: msg("admin.translations.state.todo", "To do"),
  missing: msg("admin.translations.state.missing", "Missing"),
  outdated: msg("admin.translations.state.outdated", "Outdated"),
  current: msg("admin.translations.state.current", "Up to date"),
  all: msg("admin.translations.state.all", "All"),
  entityType: msg("admin.translations.entity_type", "Kind of item"),
  anyType: msg("admin.translations.any_type", "All kinds"),
  oneEntity: msg("admin.translations.one_entity", "One item only"),
  showAll: msg("admin.translations.show_all", "Show every item"),
  empty: msg("admin.translations.empty", "Nothing to show here."),
  emptyTodo: msg("admin.translations.empty_todo", "Everything is translated and up to date."),
  loadMore: msg("admin.list.load_more", "Load more"),
  source: msg("admin.translations.source", "Source ({language})"),
  target: msg("admin.translations.target", "Translation ({language})"),
  save: msg("admin.translations.save", "Save"),
  saveAll: msg(
    "admin.translations.save_all",
    "{count, plural, =0 {Save all} one {Save # change} other {Save # changes}}",
  ),
  confirm: msg("admin.translations.confirm", "Still correct"),
  confirmHelp: msg(
    "admin.translations.confirm_help",
    "The source changed, but this translation still says the same thing: mark it up to date.",
  ),
  same: msg("admin.translations.same", "Same as source"),
  sameHelp: msg(
    "admin.translations.same_help",
    "A name or a word that reads the same in this language: use the source text as the translation.",
  ),
  readOnly: msg(
    "admin.translations.read_only",
    "Your role can see translations but not change them.",
  ),
  keys: msg(
    "admin.translations.keys",
    "Ctrl+Enter (⌘+Enter on a Mac) saves a translation and moves to the next one; Alt+↓ and Alt+↑ move without saving.",
  ),
  link: msg("admin.translations.link", "Link {n}"),
  linkKey: msg("admin.translations.link_key", "Link {n}, its label · {kind}: {url}"),
  detailLabel: msg("admin.translations.detail_label", "Detail {n}, its label"),
  detailValue: msg("admin.translations.detail_value", "Detail {n}, its value"),
  listMismatch: msg(
    "admin.translations.list_mismatch",
    "The list has another number of items than the source: translate all of it, then save.",
  ),
  chars: msg("admin.form.chars", "{used}/{max}"),
  bytes: msg("admin.form.bytes", "{used} of {max}"),
  preview: msg("admin.form.markdown.preview", "Preview"),
  write: msg("admin.form.markdown.write", "Write"),
  previewEmpty: msg("admin.form.markdown.preview_empty", "Nothing to preview."),
  kinds: {
    text: msg("admin.translations.kind.text", "Text"),
    markdown: msg("admin.translations.kind.markdown", "Markdown"),
    slug: msg("admin.translations.kind.slug", "Address"),
  },
  glossary: msg("admin.translations.glossary", "Glossary"),
  keep: msg("admin.translations.glossary.keep", "Keep “{term}” as it is"),
  translateAs: msg(
    "admin.translations.glossary.translate",
    "Translate “{term}” as “{translation}”",
  ),
  noRule: msg("admin.translations.glossary.none", "“{term}”: no rule for this language"),
  results: {
    written: msg("admin.translations.result.written", "Saved."),
    unchanged: msg("admin.translations.result.unchanged", "No change."),
    confirmed: msg("admin.translations.result.confirmed", "Marked up to date."),
    skipped: msg("admin.translations.result.skipped", "Skipped: no translation."),
    outdated: msg(
      "admin.translations.result.outdated",
      "Not saved: the source changed meanwhile. Reload the list to see the new source.",
    ),
    failed: msg("admin.translations.result.failed", "Not saved: {reason}"),
  },
  short: {
    written: msg("admin.translations.short.written", "Saved"),
    unchanged: msg("admin.translations.short.unchanged", "No change"),
    confirmed: msg("admin.translations.short.confirmed", "Marked up to date"),
    skipped: msg("admin.translations.short.skipped", "No translation"),
    outdated: msg("admin.translations.short.outdated", "Source changed"),
    failed: msg("admin.translations.short.failed", "Not saved"),
  },
  savedCount: msg(
    "admin.translations.saved_count",
    "{written, plural, one {# saved} other {# saved}}, {failed, plural, one {# not saved} other {# not saved}}.",
  ),
  reload: msg("admin.translations.reload", "Reload the list"),
  exportTitle: msg("admin.translations.export", "Export"),
  exportFormat: msg("admin.translations.export.label", "For {language}"),
  exportXliffTodo: msg(
    "admin.translations.export.xliff_todo",
    "XLIFF 2.0, missing and outdated only",
  ),
  exportXliffAll: msg("admin.translations.export.xliff_all", "XLIFF 2.0, everything"),
  exportCsvTodo: msg("admin.translations.export.csv_todo", "CSV, missing and outdated only"),
  exportCsvAll: msg("admin.translations.export.csv_all", "CSV, everything"),
  importTitle: msg("admin.translations.import", "Import a file"),
  importHelp: msg(
    "admin.translations.import.help",
    "An XLIFF 2.0 or CSV file exported here and translated, for {language}. Units whose source changed since the export are not written.",
  ),
  importDrop: msg("admin.translations.import.drop", "Drop an XLIFF or CSV file here"),
  importPick: msg("admin.translations.import.pick", "Choose a file"),
  importRunning: msg("admin.translations.import.running", "Importing: {done} of {total} units"),
  importDone: msg("admin.translations.import.done", "Import finished"),
  importFailed: msg("admin.translations.import.failed", "The import stopped: {reason}"),
  reportTotal: msg(
    "admin.translations.report.total",
    "{count, plural, one {# unit in the file} other {# units in the file}}",
  ),
  reportNotWritten: msg("admin.translations.report.not_written", "Units not written"),
  close: msg("admin.ui.close", "Close"),
};

type State = TranslationUnit["state"];
type Filter = "todo" | State | "all";
const STATE_PARAM: Record<Filter, string | undefined> = {
  todo: "missing,outdated",
  missing: "missing",
  outdated: "outdated",
  current: "current",
  all: undefined,
};
const STATE_TONE = { missing: "danger", outdated: "warning", current: "success" } as const;
const STATE_LABEL: Record<State, MessageDescriptor> = {
  missing: TR.missing,
  outdated: TR.outdated,
  current: TR.current,
};

type Result = TranslationWriteResult["results"][number];

/** Glossary terms in a text, marked with their rule (case-insensitive, at word edges). */
function Highlighted({ text, unit }: { text: string; unit: TranslationUnit }) {
  const t = useT();
  const terms = unit.glossary.filter((g) => g.term.trim());
  if (!terms.length) return <>{text}</>;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}\\p{M}_])(${terms
      .map((g) => esc(g.term.normalize("NFC")))
      .sort((a, b) => b.length - a.length)
      .join("|")})(?![\\p{L}\\p{N}\\p{M}_])`,
    "giu",
  );
  const parts: ReactNode[] = [];
  let last = 0;
  const src = text.normalize("NFC");
  for (const m of src.matchAll(re)) {
    const g = terms.find((x) => x.term.toLocaleLowerCase() === m[0].toLocaleLowerCase());
    parts.push(src.slice(last, m.index));
    parts.push(
      <Tooltip key={m.index} content={g ? ruleText(t, g) : m[0]}>
        <mark
          tabIndex={0}
          data-rule={g?.rule}
          className="rounded-sm bg-warning-soft px-0.5 text-foreground underline decoration-warning decoration-dotted underline-offset-2"
        >
          {m[0]}
        </mark>
      </Tooltip>,
    );
    last = m.index + m[0].length;
  }
  parts.push(src.slice(last));
  return <>{parts}</>;
}

function ruleText(t: ReturnType<typeof useT>, g: TranslationUnit["glossary"][number]): string {
  if (g.rule === "keep") return t(TR.keep, { term: g.term });
  if (g.rule === "translate")
    return t(TR.translateAs, { term: g.term, translation: g.translation ?? "" });
  return t(TR.noRule, { term: g.term });
}

/** The name of an entity type, as the audit log names it, or the app's. */
function typeName(t: ReturnType<typeof useT>, type: string): string {
  const m = ENTITY_TYPES[type] ?? APP_UNIT_TYPE_NAMES[type];
  return m ? t(m) : type;
}

/** Where the website's units live, to name them by their path (`translation-site.tsx`). */
interface SiteContext {
  docs: SiteDocs;
  editionBase: string;
}

/** What a unit is: the entity, the field, and which link or detail of a list. */
function UnitContext({ unit, site }: { unit: TranslationUnit; site?: SiteContext }) {
  const t = useT();
  const c = unit.context;
  const field = c.fieldLabelId
    ? t(c.fieldLabelId)
    : (c.fieldTitle ?? unit.field.split(":").at(-1) ?? unit.field);
  const n = (unit.index ?? 0) + 1;
  let item: string | null = null;
  if (c.list === "links")
    item = c.link ? t(TR.linkKey, { n, kind: c.link.kind, url: c.link.url }) : t(TR.link, { n });
  if (c.list === "details")
    item = unit.key === "value" ? t(TR.detailValue, { n }) : t(TR.detailLabel, { n });
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {site && SITE_UNIT_TYPES.has(unit.entityType) ? (
        <SiteUnitPath unit={unit} docs={site.docs} editionBase={site.editionBase} field={field} />
      ) : (
        <span className="font-semibold text-foreground">{field}</span>
      )}
      {item ? <bdi className="break-all">{item}</bdi> : null}
      <Badge tone="neutral">{t(TR.kinds[c.kind])}</Badge>
    </span>
  );
}

function Counter({ unit, value }: { unit: TranslationUnit; value: string }) {
  const t = useT();
  const f = useFormat();
  const max = unit.context.maxLength;
  if (max) {
    const used = [...value].length;
    return (
      <span
        className={cn("tabular-nums", used > max && "font-semibold text-destructive")}
        aria-live={used > max ? "polite" : undefined}
      >
        {t(TR.chars, { used: f.number(used), max: f.number(max) })}
      </span>
    );
  }
  const used = byteLength(value);
  if (used / unit.context.maxBytes < SHOW_COUNTER_AT) return null;
  return (
    <span
      className={cn(
        "tabular-nums",
        used > unit.context.maxBytes && "font-semibold text-destructive",
      )}
    >
      {t(TR.bytes, { used: f.bytes(used), max: f.bytes(unit.context.maxBytes) })}
    </span>
  );
}

function ResultLine({ result }: { result: Result | undefined }) {
  const t = useT();
  if (!result) return null;
  const ok =
    result.result === "written" || result.result === "confirmed" || result.result === "unchanged";
  const text =
    result.result === "failed"
      ? t(TR.results.failed, { reason: codeMessage(t, result.code ?? "internal") })
      : t(TR.results[result.result]);
  return (
    <p
      role={ok ? "status" : "alert"}
      className={cn("text-xs font-medium", ok ? "text-success" : "text-destructive")}
      data-result={result.result}
    >
      {text}
    </p>
  );
}

interface UnitProps {
  unit: TranslationUnit;
  site: SiteContext;
  value: string;
  onChange: (v: string) => void;
  result: Result | undefined;
  canWrite: boolean;
  saving: boolean;
  onSave: (confirm?: boolean) => void;
  /** Writes the source text as the translation: a proper name, the same in every language. */
  onSame: () => void;
  onMove: (delta: number) => void;
  registerInput: (el: HTMLTextAreaElement | null) => void;
}

function UnitRow({
  unit,
  site,
  value,
  onChange,
  result,
  canWrite,
  saving,
  onSave,
  onSame,
  onMove,
  registerInput,
}: UnitProps) {
  const t = useT();
  const { locale: ui } = useI18n();
  const [preview, setPreview] = useState(false);
  const dirty = value !== (unit.target ?? "");
  const md = unit.context.kind === "markdown";
  const html = useMemo(
    () => (preview && md && value ? micromark(value) : ""),
    [preview, md, value],
  );
  const sourceHtml = useMemo(
    () => (md && preview ? micromark(unit.source) : ""),
    [md, preview, unit.source],
  );
  const id = `unit-${unit.id}`;
  return (
    <li
      className={cn(
        "grid gap-3 rounded-lg border bg-surface p-3 md:grid-cols-2",
        dirty && "border-primary/60",
      )}
      data-testid="unit"
      data-unit={unit.id}
      data-state={unit.state}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <UnitContext unit={unit} site={site} />
          <Badge tone={STATE_TONE[unit.state]} className="ms-auto">
            {t(STATE_LABEL[unit.state])}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(TR.source, { language: languageName(unit.sourceLocale, ui) })}
        </p>
        {md && preview ? (
          <div
            className="prose-admin rounded-md bg-muted/60 p-2 text-sm"
            lang={unit.sourceLocale}
            // micromark's output is safe by default (no HTML, no javascript: links).
            dangerouslySetInnerHTML={{ __html: sourceHtml }}
          />
        ) : (
          <p
            className="whitespace-pre-wrap break-words rounded-md bg-muted/60 p-2 text-sm"
            lang={unit.sourceLocale}
            dir="auto"
            data-testid="unit-source"
          >
            <Highlighted text={unit.source} unit={unit} />
          </p>
        )}
        {unit.glossary.length ? (
          <ul className="flex flex-col gap-0.5 text-xs" aria-label={t(TR.glossary)}>
            {unit.glossary.map((g) => (
              <li key={g.id} data-testid="glossary-hit">
                <span className="font-medium">{ruleText(t, g)}</span>
                {g.note ? <span className="text-muted-foreground"> · {g.note}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {unit.listMismatch ? <Alert tone="warning">{t(TR.listMismatch)}</Alert> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={id} className="text-xs text-muted-foreground">
            {t(TR.target, { language: languageName(unit.locale, ui) })}
          </label>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <Counter unit={unit} value={value} />
            {md ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2"
                aria-pressed={preview}
                onClick={() => setPreview((p) => !p)}
              >
                {preview ? t(TR.write) : t(TR.preview)}
              </Button>
            ) : null}
          </span>
        </div>
        {md && preview ? (
          html ? (
            <div
              className="prose-admin min-h-20 rounded-md border p-2 text-sm"
              lang={unit.locale}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <p className="min-h-20 rounded-md border p-2 text-sm text-muted-foreground">
              {t(TR.previewEmpty)}
            </p>
          )
        ) : (
          <Textarea
            id={id}
            ref={registerInput}
            value={value}
            readOnly={!canWrite}
            lang={unit.locale}
            dir="auto"
            rows={md || unit.source.length > 80 ? 4 : 2}
            className={cn(
              !(md || unit.source.length > 80) && "min-h-16",
              unit.context.kind === "slug" && "font-mono",
            )}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                if (canWrite && dirty) onSave();
                onMove(1);
              } else if (e.altKey && e.key === "ArrowDown") {
                e.preventDefault();
                onMove(1);
              } else if (e.altKey && e.key === "ArrowUp") {
                e.preventDefault();
                onMove(-1);
              }
            }}
          />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <ResultLine result={result} />
          {canWrite ? (
            <span className="ms-auto flex gap-2">
              {unit.state === "outdated" && !dirty && unit.target ? (
                <Tooltip content={t(TR.confirmHelp)}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => onSave(true)}
                  >
                    <CheckCheck aria-hidden="true" />
                    {t(TR.confirm)}
                  </Button>
                </Tooltip>
              ) : null}
              {/* A string of a list is written with its list: whole fields only. */}
              {!unit.target && !value && !unit.context.list ? (
                <Tooltip content={t(TR.sameHelp)}>
                  <Button size="sm" variant="outline" disabled={saving} onClick={onSame}>
                    <Equal aria-hidden="true" />
                    {t(TR.same)}
                  </Button>
                </Tooltip>
              ) : null}
              <Button size="sm" disabled={!dirty || saving} onClick={() => onSave()}>
                {t(TR.save)}
              </Button>
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

type UnitsData = InfiniteData<{ items: TranslationUnit[]; nextCursor: string | null }, string>;

export function TranslationsPage({
  entity: initialEntity,
  locale: initialLocale,
}: {
  entity?: string;
  /** The language to show first (a link from an "outdated" mark of the site editor). */
  locale?: string;
}) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const qc = useQueryClient();
  const { locale: ui } = useI18n();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  useDocumentTitle(t(TR.title));
  const targets = ctx.locales.filter((l) => l !== ctx.defaultLocale);
  const [locale, setLocale] = useState(
    initialLocale && targets.includes(initialLocale) ? initialLocale : (targets[0] ?? ""),
  );
  /** The language asked for while drafts of the current one are unsaved. */
  const [nextLocale, setNextLocale] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("todo");
  const [entityType, setEntityType] = useState("");
  const [entity, setEntity] = useState(initialEntity ?? "");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, Result>>({});
  const [saving, setSaving] = useState(false);
  const inputs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const canWrite = can("translations:write");

  const progress = useQuery({
    ...translationProgressQuery(org.id, ctx.event.id),
    enabled: targets.length > 0,
  });
  const unitsQuery = translationUnitsQuery(org.id, {
    eventId: ctx.event.id,
    locale,
    filter,
    state: STATE_PARAM[filter],
    entityType,
    entity,
  });
  const units = useInfiniteQuery({ ...unitsQuery, enabled: Boolean(locale) });
  // Drafts and results belong to a language.
  useEffect(() => {
    setDrafts({});
    setResults({});
  }, [locale]);
  const list = useMemo(() => units.data?.pages.flatMap((p) => p.items) ?? [], [units.data]);
  const siteDocs = useSiteDocs(list);
  const editionBase = `/o/${org.slug}/e/${ctx.event.slug}/ed/${ctx.edition?.id ?? ""}`;
  const site = useMemo(() => ({ docs: siteDocs, editionBase }), [siteDocs, editionBase]);
  const siteEntityLabel = useSiteEntityLabel();
  const valueOf = (u: TranslationUnit) => drafts[u.id] ?? u.target ?? "";
  const dirtyUnits = list.filter(
    (u) => drafts[u.id] !== undefined && drafts[u.id] !== (u.target ?? ""),
  );

  const hasDrafts = useLatest(dirtyUnits.length > 0);
  // Drafts belong to a language: switching with unsaved ones asks first.
  const chooseLocale = (l: string) => {
    if (l === locale) return;
    if (dirtyUnits.length) setNextLocale(l);
    else setLocale(l);
  };

  /** Writes units, shows each one's result, and updates the loaded list in place. */
  const write = async (items: { unit: TranslationUnit; target: string }[]) => {
    if (!items.length) return;
    setSaving(true);
    try {
      const r = await api.translations.updateUnits(
        {
          locale,
          units: items.map((x) => ({
            id: x.unit.id,
            target: x.target,
            sourceHash: x.unit.sourceHash,
          })),
        },
        { event: ctx.event.id },
      );
      setResults((s) => ({ ...s, ...Object.fromEntries(r.results.map((x) => [x.id, x])) }));
      const done = new Set(
        r.results
          .filter(
            (x) => x.result === "written" || x.result === "confirmed" || x.result === "unchanged",
          )
          .map((x) => x.id),
      );
      const written = new Map(items.map((x) => [x.unit.id, x.target]));
      qc.setQueryData<UnitsData>(unitsQuery.queryKey, (d) =>
        d
          ? {
              ...d,
              pages: d.pages.map((p) => ({
                ...p,
                items: p.items.map((u) =>
                  done.has(u.id)
                    ? { ...u, target: written.get(u.id) ?? u.target, state: "current" }
                    : u,
                ),
              })),
            }
          : d,
      );
      setDrafts((s) => {
        const n = { ...s };
        // A unit typed into while the save was in flight keeps its newer text.
        for (const id of done) if (n[id] === written.get(id)) delete n[id];
        return n;
      });
      if (items.length > 1) {
        const failed = r.results.length - done.size;
        toast({
          title: t(TR.savedCount, { written: done.size, failed }),
          tone: failed ? "danger" : "success",
        });
      }
      await qc.invalidateQueries({ queryKey: translationKeys.progress(org.id) });
    } catch (err) {
      toast({ title: errorMessage(t, err), tone: "danger" });
    } finally {
      setSaving(false);
    }
  };

  const move = (i: number, delta: number) => {
    const el = inputs.current[i + delta];
    el?.focus();
  };

  if (!targets.length)
    return (
      <>
        <PageHeader title={t(TR.title)} />
        <EmptyState icon={<Languages />} title={t(TR.noLocales)} />
      </>
    );
  const prog = progress.data?.locales.find((l) => l.locale === locale);
  const types = Object.keys(prog?.entityTypes ?? {});

  return (
    <>
      <LeaveGuard unsaved={() => hasDrafts.current} />
      <ConfirmDialog
        open={nextLocale !== null}
        onOpenChange={(o) => !o && setNextLocale(null)}
        title={t(LG.title)}
        description={t(LG.body)}
        confirmLabel={t(LG.discard)}
        cancelLabel={t(LG.stay)}
        destructive
        onConfirm={() => {
          if (nextLocale) setLocale(nextLocale);
          setNextLocale(null);
        }}
      />
      <PageHeader
        title={t(TR.title)}
        actions={
          <>
            <ExportMenu locale={locale} />
            {canWrite ? <ImportDialog locale={locale} onDone={() => void units.refetch()} /> : null}
          </>
        }
        primaryAction={
          canWrite ? (
            <PrimaryActionButton
              disabled={!dirtyUnits.length || saving}
              onClick={() => void write(dirtyUnits.map((u) => ({ unit: u, target: valueOf(u) })))}
            >
              <Save aria-hidden="true" />
              <span>{t(TR.saveAll, { count: dirtyUnits.length })}</span>
            </PrimaryActionButton>
          ) : null
        }
      />
      {progress.isLoading ? (
        <Loading className="mb-4">
          {/* A language's card, and the line that unfolds the kinds of item. */}
          <div className="flex flex-col gap-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <Skeleton className="h-[4.5rem] rounded-lg" />
            </div>
            <Skeleton className="h-9 rounded-lg" />
          </div>
        </Loading>
      ) : progress.error ? (
        <LoadError error={progress.error} retry={() => void progress.refetch()} />
      ) : (
        <ProgressCards progress={progress.data!} selected={locale} onSelect={chooseLocale} />
      )}

      <FilterBar className="mb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label={t(TR.language)}
            value={locale}
            onChange={(e) => chooseLocale(e.target.value)}
            className="w-auto max-w-44 truncate"
          >
            {targets.map((l) => (
              <option key={l} value={l}>
                {t(TR.into, { language: languageName(l, ui) })}
              </option>
            ))}
          </Select>
          <Segmented
            label={t(TR.state)}
            value={filter}
            onChange={setFilter}
            options={(["todo", "missing", "outdated", "current", "all"] as const).map((s) => ({
              value: s,
              label: t(TR[s]),
            }))}
          />
          <Select
            aria-label={t(TR.entityType)}
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="w-auto max-w-44 truncate"
          >
            <option value="">{t(TR.anyType)}</option>
            {types.map((k) => (
              <option key={k} value={k}>
                {typeName(t, k)}
              </option>
            ))}
          </Select>
          {entity ? (
            <Button variant="outline" onClick={() => setEntity("")}>
              <X aria-hidden="true" />
              {t(TR.showAll)}
            </Button>
          ) : null}
          <Button variant="ghost" className="ms-auto" onClick={() => void units.refetch()}>
            {t(TR.reload)}
          </Button>
        </div>
      </FilterBar>
      {canWrite ? (
        <p className="mb-3 text-xs text-muted-foreground">{t(TR.keys)}</p>
      ) : (
        <Alert tone="info" className="mb-3">
          {t(TR.readOnly)}
        </Alert>
      )}
      {units.isLoading ? (
        <Loading shape="rows" />
      ) : units.error ? (
        <LoadError error={units.error} retry={() => void units.refetch()} />
      ) : !list.length ? (
        <EmptyState
          icon={<CheckCheck />}
          title={filter === "todo" ? t(TR.emptyTodo) : t(TR.empty)}
        />
      ) : (
        <ol className="flex flex-col gap-3">
          {list.map((u, i) => {
            // The app document and its controls share the app's id: the type tells them apart.
            const prev = list[i - 1];
            const first = !prev || prev.entityId !== u.entityId || prev.entityType !== u.entityType;
            // The app's units, grouped by screen, navigation and name inside the app.
            const group = appUnitGroup(t, u, siteDocs, ctx.locales);
            const newGroup =
              group &&
              (first || appUnitGroup(t, list[i - 1]!, siteDocs, ctx.locales)?.key !== group.key);
            return (
              <Fragment key={u.id}>
                {first ? (
                  <li className="mt-2 flex flex-wrap items-baseline gap-2" aria-hidden="false">
                    <span className="text-xs uppercase tracking-wide text-muted-foreground">
                      {typeName(t, u.entityType)}
                    </span>
                    <Link
                      to={
                        SITE_UNIT_TYPES.has(u.entityType)
                          ? siteEntityPath(u.entityType, u.entityId, editionBase)
                          : `/o/${org.slug}/go/${u.entityType}/${u.entityId}`
                      }
                      className="font-semibold text-foreground underline-offset-4 hover:underline"
                    >
                      <bdi>
                        {siteEntityLabel(u) ?? u.context.entityLabel ?? u.entityId.slice(0, 8)}
                      </bdi>
                    </Link>
                    {!entity ? (
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0 text-xs"
                        onClick={() => setEntity(u.entityId)}
                      >
                        {t(TR.oneEntity)}
                      </Button>
                    ) : null}
                  </li>
                ) : null}
                {newGroup ? (
                  <li
                    className="mt-1 text-sm font-medium text-foreground"
                    data-unit-group={group.key}
                  >
                    <bdi>{group.label}</bdi>
                  </li>
                ) : null}
                <UnitRow
                  unit={u}
                  site={site}
                  value={valueOf(u)}
                  onChange={(v) => setDrafts((s) => ({ ...s, [u.id]: v }))}
                  result={results[u.id]}
                  canWrite={canWrite}
                  saving={saving}
                  onSave={(confirm) =>
                    void write([{ unit: u, target: confirm ? (u.target ?? "") : valueOf(u) }])
                  }
                  onSame={() => void write([{ unit: u, target: u.source }])}
                  onMove={(d) => move(i, d)}
                  registerInput={(el) => {
                    inputs.current[i] = el;
                  }}
                />
              </Fragment>
            );
          })}
        </ol>
      )}
      {units.hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => void units.fetchNextPage()}
          disabled={units.isFetchingNextPage}
        >
          {t(TR.loadMore)}
        </Button>
      ) : null}
      <span className="sr-only" role="status">
        {f.number(list.length)}
      </span>
    </>
  );
}

function ProgressCards({
  progress,
  selected,
  onSelect,
}: {
  progress: TranslationProgress;
  selected: string;
  onSelect: (l: string) => void;
}) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const sel = progress.locales.find((l) => l.locale === selected);
  return (
    <section aria-label={t(TR.progress)} className="mb-4 flex flex-col gap-3">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {progress.locales.map((l) => {
          const pct = l.counts.total ? l.counts.current / l.counts.total : 1;
          return (
            <li key={l.locale}>
              <button
                type="button"
                onClick={() => onSelect(l.locale)}
                aria-pressed={l.locale === selected}
                className="flex w-full flex-col gap-2 rounded-lg border bg-surface p-3 text-start hover:bg-muted/50 aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
                data-testid={`progress-${l.locale}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{languageName(l.locale, ui)}</span>
                  <span className="text-sm tabular-nums">
                    {t(TR.percent, { percent: f.percent(pct) })}
                  </span>
                </span>
                <Progress
                  value={l.counts.current}
                  max={Math.max(l.counts.total, 1)}
                  label={languageName(l.locale, ui)}
                />
                <span className="text-xs text-muted-foreground">
                  {t(TR.counts, { missing: l.counts.missing, outdated: l.counts.outdated })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {sel && Object.keys(sel.entityTypes).length ? (
        <details className="rounded-md border bg-surface p-3 text-sm">
          <summary className="cursor-pointer font-medium">{t(TR.byType)}</summary>
          <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {Object.entries(sel.entityTypes).map(([k, c]) => (
              <li key={k} className="flex items-baseline justify-between gap-2">
                <span>{typeName(t, k)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {f.percent(c.total ? c.current / c.total : 1)} ·{" "}
                  {t(TR.counts, { missing: c.missing, outdated: c.outdated })}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/** Downloads a locale as XLIFF 2.0 or CSV, everything or only what is left to do. */
function ExportMenu({ locale }: { locale: string }) {
  const t = useT();
  const toast = useToast();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const run = async (format: "xliff" | "csv", scope: "all" | "todo") => {
    try {
      const res = await api.translations.export({
        event: ctx.event.id,
        locale,
        format,
        scope,
        ...(format === "csv" ? { bom: "true" as const } : {}),
      });
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") ?? "";
      const name =
        /filename="?([^";]+)"?/.exec(disposition)?.[1] ??
        `${ctx.event.slug}-${locale}.${format === "csv" ? "csv" : "xlf"}`;
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (err) {
      toast({ title: errorMessage(t, err), tone: "danger" });
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <Download aria-hidden="true" />
          <span>{t(TR.exportTitle)}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>
          {t(TR.exportFormat, { language: languageName(locale, ui) })}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => void run("xliff", "todo")}>
          {t(TR.exportXliffTodo)}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run("xliff", "all")}>
          {t(TR.exportXliffAll)}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void run("csv", "todo")}>
          {t(TR.exportCsvTodo)}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run("csv", "all")}>
          {t(TR.exportCsvAll)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Imports an XLIFF or CSV file: at once, or by a job whose progress and report show here. */
function ImportDialog({ locale, onDone }: { locale: string; onDone: () => void }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<TranslationImportReport | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useQuery(translationImportQuery(org.id, jobId));
  const onStatus = useEffectEvent(() => {
    if (job.data?.status === "succeeded") {
      setReport(job.data.report);
      onDone();
      void qc.invalidateQueries({ queryKey: translationKeys.progress(org.id) });
    }
  });
  useEffect(() => onStatus(), [job.data?.status]);
  const run = async (file: File) => {
    setBusy(true);
    setError(null);
    setReport(null);
    setJobId(null);
    const format = /\.csv$/i.test(file.name) || file.type === "text/csv" ? "csv" : "xliff";
    try {
      const r = await api.translations.import(
        file,
        { event: ctx.event.id, locale, format },
        { headers: { "content-type": format === "csv" ? "text/csv" : "application/xliff+xml" } },
      );
      if (r.mode === "job" && r.import) setJobId(r.import.id);
      else if (r.report) {
        setReport(r.report);
        onDone();
        await qc.invalidateQueries({ queryKey: translationKeys.progress(org.id) });
      }
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };
  const running = job.data && (job.data.status === "queued" || job.data.status === "running");
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      size="lg"
      title={t(TR.importTitle)}
      description={t(TR.importHelp, { language: languageName(locale, ui) })}
      trigger={
        <Button variant="outline" size="sm">
          <FileUp aria-hidden="true" />
          <span>{t(TR.importTitle)}</span>
        </Button>
      }
    >
      <FileDrop
        onFiles={(files) => void run(files[0]!)}
        accept=".xlf,.xliff,.xml,.csv,application/xliff+xml,text/csv"
        pickLabel={t(TR.importPick)}
        disabled={busy || Boolean(running)}
      >
        <span className="font-medium text-foreground">{t(TR.importDrop)}</span>
      </FileDrop>
      {busy ? <Spinner /> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {running && job.data ? (
        <div className="flex flex-col gap-1" aria-live="polite">
          <Progress
            value={job.data.progress.done}
            max={Math.max(job.data.progress.total, 1)}
            label={t(TR.importRunning, {
              done: job.data.progress.done,
              total: job.data.progress.total,
            })}
          />
          <span className="text-sm text-muted-foreground">
            {t(TR.importRunning, { done: job.data.progress.done, total: job.data.progress.total })}
          </span>
        </div>
      ) : null}
      {job.data?.status === "failed" ? (
        <Alert tone="danger">
          {t(TR.importFailed, { reason: codeMessage(t, job.data.error ?? "internal") })}
        </Alert>
      ) : null}
      {report ? <Report report={report} /> : null}
    </Dialog>
  );
}

function Report({ report }: { report: TranslationImportReport }) {
  const t = useT();
  const f = useFormat();
  return (
    <Card className="flex flex-col gap-2 p-3 text-sm" data-testid="translation-report">
      <p className="font-semibold">{t(TR.importDone)}</p>
      <p>{t(TR.reportTotal, { count: report.total })}</p>
      <ul className="flex flex-wrap gap-2">
        {Object.entries(report.counts).map(([k, n]) => {
          const m = TR.short[k as keyof typeof TR.short];
          return (
            <li key={k}>
              <Badge
                tone={
                  k === "failed" || k === "outdated"
                    ? "warning"
                    : k === "written"
                      ? "success"
                      : "neutral"
                }
              >
                {m ? t(m) : k} {f.number(n)}
              </Badge>
            </li>
          );
        })}
      </ul>
      {report.units.length ? (
        <details>
          <summary className="cursor-pointer">{t(TR.reportNotWritten)}</summary>
          <ul className="mt-1 max-h-60 overflow-auto font-mono text-xs">
            {report.units.slice(0, 200).map((u) => (
              <li key={u.id}>
                {u.id}:{" "}
                {u.result === "failed"
                  ? codeMessage(t, u.code ?? "internal")
                  : t(TR.short[u.result])}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  );
}
