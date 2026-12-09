/**
 * Redirects, a tab of Settings: old addresses of the site that answer
 * with a redirect, exact (`/infos`) or a prefix (`/blog/*`, whose destination may carry the rest of
 * the path with `*`). Each rule is checked with the renderer's helpers before it reaches the draft.
 * A box tests which rule a path meets, and a list of `from to` lines can be pasted at once.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { REDIRECTS_MAX } from "@openodeon/schema";
import {
  Alert,
  Button,
  cn,
  Dialog,
  Field,
  Input,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  Textarea,
} from "@openodeon/ui";
import { ArrowRight, ClipboardPaste, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import {
  useDraftActions,
  useOpenDocument,
  usePagesDraft,
  useSiteDraft,
} from "../draft/context.tsx";
import {
  acceptedList,
  answerFor,
  mergePasted,
  normalizeRule,
  parsePasted,
  problemsOf,
  type Redirect,
  type RedirectProblem,
} from "./redirect-rules.ts";
import {
  SiteDocHistory,
  pageTitle,
  ScreenTitle,
  Section,
  SettingsTabs,
  SiteGate,
  SS,
  useSitePermissions,
} from "./shared.tsx";

const TITLE = msg("admin.site.settings.redirects.title", "Redirects");

const RD = {
  notice: msg(
    "admin.site.settings.redirects.notice",
    "A rule only answers where the site would otherwise show “page not found”: a page always wins. Rules are written without a language prefix and apply in every language. They go live with the next publish.",
  ),
  rules: msg("admin.site.settings.redirects.rules", "Rules"),
  count: msg("admin.site.settings.redirects.count", "{count} of {max} rules."),
  from: msg("admin.site.settings.redirects.from", "Old path"),
  fromHelp: msg(
    "admin.site.settings.redirects.from_help",
    "/infos for one address, /blog/* for an address and everything under it.",
  ),
  to: msg("admin.site.settings.redirects.to", "New address"),
  toHelp: msg(
    "admin.site.settings.redirects.to_help",
    "A path of this site or an https:// address. In a /blog/* rule, * carries the rest of the path.",
  ),
  add: msg("admin.site.settings.redirects.add", "Add the rule"),
  save: msg("admin.site.settings.redirects.save", "Save"),
  cancel: msg("admin.site.settings.redirects.cancel", "Cancel"),
  edit: msg("admin.site.settings.redirects.edit", "Edit the rule for {from}"),
  remove: msg("admin.site.settings.redirects.remove", "Remove the rule for {from}"),
  actions: msg("admin.site.settings.redirects.actions", "Actions"),
  empty: msg("admin.site.settings.redirects.empty", "No redirects yet."),
  filter: msg("admin.site.settings.redirects.filter", "Filter the rules"),
  noMatch: msg("admin.site.settings.redirects.no_match", "No rule matches this filter."),
  full: msg(
    "admin.site.settings.redirects.full",
    "The site holds {max} rules at most. Remove some to add others.",
  ),
  paste: msg("admin.site.settings.redirects.paste", "Paste a list"),
  pasteTitle: msg("admin.site.settings.redirects.paste.title", "Paste a list of redirects"),
  pasteHelp: msg(
    "admin.site.settings.redirects.paste.help",
    "One rule per line: the old path, then the new address, separated by a space, a tab, a comma or an arrow. Lines starting with # are skipped.",
  ),
  pasteLabel: msg("admin.site.settings.redirects.paste.label", "Rules"),
  pasteSummary: msg(
    "admin.site.settings.redirects.paste.summary",
    "{added, plural, =0 {No rule to add.} one {# rule to add.} other {# rules to add.}}",
  ),
  pasteSkipped: msg(
    "admin.site.settings.redirects.paste.skipped",
    "{count, plural, one {# line is left out:} other {# lines are left out:}}",
  ),
  pasteLine: msg("admin.site.settings.redirects.paste.line", "Line {line}: {problem}"),
  pasteAdd: msg(
    "admin.site.settings.redirects.paste.add",
    "{count, plural, =0 {Add} one {Add # rule} other {Add # rules}}",
  ),
  test: msg("admin.site.settings.redirects.test", "Try a path"),
  testHelp: msg(
    "admin.site.settings.redirects.test_help",
    "Type an address of the site to see what answers it in the draft.",
  ),
  testLabel: msg("admin.site.settings.redirects.test_label", "Path"),
  testPage: msg(
    "admin.site.settings.redirects.test.page",
    "The page “{title}” answers this path, so no rule applies.",
  ),
  testHome: msg(
    "admin.site.settings.redirects.test.home",
    "This is the home page: it cannot be redirected.",
  ),
  testRedirect: msg(
    "admin.site.settings.redirects.test.redirect",
    "The rule for {from} sends visitors to",
  ),
  testNone: msg(
    "admin.site.settings.redirects.test.none",
    "No page and no rule: visitors get “page not found”.",
  ),
};

/** Why a rule is refused, in words (the renderer's `redirectProblems` codes). */
const PROBLEMS: Record<RedirectProblem["code"] | "unreadable" | "limit", MessageDescriptor> = {
  from_invalid: msg(
    "admin.site.settings.redirects.problem.from_invalid",
    "The old path must start with / and hold no spaces, ? or #.",
  ),
  from_home: msg(
    "admin.site.settings.redirects.problem.from_home",
    "The home page cannot be redirected.",
  ),
  from_reserved: msg(
    "admin.site.settings.redirects.problem.from_reserved",
    "Addresses under /_/ belong to the site itself.",
  ),
  from_star: msg(
    "admin.site.settings.redirects.problem.from_star",
    "* may only end an old path, after a slash: /blog/*.",
  ),
  from_duplicate: msg(
    "admin.site.settings.redirects.problem.from_duplicate",
    "Another rule already starts from this path.",
  ),
  to_invalid: msg(
    "admin.site.settings.redirects.problem.to_invalid",
    "The new address must be a path starting with / or an https:// address.",
  ),
  to_star: msg(
    "admin.site.settings.redirects.problem.to_star",
    "* in the new address needs an old path ending in /* and may appear once.",
  ),
  to_self: msg(
    "admin.site.settings.redirects.problem.to_self",
    "The rule sends visitors to the address they came from.",
  ),
  to_chain: msg(
    "admin.site.settings.redirects.problem.to_chain",
    "The new address is itself redirected. Point straight at the final address.",
  ),
  to_loop: msg(
    "admin.site.settings.redirects.problem.to_loop",
    "These rules send visitors round in a loop.",
  ),
  unreadable: msg(
    "admin.site.settings.redirects.problem.unreadable",
    "Not an old path and a new address.",
  ),
  limit: msg("admin.site.settings.redirects.problem.limit", "Over the limit of rules."),
};

