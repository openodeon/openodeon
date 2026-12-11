/**
 * The submissions of every form of the event to work through (the list of inbox.tsx); a
 * submission reads with its own form's fields. The list (who sent each, a line of what they said,
 * which form it is of, when, from where, its tags, whether it waits), narrowed by "to handle /
 * handled / all", one form, a search over the answers and the notes, and filters behind a button
 * (source, dates, an exact email address, a tag, the order, the trash; dates the wrong way round
 * say so and narrow nothing). The open submission sits beside the list on a wide screen and in a
 * dialog on a narrow one, and is named in the address (`?submission=`): one the list does not
 * hold (another page of it, or left out by what narrows it) is read by its id and shown the
 * same, the list staying as it is. Rows are ticked to mark or delete several at once: one call
 * per submission, a few at a time; while some are ticked, the bar that acts on them stays under
 * the page's top bar.
 */
import { FORM_TRASH_DAYS } from "@openodeon/schema";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  cn,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Select,
  Spinner,
  Switch,
  useToast,
} from "@openodeon/ui";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Check, Inbox, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import type { MessageDescriptor } from "@openodeon/i18n";
import { api, errorCode } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { submissionKeys, submissionQuery, submissionsQuery } from "./queries.ts";
import { useLabel } from "../../forms/widget.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import { Segmented } from "../../lists/segmented.tsx";
import { FilterBar, LoadError, Loading } from "../../shell/page.tsx";
import { useMediaQuery } from "../../shell/sidebar.ts";
import {
  SubmissionDialog,
  SubmissionPanel,
  type DetailProps,
  type WriteResult,
} from "./submissions-detail.tsx";
import { useAudiencePaths } from "../paths.ts";
import {
  knownTags,
  listLines,
  runEach,
  type Submission,
  type SubmissionField,
} from "./submissions-model.ts";
import {
  dayStart,
  SOURCE_FIELD,
  SUB,
  useAnswer,
  useSourceLabel,
  type Source,
} from "./submissions-shared.tsx";

export type Status = "open" | "done" | "all";

/** A form as the inbox reads it. `deleted`: it is in the trash, and its submissions are still held. */
export interface InboxForm {
  id: string;
  name: string;
  /** Its fields that take an answer. */
  fields: readonly SubmissionField[];
  deleted?: boolean;
}

/** What the list is narrowed to first: by status, and to one form ("" for all). */
export interface InboxView {
  status: Status;
  form: string;
}

const NO_FIELDS: readonly SubmissionField[] = [];

interface Filters {
  source: "" | Source;
  from: string;
  to: string;
  email: string;
  tag: string;
  desc: boolean;
  deleted: boolean;
}

const NO_FILTERS: Filters = {
  source: "",
  from: "",
  to: "",
  email: "",
  tag: "",
  desc: true,
  deleted: false,
};

/** The longest text the server searches for. */
const QUERY_MAX = 100;
/** How many calls of an action on several submissions run at once. */
const BULK_CONCURRENCY = 4;
/** From this width the open submission sits beside the list. */
const SIDE_BY_SIDE = "(min-width: 1200px)";

type Bulk = "handle" | "reopen" | "delete";

/** Why the server refuses to restore a submission, by its code: the place or the address it freed is taken. */
const RESTORE_REFUSALS: Record<string, MessageDescriptor> = {
  form_full: SUB.restoreFull,
  duplicate: SUB.restoreDuplicate,
};

