/**
 * Interface string overrides: per event, catalog and language, search the catalog's
 * messages, see the default text, override it, or reset it to the default. The website's catalog
 * is a screen of the Site section, the apps' one of the App section. The server checks ICU syntax
 * and that the placeholders are the English message's.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Select,
  Switch,
  Textarea,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareText, RotateCcw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { api, OdeonApiError } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { stringMessagesQuery, translationKeys } from "../translations/queries.ts";
import { errorMessage } from "../i18n/errors.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { FilterBar, Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";

type Catalog = "site" | "app";
type Message = Awaited<ReturnType<typeof api.stringOverrides.listMessages>>["items"][number];

const SO = {
  site: msg("admin.nav.site_strings", "Site texts"),
  app: msg("admin.nav.app_strings", "App texts"),
  language: msg("admin.strings.language", "Language"),
  inLanguage: msg("admin.strings.in_language", "In {language}"),
  search: msg("admin.strings.search", "Search by text or id"),
  overriddenOnly: msg("admin.strings.overridden_only", "Changed only"),
  default: msg("admin.strings.default", "Default text"),
  english: msg("admin.strings.english", "English original"),
  yours: msg("admin.strings.yours", "Your text"),
  placeholders: msg("admin.strings.placeholders", "Placeholders to keep"),
  overridden: msg("admin.strings.overridden", "Changed"),
  save: msg("admin.editor.save", "Save"),
  saved: msg("admin.editor.saved", "Saved."),
  reset: msg("admin.strings.reset", "Back to the default"),
  resetDone: msg("admin.strings.reset_done", "Back to the default text."),
  none: msg("admin.strings.none", "No message matches."),
  more: msg("admin.strings.more", "Show more"),
  count: msg(
    "admin.strings.count",
    "{shown, plural, one {# message shown} other {# messages shown}} of {total}",
  ),
  readOnly: msg(
    "admin.strings.read_only",
    "Your role can see these texts but not change them in this language.",
  ),
  defaultLocale: msg(
    "admin.strings.default_locale",
    "{language} is the event's default language: changing its texts needs the right to edit content.",
  ),
};

const PAGE = 50;

export function StringsPage({ catalog }: { catalog: Catalog }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const title = t(catalog === "site" ? SO.site : SO.app);
  useDocumentTitle(title);
  const [locale, setLocale] = useState(
    ctx.locales.find((l) => l !== ctx.defaultLocale) ?? ctx.defaultLocale,
  );
  const [query, setQuery] = useState("");
  const [onlyOverridden, setOnlyOverridden] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const writable =
    can("translations:write") && (locale !== ctx.defaultLocale || can("content:write"));
  const q = useQuery(stringMessagesQuery(org.id, ctx.event.id, catalog, locale));
  const matching = useMemo(() => {
    const n = query.trim().toLocaleLowerCase();
    return (q.data?.items ?? []).filter((m) => {
      if (onlyOverridden && m.override === null) return false;
      if (!n) return true;
      return [m.id, m.source, m.translation ?? "", m.override ?? ""]
        .join(" ")
        .toLocaleLowerCase()
        .includes(n);
    });
  }, [q.data, query, onlyOverridden]);
  return (
    <>
      <PageHeader title={title} />
      <FilterBar className="mb-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 max-w-md flex-1">
            <span className="sr-only">{t(SO.search)}</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => (setQuery(e.target.value), setLimit(PAGE))}
              placeholder={t(SO.search)}
              className="ps-8"
            />
          </label>
          <Select
            aria-label={t(SO.language)}
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
            className="w-auto max-w-44 truncate"
          >
            {ctx.locales.map((l) => (
              <option key={l} value={l}>
                {t(SO.inLanguage, { language: languageName(l, ui) })}
              </option>
            ))}
          </Select>
          <label className="flex h-9 items-center gap-2 text-sm">
            <Switch checked={onlyOverridden} onCheckedChange={setOnlyOverridden} />
            {t(SO.overriddenOnly)}
          </label>
        </div>
      </FilterBar>
      {!writable ? (
        <Alert tone="info" className="mb-3">
          {locale === ctx.defaultLocale && can("translations:write")
            ? t(SO.defaultLocale, { language: languageName(locale, ui) })
            : t(SO.readOnly)}
        </Alert>
      ) : null}
      {q.isLoading ? (
        <Loading shape="rows" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !matching.length ? (
        <EmptyState icon={<MessageSquareText />} title={t(SO.none)} />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {matching.slice(0, limit).map((m) => (
              <MessageRow
                key={`${catalog}:${locale}:${m.id}`}
                message={m}
                catalog={catalog}
                locale={locale}
                writable={writable}
                onSaved={() => void q.refetch()}
              />
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span role="status">
              {t(SO.count, { shown: Math.min(limit, matching.length), total: matching.length })}
            </span>
            {matching.length > limit ? (
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
                {t(SO.more)}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}

function MessageRow({
  message: m,
  catalog,
  locale,
  writable,
  onSaved,
}: {
  message: Message;
  catalog: Catalog;
  locale: string;
  writable: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const [value, setValue] = useState(m.override ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = value !== (m.override ?? "");
  const id = `msg-${m.id}`;
  const done = async (title: string) => {
    toast({ title, tone: "success" });
    await qc.invalidateQueries({ queryKey: translationKeys.strings(org.id, ctx.event.id) });
    onSaved();
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (value.trim()) {
        await api.stringOverrides.update(catalog, locale, m.id, { value }, { event: ctx.event.id });
        await done(t(SO.saved));
      } else if (m.override !== null) {
        await api.stringOverrides.delete(catalog, locale, m.id, { event: ctx.event.id });
        await done(t(SO.resetDone));
      }
    } catch (err) {
      setError(errorMessage(t, err));
      if (!(err instanceof OdeonApiError)) throw err;
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.stringOverrides.delete(catalog, locale, m.id, { event: ctx.event.id });
      setValue("");
      await done(t(SO.resetDone));
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };
  // ICU writes an apostrophe as two; shown as one.
  const fallback = (m.translation ?? m.source).replaceAll("''", "'");
  return (
    <li
      className="grid gap-3 rounded-lg border bg-surface p-3 md:grid-cols-2"
      data-testid="string-message"
    >
      <div className="flex min-w-0 flex-col gap-1 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <code className="break-all font-mono text-xs text-muted-foreground">{m.id}</code>
          {m.override !== null ? <Badge tone="primary">{t(SO.overridden)}</Badge> : null}
        </span>
        <span className="text-xs text-muted-foreground">{t(SO.default)}</span>
        <p
          className="whitespace-pre-wrap break-words"
          lang={m.translation ? locale : "en"}
          dir="auto"
        >
          {fallback}
        </p>
        {m.translation && m.translation !== m.source ? (
          <p className="text-xs text-muted-foreground">
            {t(SO.english)}: <bdi lang="en">{m.source.replaceAll("''", "'")}</bdi>
          </p>
        ) : null}
        {m.placeholders.length ? (
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {t(SO.placeholders)}
            {m.placeholders.map((p) => (
              <code key={p} className="rounded bg-muted px-1 font-mono">
                {`{${p}}`}
              </code>
            ))}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <Field label={t(SO.yours)} error={error ?? undefined} id={id}>
          <Textarea
            rows={2}
            className="min-h-16"
            value={value}
            readOnly={!writable}
            lang={locale}
            dir="auto"
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        {writable ? (
          <span className="flex flex-wrap justify-end gap-2">
            {m.override !== null ? (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void reset()}>
                <RotateCcw aria-hidden="true" />
                {t(SO.reset)}
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={!dirty || busy}
              aria-busy={busy}
              onClick={() => void save()}
            >
              {t(SO.save)}
            </Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}