/** The message of each field's first problem. */
function fieldErrors(problems: RedirectProblem[]) {
  const out: { from?: MessageDescriptor; to?: MessageDescriptor } = {};
  for (const p of problems) out[p.field] ??= PROBLEMS[p.code];
  return out;
}

export function RedirectsScreen() {
  return (
    <SiteGate title={TITLE}>
      <RedirectsForm />
    </SiteGate>
  );
}

function RedirectsForm() {
  const t = useT();
  const f = useFormat();
  const site = useSiteDraft();
  const actions = useDraftActions();
  const { canWrite } = useSitePermissions();
  useOpenDocument("site");
  const rules = useMemo(() => (site.redirects as Redirect[] | undefined) ?? [], [site.redirects]);
  const problems = useMemo(
    () =>
      problemsOf(
        rules,
        rules.map((_, i) => i),
      ),
    [rules],
  );
  const [editing, setEditing] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const full = rules.length >= REDIRECTS_MAX;

  /** Applies a new list when the rules at `touched` have no problem; else answers the problems. */
  const tryList = (next: Redirect[], touched: number[]): RedirectProblem[] => {
    const found = problemsOf(next, touched);
    if (found.length || !acceptedList(next)) return found;
    actions.updateSite({ redirects: next });
    return [];
  };

  const shown = rules
    .map((rule, index) => ({ rule, index }))
    .filter(
      ({ rule }) =>
        !filter ||
        rule.from.toLowerCase().includes(filter.toLowerCase()) ||
        rule.to.toLowerCase().includes(filter.toLowerCase()),
    );

  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={TITLE} headingTitle={SS.title} />
      <SiteDocHistory />
      <SettingsTabs current="redirects" />
      {!canWrite ? <p className="text-sm text-muted-foreground">{t(SS.readOnly)}</p> : null}
      <div className="flex max-w-4xl flex-col gap-5">
        <Alert tone="info">{t(RD.notice)}</Alert>
        <TestBox rules={rules} />
        <Section
          title={t(RD.rules)}
          description={t(RD.count, { count: f.number(rules.length), max: f.number(REDIRECTS_MAX) })}
          actions={
            <PasteDialog
              rules={rules}
              disabled={!canWrite || full}
              onAdd={(next) => actions.updateSite({ redirects: next })}
            />
          }
        >
          {canWrite ? (
            full ? (
              <p className="text-sm text-warning">{t(RD.full, { max: f.number(REDIRECTS_MAX) })}</p>
            ) : (
              <RuleForm
                submitLabel={t(RD.add)}
                onSubmit={(rule) => tryList([...rules, rule], [rules.length])}
              />
            )
          ) : null}
          {rules.length > 10 ? (
            <div className="relative max-w-xs">
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label={t(RD.filter)}
                placeholder={t(RD.filter)}
                className="ps-8"
              />
            </div>
          ) : null}
          {rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(RD.empty)}</p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(RD.noMatch)}</p>
          ) : (
            <div>
              <Table>
                <THead>
                  <Tr>
                    <Th className="w-1/2">{t(RD.from)}</Th>
                    <Th className="w-6" aria-hidden="true" />
                    <Th className="w-1/2">{t(RD.to)}</Th>
                    <Th className="w-24 text-end">
                      <span className="sr-only">{t(RD.actions)}</span>
                    </Th>
                  </Tr>
                </THead>
                <TBody>
                  {shown.map(({ rule, index }) =>
                    editing === index ? (
                      <Tr key={`edit-${index}`}>
                        <Td colSpan={4}>
                          <RuleForm
                            initial={rule}
                            submitLabel={t(RD.save)}
                            onCancel={() => setEditing(null)}
                            onSubmit={(next) => {
                              const found = tryList(
                                rules.map((r, i) => (i === index ? next : r)),
                                [index],
                              );
                              if (!found.length) setEditing(null);
                              return found;
                            }}
                          />
                        </Td>
                      </Tr>
                    ) : (
                      <RuleRow
                        key={`${index}-${rule.from}`}
                        rule={rule}
                        problems={problems.filter((p) => p.index === index)}
                        disabled={!canWrite}
                        onEdit={() => setEditing(index)}
                        onRemove={() =>
                          actions.updateSite({ redirects: rules.filter((_, i) => i !== index) })
                        }
                      />
                    ),
                  )}
                </TBody>
              </Table>
            </div>
          )}
        </Section>
      </div>
    </section>
  );
}