export function SubmissionsInbox({
  forms,
  view,
  onView,
  formOptions,
  total,
  openId,
  onOpen,
}: {
  /** The event's forms, by id. */
  forms: ReadonlyMap<string, InboxForm>;
  view: InboxView;
  onView: (next: InboxView) => void;
  /** The forms to narrow the list to, with how many submissions of each wait. */
  formOptions: readonly { id: string; name: string; open: number }[];
  /** How many submissions that are not deleted the view's forms hold, once known. */
  total?: number;
  /** The submission the address names. */
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  const t = useT();
  const f = useFormat();
  const label = useLabel();
  const sourceLabel = useSourceLabel();
  const answer = useAnswer();
  const toast = useToast();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const canWrite = can("forms:write");
  const sideBySide = useMediaQuery(SIDE_BY_SIDE);
  const filtersId = useId();
  const paths = useAudiencePaths();
  // A row says which form it is of while the list holds several forms' submissions.
  const named = !view.form;
  const status = view.status;
  const fieldsOf = (s: Submission) => forms.get(s.formId)?.fields ?? NO_FIELDS;

  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) =>
    setFilters((x) => ({ ...x, [k]: v }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const search = useDebounced(typed.trim());
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState<Submission | "selection" | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // What an action could not do, shown above the list until the next action: an error, or the
  // sentence that says it.
  const [failure, setFailure] = useState<unknown>(null);
  // The submission that changed under a write and was loaded again.
  const [conflict, setConflict] = useState<string | null>(null);

  const email = filters.email.trim();
  const tag = filters.tag.trim();
  // Days the wrong way round match nothing: they are marked, and left out of the request.
  const reversed = Boolean(filters.from && filters.to && filters.from > filters.to);
  const from = reversed ? undefined : dayStart(filters.from, ctx.timeZone);
  const to = reversed ? undefined : dayStart(filters.to, ctx.timeZone, true);
  const params = {
    event: ctx.event.id,
    ...(view.form ? { form: view.form } : {}),
    sort: filters.desc ? ("-createdAt" as const) : ("createdAt" as const),
    ...(status === "all"
      ? {}
      : { handled: status === "done" ? ("true" as const) : ("false" as const) }),
    ...(filters.source ? { source: filters.source } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(email.includes("@") ? { email } : {}),
    ...(tag ? { tag } : {}),
    ...(search ? { q: search } : {}),
    ...(filters.deleted ? { deleted: "true" as const } : {}),
  } as const;
  const active = [filters.source, from, to, email.includes("@"), tag, filters.deleted].filter(
    Boolean,
  ).length;
  const narrowed = active > 0 || status !== "all" || search !== "" || view.form !== "";
  // Nothing narrows the list but the status and the form: an empty one says why.
  const plain = active === 0 && search === "";
  const q = useInfiniteQuery({
    ...submissionsQuery(org.id, params),
    // The list before stays, dimmed, while another filter's is read: nothing jumps.
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const tags = useMemo(() => knownTags(rows), [rows]);

  // Another list: what was ticked in the one before is no longer on screen.
  const listed = JSON.stringify(params);
  useEffect(() => setSelection(new Set()), [listed]);

  // The open submission: the list's row, else read by its id (one on a page of the list not
  // read yet, or one that what narrows the list leaves out).
  const inList = openId ? rows.find((r) => r.id === openId) : undefined;
  const one = useQuery({
    ...submissionQuery(org.id, openId),
    enabled: Boolean(openId) && !inList && !q.isLoading,
  });
  const current = openId ? (inList ?? one.data) : undefined;
  const at = current ? rows.findIndex((r) => r.id === current.id) : -1;

  const when = (s: Submission) => f.dateTime(s.createdAt, ctx.timeZone);
  const lines = (s: Submission) => {
    const said = listLines(fieldsOf(s), s, answer.text);
    return { name: said.title || t(SUB.title, { when: when(s) }), snippet: said.snippet };
  };

  /** Reads the lists, the counts and the summary again. */
  const refresh = () => qc.invalidateQueries({ queryKey: submissionKeys.all(org.id) });
  // In every list that was read, not only the one on screen: another filter's list comes back
  // from memory, and must not bring the submission back as it was.
  const replace = (s: Submission) => {
    qc.setQueriesData({ queryKey: submissionKeys.lists(org.id) }, (d: typeof q.data) =>
      d
        ? {
            ...d,
            pages: d.pages.map((p) => ({
              ...p,
              items: p.items.map((x) => (x.id === s.id ? s : x)),
            })),
          }
        : d,
    );
    qc.setQueryData(submissionKeys.one(org.id, s.id), s);
  };
  const write: DetailProps["write"] = async (s, body): Promise<WriteResult> => {
    setFailure(null);
    setConflict(null);
    try {
      replace(await api.formSubmissions.update(s.id, body, { ifMatch: s.updatedAt }));
      // The lists are read again the next time a filter shows them; the one on screen stays as
      // it is, so what was just marked does not jump away.
      void qc.invalidateQueries({
        queryKey: submissionKeys.lists(org.id),
        refetchType: "none",
      });
      if ("handledAt" in body) {
        void qc.invalidateQueries({ queryKey: submissionKeys.counts(org.id) });
        void qc.invalidateQueries({ queryKey: submissionKeys.summaries(org.id) });
      }
      return "ok";
    } catch (err) {
      if (errorCode(err) !== "version_mismatch") {
        setFailure(err);
        return "failed";
      }
      setConflict(s.id);
      try {
        replace(await api.formSubmissions.get(s.id));
      } catch {
        await refresh();
      }
      return "conflict";
    }
  };
  const restore = async (s: Submission) => {
    setFailure(null);
    try {
      await api.formSubmissions.restore(s.id, { ifMatch: s.updatedAt });
      toast({ title: t(SUB.restored), tone: "success" });
      onOpen(null);
      await refresh();
    } catch (err) {
      const why = RESTORE_REFUSALS[errorCode(err) ?? ""];
      setFailure(why ? t(why) : err);
    }
  };
  /** A toast for what was deleted, with the way to the trash. */
  const toldDeleted = (title: string) => {
    const dismiss = toast({
      title,
      tone: "success",
      description: (
        <Button
          variant="link"
          size="sm"
          className="h-auto px-0"
          onClick={() => {
            setFilters((x) => ({ ...x, deleted: true }));
            setFiltersOpen(true);
            // eslint-disable-next-line react/immutability -- pressed once `toast` has answered
            dismiss();
          }}
        >
          {t(SUB.viewDeleted)}
        </Button>
      ),
    });
  };
  const remove = async (s: Submission) => {
    setFailure(null);
    try {
      await api.formSubmissions.delete(s.id, { ifMatch: s.updatedAt });
      toldDeleted(t(SUB.deleted));
      if (openId === s.id) onOpen(null);
      await refresh();
    } catch (err) {
      setFailure(err);
    }
  };

  const chosen = rows.filter((r) => selection.has(r.id));
  const targets = (kind: Bulk) =>
    kind === "handle"
      ? chosen.filter((s) => !s.handledAt)
      : kind === "reopen"
        ? chosen.filter((s) => s.handledAt)
        : chosen;
  const runBulk = async (kind: Bulk) => {
    const items = targets(kind);
    if (!items.length) return;
    setFailure(null);
    setProgress({ done: 0, total: items.length });
    const handledAt = kind === "handle" ? new Date().toISOString() : null;
    const { done, failed } = await runEach(
      items,
      BULK_CONCURRENCY,
      (s) =>
        kind === "delete"
          ? api.formSubmissions.delete(s.id, { ifMatch: s.updatedAt })
          : api.formSubmissions.update(s.id, { handledAt }, { ifMatch: s.updatedAt }),
      (settled) => setProgress({ done: settled, total: items.length }),
    );
    const said = t(
      kind === "delete" ? SUB.bulkDeleted : kind === "handle" ? SUB.bulkHandled : SUB.bulkOpened,
      { count: done.length },
    );
    if (failed.length)
      toast({
        tone: "danger",
        title: t(SUB.bulkFailed, { failed: failed.length, total: f.number(items.length) }),
        description: t(done.length ? SUB.bulkFailedHelp : SUB.bulkFailedAll),
      });
    else if (kind === "delete") toldDeleted(said);
    else toast({ tone: "success", title: said });
    if (kind === "delete" && done.some((s) => s.id === openId)) onOpen(null);
    await refresh();
    // What failed stays ticked, to try again.
    setSelection(new Set(failed.map((s) => s.id)));
    setProgress(null);
  };

  const allFrom = (address: string) => {
    // In every form: all an address sent, for a request about personal data.
    setFilters({ ...NO_FILTERS, email: address });
    onView({ status: "all", form: "" });
    setTyped("");
    setFiltersOpen(true);
    if (!sideBySide) onOpen(null);
  };

  // J and K or the arrows move between the rows while the focus is in the list; never from a
  // field someone types in. The dialogs are rendered outside the list, so their keys do not come
  // here.
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    const box = target instanceof HTMLInputElement && target.type === "checkbox";
    if (!box && target.closest("input, textarea, select, [contenteditable]")) return;
    const row = target.closest("li");
    if (!row) return;
    if (e.key === "Enter" && box) {
      e.preventDefault();
      row.querySelector<HTMLElement>("[data-row-open]")?.click();
      return;
    }
    const step =
      e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const next = step > 0 ? row.nextElementSibling : row.previousElementSibling;
    const button = next?.querySelector<HTMLElement>("[data-row-open]");
    if (!button) return;
    e.preventDefault();
    button.focus();
  };

  const selectable = canWrite && !filters.deleted;
  const working = progress !== null;
  const origin = (s: Submission): DetailProps["origin"] => {
    const of = forms.get(s.formId);
    return {
      name: of?.name ?? null,
      deleted: !of || Boolean(of.deleted),
      to: of && !of.deleted ? paths.form(of.id) : null,
    };
  };
  const detail: DetailProps | null = current
    ? {
        submission: current,
        name: lines(current).name,
        fields: fieldsOf(current),
        origin: origin(current),
        canWrite,
        trash: filters.deleted && Boolean(inList),
        conflict: conflict === current.id,
        knownTags: tags,
        onPrevious: at > 0 ? () => onOpen(rows[at - 1]!.id) : undefined,
        onNext: at >= 0 && at < rows.length - 1 ? () => onOpen(rows[at + 1]!.id) : undefined,
        onClose: () => onOpen(null),
        write,
        onDelete: setConfirming,
        onRestore: (s) => void restore(s),
        onPurged: async () => {
          onOpen(null);
          await refresh();
        },
        onAllFrom: allFrom,
      }
    : null;

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="form-inbox">
      {failure ? (
        <Alert tone="danger">
          <span data-testid="submissions-failure">
            {typeof failure === "string" ? failure : errorMessage(t, failure)}
          </span>
        </Alert>
      ) : null}
      <FilterBar>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 max-w-md flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={typed}
              maxLength={QUERY_MAX}
              aria-label={t(SUB.search)}
              title={t(SUB.search)}
              placeholder={t(SUB.searchPlaceholder)}
              className="ps-8"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <Segmented
            label={t(SUB.show)}
            value={status}
            onChange={(next) => onView({ ...view, status: next })}
            options={[
              { value: "open", label: t(SUB.open) },
              { value: "done", label: t(SUB.done) },
              { value: "all", label: t(SUB.all) },
            ]}
          />
          <Select
            value={view.form}
            aria-label={t(SUB.form)}
            title={t(SUB.form)}
            className="w-auto max-w-full min-w-0 truncate sm:max-w-64"
            onChange={(e) => onView({ ...view, form: e.target.value })}
          >
            <option value="">{t(SUB.allForms)}</option>
            {formOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.open ? t(SUB.formWaiting, { name: o.name, count: f.number(o.open) }) : o.name}
              </option>
            ))}
          </Select>
          <Button
            variant="outline"
            className="ms-auto"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen((o) => !o)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {t(SUB.filters)}
            {active ? (
              <Badge tone="primary" className="-me-1.5 tabular-nums">
                {f.number(active)}
              </Badge>
            ) : null}
          </Button>
        </div>
      </FilterBar>
      <div
        id={filtersId}
        role="group"
        aria-label={t(SUB.filters)}
        hidden={!filtersOpen}
        className={cn(
          "flex-wrap items-end gap-3 rounded-lg border bg-surface p-4",
          filtersOpen && "flex",
        )}
      >
        <Field label={label(SOURCE_FIELD.label)}>
          <Select
            value={filters.source}
            className="w-auto"
            onChange={(e) => set("source", e.target.value as Filters["source"])}
          >
            <option value="">{t(SUB.anywhere)}</option>
            {SOURCE_FIELD.options!.map((o) => (
              <option key={o.value} value={o.value}>
                {label(o.label)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t(SUB.from)}>
          <Input
            type="date"
            value={filters.from}
            max={filters.to || undefined}
            aria-invalid={reversed || undefined}
            aria-describedby={reversed ? `${filtersId}-dates` : undefined}
            onChange={(e) => set("from", e.target.value)}
            className="w-auto"
          />
        </Field>
        <Field label={t(SUB.to)}>
          <Input
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            aria-invalid={reversed || undefined}
            aria-describedby={reversed ? `${filtersId}-dates` : undefined}
            onChange={(e) => set("to", e.target.value)}
            className="w-auto"
          />
        </Field>
        <Field label={t(SUB.email)}>
          <Input
            type="email"
            value={filters.email}
            onChange={(e) => set("email", e.target.value)}
            className="w-56"
          />
        </Field>
        <Field label={t(SUB.tag)}>
          <Input
            value={filters.tag}
            list={`${filtersId}-tags`}
            onChange={(e) => set("tag", e.target.value)}
            className="w-40"
          />
        </Field>
        <datalist id={`${filtersId}-tags`}>
          {tags.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <Field label={t(SUB.sort)}>
          <Select
            value={filters.desc ? "desc" : "asc"}
            className="w-auto"
            onChange={(e) => set("desc", e.target.value === "desc")}
          >
            <option value="desc">{t(SUB.newest)}</option>
            <option value="asc">{t(SUB.oldest)}</option>
          </Select>
        </Field>
        <label className="flex h-9 items-center gap-2 text-sm">
          <Switch checked={filters.deleted} onCheckedChange={(v) => set("deleted", v)} />
          {t(SUB.trash)}
        </label>
        {active ? (
          <Button variant="ghost" onClick={() => setFilters({ ...NO_FILTERS, desc: filters.desc })}>
            {t(SUB.clearFilters)}
          </Button>
        ) : null}
        {reversed ? (
          <p
            id={`${filtersId}-dates`}
            role="alert"
            className="basis-full text-[0.8125rem] font-medium text-destructive"
          >
            {t(SUB.datesReversed)}
          </p>
        ) : null}
        <p className="basis-full text-xs text-muted-foreground">{t(SUB.emailHelp)}</p>
      </div>

      {q.isLoading ? (
        <Loading shape="table" checkbox />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : (
        <>
          <div
            className={cn(
              "flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2",
              // With a selection, what acts on it stays in view while the list scrolls.
              chosen.length > 0 &&
                "sticky top-[var(--sticky-top,3.5rem)] z-10 -mx-3 border-b bg-background/95 px-3 py-2 backdrop-blur sm:-mx-6 sm:px-6",
            )}
            data-testid="submissions-bar"
            data-stuck={chosen.length > 0 || undefined}
          >
            {selectable && rows.length ? (
              <Checkbox
                aria-label={t(SUB.selectAll)}
                title={t(SUB.selectAll)}
                checked={chosen.length === rows.length}
                disabled={working}
                ref={(el) => {
                  if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length;
                }}
                onChange={(e) =>
                  setSelection(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())
                }
              />
            ) : null}
            <p className="text-sm text-muted-foreground tabular-nums" role="status">
              {chosen.length
                ? t(SUB.selected, { count: chosen.length })
                : t(SUB.shown, { count: rows.length })}
            </p>
            {filters.deleted ? <Badge>{t(SUB.trash)}</Badge> : null}
            {chosen.length ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={working || !targets("handle").length}
                  onClick={() => void runBulk("handle")}
                >
                  <Check aria-hidden="true" />
                  {t(SUB.markHandled)}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={working || !targets("reopen").length}
                  onClick={() => void runBulk("reopen")}
                >
                  {t(SUB.markOpen)}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={working}
                  onClick={() => setConfirming("selection")}
                >
                  {t(SUB.delete)}
                </Button>
                {progress ? (
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    <Spinner />
                    {t(SUB.bulkWorking, {
                      done: f.number(progress.done),
                      total: f.number(progress.total),
                    })}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <div
            className={cn(
              "grid min-w-0 items-start gap-4",
              sideBySide && "grid-cols-[minmax(0,23rem)_minmax(0,1fr)]",
            )}
          >
            <div className="flex min-w-0 flex-col gap-3">
              {rows.length === 0 ? (
                plain && total === 0 ? (
                  <EmptyState icon={<Inbox aria-hidden="true" />} title={t(SUB.empty)} />
                ) : plain && status === "open" && total !== undefined ? (
                  <EmptyState
                    icon={<Check aria-hidden="true" />}
                    title={t(SUB.allHandled)}
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onView({ ...view, status: "done" })}
                      >
                        {t(SUB.seeHandled)}
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    icon={<Inbox aria-hidden="true" />}
                    title={narrowed ? t(SUB.emptyFiltered) : t(SUB.empty)}
                  />
                )
              ) : (
                <ul
                  aria-label={t(SUB.list)}
                  data-testid="submissions"
                  aria-busy={q.isPlaceholderData || undefined}
                  className={cn(
                    "flex flex-col divide-y overflow-hidden rounded-lg border bg-surface transition-opacity",
                    q.isPlaceholderData && "opacity-60",
                  )}
                  onKeyDown={onListKey}
                >
                  {rows.map((s) => {
                    const { name, snippet } = lines(s);
                    const open = s.id === openId;
                    const of = forms.get(s.formId);
                    return (
                      <li
                        key={s.id}
                        data-testid="submission"
                        data-handled={Boolean(s.handledAt) || undefined}
                        className={cn(
                          "relative flex items-start gap-3 py-3 ps-3 pe-4 transition-colors",
                          open ? "bg-muted" : "hover:bg-muted/50",
                        )}
                      >
                        {selectable ? (
                          <Checkbox
                            className="relative z-[1] mt-0.5"
                            aria-label={t(SUB.select, { name })}
                            checked={selection.has(s.id)}
                            disabled={working}
                            onChange={(e) =>
                              setSelection((old) => {
                                const next = new Set(old);
                                if (e.target.checked) next.add(s.id);
                                else next.delete(s.id);
                                return next;
                              })
                            }
                          />
                        ) : null}
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <button
                              type="button"
                              data-row-open=""
                              aria-current={open ? "true" : undefined}
                              className={cn(
                                // The whole row opens it; the tick box stays above.
                                "flex min-w-0 items-center gap-2 rounded-sm text-start text-sm after:absolute after:inset-0",
                                s.handledAt ? "text-foreground" : "font-semibold",
                              )}
                              onClick={() => onOpen(s.id)}
                            >
                              {s.handledAt ? (
                                <Check
                                  aria-hidden="true"
                                  className="size-3.5 shrink-0 text-muted-foreground"
                                />
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="size-2 shrink-0 rounded-full bg-warning"
                                />
                              )}
                              <span className="sr-only">
                                {s.handledAt ? t(SUB.done) : t(SUB.open)}
                              </span>
                              <bdi className="truncate" title={name}>
                                {name}
                              </bdi>
                            </button>
                            <time
                              dateTime={s.createdAt}
                              title={when(s)}
                              className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
                            >
                              {f.relative(s.createdAt)}
                            </time>
                          </div>
                          {snippet ? (
                            <p
                              className="truncate text-sm text-muted-foreground"
                              dir="auto"
                              title={snippet}
                            >
                              {snippet}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            {named ? (
                              // Which form it is of, first on the line of every row.
                              <span
                                data-testid="submission-form"
                                className="max-w-full truncate font-medium text-foreground/80"
                              >
                                {of ? (
                                  <>
                                    <span className="sr-only">
                                      {t(SUB.formOf, { name: of.name })}
                                    </span>
                                    <bdi aria-hidden="true" title={of.name}>
                                      {of.name}
                                    </bdi>
                                    {of.deleted ? (
                                      <span className="ms-1.5 font-normal text-muted-foreground italic">
                                        {t(SUB.formDeleted)}
                                      </span>
                                    ) : null}
                                  </>
                                ) : (
                                  <span className="font-normal text-muted-foreground italic">
                                    {t(SUB.formDeleted)}
                                  </span>
                                )}
                              </span>
                            ) : null}
                            {named ? <span aria-hidden="true">·</span> : null}
                            <span>{sourceLabel(s.source)}</span>
                            {(s.tags ?? []).slice(0, 3).map((x) => (
                              <Badge key={x} className="max-w-32">
                                <span className="truncate" title={x}>
                                  {x}
                                </span>
                              </Badge>
                            ))}
                            {(s.tags?.length ?? 0) > 3 ? (
                              <span className="tabular-nums" title={s.tags!.slice(3).join(", ")}>
                                {/* i18n-ignore: a count */}+{f.number(s.tags!.length - 3)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {q.hasNextPage ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  disabled={q.isFetchingNextPage}
                  onClick={() => void q.fetchNextPage()}
                >
                  {t(SUB.loadMore)}
                </Button>
              ) : null}
              {sideBySide && rows.length > 1 ? (
                <p className="text-xs text-muted-foreground">{t(SUB.keys)}</p>
              ) : null}
            </div>
            {sideBySide ? (
              <div
                className={cn(
                  "sticky min-w-0 overflow-y-auto rounded-lg",
                  // Under the bar of the selection, while there is one.
                  chosen.length > 0
                    ? "top-[calc(var(--sticky-top,3.5rem)+4.25rem)] max-h-[calc(100dvh-var(--sticky-top,3.5rem)-5.25rem)]"
                    : "top-[calc(var(--sticky-top,3.5rem)+1rem)] max-h-[calc(100dvh-var(--sticky-top,3.5rem)-2rem)]",
                )}
              >
                {detail ? (
                  <SubmissionPanel {...detail} />
                ) : (
                  <div
                    className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong px-6 py-14 text-center text-sm text-muted-foreground"
                    data-testid="submission-none"
                  >
                    {openId && one.isLoading ? (
                      <Loading />
                    ) : openId && one.error ? (
                      t(SUB.gone)
                    ) : (
                      t(SUB.choose)
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}
      {!sideBySide && detail ? <SubmissionDialog {...detail} /> : null}
      {!sideBySide && openId && !detail && one.error ? (
        <Alert tone="warning">{t(SUB.gone)}</Alert>
      ) : null}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(o) => !o && setConfirming(null)}
        title={
          confirming === "selection"
            ? t(SUB.bulkDeleteTitle, { count: chosen.length })
            : t(SUB.deleteTitle)
        }
        description={
          confirming === "selection"
            ? t(SUB.bulkDeleteBody, { count: chosen.length, days: f.number(FORM_TRASH_DAYS) })
            : t(SUB.deleteBody, { days: f.number(FORM_TRASH_DAYS) })
        }
        confirmLabel={t(SUB.delete)}
        cancelLabel={t(SUB.cancel)}
        destructive
        onConfirm={async () => {
          if (confirming === "selection") await runBulk("delete");
          else if (confirming) await remove(confirming);
        }}
      />
    </div>
  );
}