function RuleRow({
  rule,
  problems,
  disabled,
  onEdit,
  onRemove,
}: {
  rule: Redirect;
  problems: RedirectProblem[];
  disabled: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <Tr>
      <Td className="max-w-0 align-middle">
        <code className="block truncate font-mono text-xs" title={rule.from}>
          {rule.from}
        </code>
        {problems.map((p) => (
          <p key={`${p.field}-${p.code}`} className="mt-1 text-xs text-warning">
            {t(PROBLEMS[p.code])}
          </p>
        ))}
      </Td>
      <Td className="align-middle text-muted-foreground">
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Td>
      <Td className="max-w-0 align-middle">
        <code className="block truncate font-mono text-xs" title={rule.to}>
          {rule.to}
        </code>
      </Td>
      <Td className="text-end align-middle">
        <div className="inline-flex">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={t(RD.edit, { from: rule.from })}
            title={t(RD.edit, { from: rule.from })}
            onClick={onEdit}
          >
            <Pencil aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={t(RD.remove, { from: rule.from })}
            title={t(RD.remove, { from: rule.from })}
            className="text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </Td>
    </Tr>
  );
}

/**
 * The two fields of a rule. What is typed is normalized on submit as the site would read it (a
 * full address keeps its path, `/blog*` becomes `/blog/*`, a bare domain gets `https://`).
 */
function RuleForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Redirect;
  submitLabel: string;
  /** Answers the problems of the rule; none means it was applied. */
  onSubmit: (rule: Redirect) => RedirectProblem[];
  onCancel?: () => void;
}) {
  const t = useT();
  const id = useId();
  const [from, setFrom] = useState(initial?.from ?? "");
  const [to, setTo] = useState(initial?.to ?? "");
  const [errors, setErrors] = useState<{ from?: MessageDescriptor; to?: MessageDescriptor }>({});
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const rule = normalizeRule(from, to);
    setFrom(rule.from);
    setTo(rule.to);
    const found = onSubmit(rule);
    setErrors(fieldErrors(found));
    if (!found.length && !initial) {
      setFrom("");
      setTo("");
      document.getElementById(`${id}-from`)?.focus();
    }
  };
  const hasError = Boolean(errors.from || errors.to);
  // Editing a rule in the table, the help is left out: the add form above the table shows it.
  const compact = Boolean(initial);
  // Beside each other, the two fields share their rows (label, help, input, error), so the inputs
  // line up whatever the length of the help above them.
  const span = compact
    ? hasError
      ? "@2xl:row-span-3"
      : "@2xl:row-span-2"
    : hasError
      ? "@2xl:row-span-4"
      : "@2xl:row-span-3";
  const inputRow = compact ? "@2xl:row-start-2" : "@2xl:row-start-3";
  const input = (
    name: "from" | "to",
    value: string,
    set: (v: string) => void,
    label: MessageDescriptor,
    help: MessageDescriptor,
    placeholder: string,
  ) => (
    <Field
      id={`${id}-${name}`}
      label={t(label)}
      help={compact ? undefined : t(help)}
      error={errors[name] ? t(errors[name]!) : undefined}
      className={cn(
        "@2xl:grid @2xl:grid-rows-subgrid @2xl:row-start-1",
        span,
        name === "from" ? "@2xl:col-start-1" : "@2xl:col-start-3",
      )}
    >
      <Input
        value={value}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        inputMode={name === "to" ? "url" : undefined}
        placeholder={placeholder}
        className="font-mono text-xs"
        onChange={(e) => {
          set(e.target.value);
          if (errors[name]) setErrors((x) => ({ ...x, [name]: undefined }));
        }}
      />
    </Field>
  );
  return (
    <div className="@container">
      <form
        onSubmit={submit}
        className="grid gap-x-3 gap-y-4 @2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] @2xl:gap-y-0"
      >
        {input("from", from, setFrom, RD.from, RD.fromHelp, "/old-page")}
        <ArrowRight
          className={cn(
            "hidden size-4 self-center text-muted-foreground @2xl:col-start-2 @2xl:block",
            inputRow,
          )}
          aria-hidden="true"
        />
        {input("to", to, setTo, RD.to, RD.toHelp, "/new-page")}
        <div className={cn("flex flex-wrap items-center gap-2 @2xl:col-start-4", inputRow)}>
          {onCancel ? (
            <Button type="button" variant="outline" onClick={onCancel}>
              {t(RD.cancel)}
            </Button>
          ) : null}
          <Button type="submit" disabled={!from.trim() || !to.trim()}>
            {initial ? null : <Plus aria-hidden="true" />}
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Which page or rule answers a path in the draft. */
function TestBox({ rules }: { rules: Redirect[] }) {
  const t = useT();
  const ctx = useEventCtx();
  const pages = usePagesDraft();
  const id = useId();
  const [path, setPath] = useState("");
  const answer = path.trim() ? answerFor(path, rules, pages, ctx.locales) : null;
  return (
    <Section title={t(RD.test)} description={t(RD.testHelp)}>
      <div className="flex flex-col gap-2">
        <Field id={id} label={t(RD.testLabel)}>
          <Input
            value={path}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            placeholder="/blog/2024/summer" // i18n-ignore: an example path
            className="max-w-md font-mono text-xs"
            onChange={(e) => setPath(e.target.value)}
          />
        </Field>
        <p role="status" aria-live="polite" className="text-sm" data-testid="redirect-test-result">
          {!answer ? null : answer.kind === "home" ? (
            t(RD.testHome)
          ) : answer.kind === "page" ? (
            t(RD.testPage, {
              title: pageTitle(
                t,
                pages.find((p) => p.id === answer.pageId),
                ctx.locales,
              ),
            })
          ) : answer.kind === "redirect" ? (
            <>
              {t(RD.testRedirect, { from: answer.rule.from })}{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{answer.to}</code>
            </>
          ) : (
            t(RD.testNone)
          )}
        </p>
      </div>
    </Section>
  );
}

/** Many rules at once, from a spreadsheet or an old server's list. */
function PasteDialog({
  rules,
  disabled,
  onAdd,
}: {
  rules: Redirect[];
  disabled: boolean;
  onAdd: (next: Redirect[]) => void;
}) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const result = useMemo(
    () => (text.trim() ? mergePasted(rules, parsePasted(text)) : null),
    [rules, text],
  );
  const close = () => {
    setOpen(false);
    setText("");
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      size="lg"
      title={t(RD.pasteTitle)}
      description={t(RD.pasteHelp)}
      trigger={
        <Button variant="outline" size="sm" disabled={disabled}>
          <ClipboardPaste aria-hidden="true" />
          {t(RD.paste)}
        </Button>
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close}>
            {t(RD.cancel)}
          </Button>
          <Button
            disabled={!result?.added}
            onClick={() => {
              if (!result?.added) return;
              onAdd(result.next);
              close();
            }}
          >
            {t(RD.pasteAdd, { count: result?.added ?? 0 })}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Field id={id} label={t(RD.pasteLabel)}>
          <Textarea
            value={text}
            rows={8}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="font-mono text-xs"
            placeholder={"/old-page /new-page\n/blog/* /news/*"} // i18n-ignore: example rules
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        {result ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-1 text-sm">
            <p>{t(RD.pasteSummary, { added: result.added })}</p>
            {result.skipped.length ? (
              <>
                <p className="text-warning">
                  {t(RD.pasteSkipped, { count: result.skipped.length })}
                </p>
                <ul className="max-h-40 overflow-y-auto text-xs text-muted-foreground">
                  {result.skipped.map((s) => (
                    <li key={s.line}>
                      {t(RD.pasteLine, { line: s.line, problem: t(PROBLEMS[s.problem]) })}{" "}
                      <code className="font-mono">{s.text}</code>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
