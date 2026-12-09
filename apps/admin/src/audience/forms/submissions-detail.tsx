/**
 * One submission in full: the form it is of, every
 * answer in the form's order (then what the form no longer asks),
 * what can be done with it (mark it, reply, find everything its address sent, delete it; restore
 * or erase it from the trash), its tags and the team's note, and how it was sent. The inbox shows
 * it beside the list on a wide screen (`SubmissionPanel`) and in a dialog on a narrow one
 * (`SubmissionDialog`).
 */
import { FORM_NOTE_MAX, FORM_TAG_MAX, FORM_TAGS_MAX } from "@openodeon/schema";
import { Alert, Badge, Button, cn, Dialog, Input, Textarea } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Mail,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "../../api/client.ts";
import { PurgeButton } from "../../content/status.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useLabel } from "../../forms/widget.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import {
  olderKeys,
  tagProblem,
  type Submission,
  type SubmissionField,
} from "./submissions-model.ts";
import { SOURCE_FIELD, SUB, useAnswer, useSourceLabel } from "./submissions-shared.tsx";

/** How a change to a submission ended: saved, refused because it changed meanwhile, or failed. */
export type WriteResult = "ok" | "conflict" | "failed";

export interface DetailProps {
  submission: Submission;
  /** What the list calls it: who sent it, else when. */
  name: string;
  /** The form's fields that take an answer. */
  fields: readonly SubmissionField[];
  /**
   * The form it is of: its name, the address of its screen, and whether it is deleted (`name` is
   * null when nothing of it is known: the answers then read by their keys).
   */
  origin: { name: string | null; to: string | null; deleted: boolean };
  canWrite: boolean;
  /** Shown from the trash: it can be restored or erased, and nothing else. */
  trash: boolean;
  /** It changed under a write and was loaded again. */
  conflict: boolean;
  /** Tags the other submissions of the list carry. */
  knownTags: readonly string[];
  /** Absent at the ends of the list. */
  onPrevious?: () => void;
  onNext?: () => void;
  onClose: () => void;
  write: (
    s: Submission,
    body: { handledAt?: string | null; note?: string | null; tags?: string[] },
  ) => Promise<WriteResult>;
  onDelete: (s: Submission) => void;
  onRestore: (s: Submission) => void;
  onPurged: () => void;
  /** Lists everything this address sent. */
  onAllFrom: (email: string) => void;
}

/** Previous, next and, beside the list, close. */
function Stepper({
  onPrevious,
  onNext,
  onClose,
}: Pick<DetailProps, "onPrevious" | "onNext"> & { onClose?: () => void }) {
  const t = useT();
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t(SUB.previous)}
        title={t(SUB.previous)}
        disabled={!onPrevious}
        onClick={onPrevious}
      >
        <ChevronUp aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t(SUB.next)}
        title={t(SUB.next)}
        disabled={!onNext}
        onClick={onNext}
      >
        <ChevronDown aria-hidden="true" />
      </Button>
      {onClose ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(SUB.close)}
          title={t(SUB.close)}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/** When it was sent, and whether it is handled: in words and a mark, not by colour alone. */
function State({ submission: s }: { submission: Submission }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  return s.handledAt ? (
    <Badge tone="success" title={t(SUB.handledAt, { when: f.dateTime(s.handledAt, ctx.timeZone) })}>
      <Check aria-hidden="true" />
      {t(SUB.done)}
    </Badge>
  ) : (
    <Badge tone="warning">
      <CircleAlert aria-hidden="true" />
      {t(SUB.open)}
    </Badge>
  );
}

/** The form a submission is of: a link to that form's results. */
function Origin({ origin }: Pick<DetailProps, "origin">) {
  const t = useT();
  return (
    <p
      className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground"
      data-testid="submission-origin"
    >
      {origin.name === null ? null : origin.to ? (
        <Link
          to={origin.to}
          search={{ tab: "results" } as never}
          className="ui-link inline-flex min-w-0 items-center gap-1 font-medium"
        >
          <span className="sr-only">{t(SUB.formOf, { name: origin.name })}</span>
          <bdi aria-hidden="true" className="truncate">
            {origin.name}
          </bdi>
          <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
        </Link>
      ) : (
        <bdi className="truncate font-medium">{origin.name}</bdi>
      )}
      {origin.deleted ? <span className="italic">{t(SUB.formDeleted)}</span> : null}
    </p>
  );
}

/** The submission beside the list. */
export function SubmissionPanel(props: DetailProps) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const id = useId();
  const s = props.submission;
  return (
    <section
      aria-labelledby={id}
      data-testid="submission-detail"
      className="flex min-w-0 flex-col gap-5 rounded-lg border bg-surface p-5"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Origin {...props} />
          <h2 id={id} className="text-lg leading-tight font-semibold tracking-tight wrap-anywhere">
            <bdi>{props.name}</bdi>
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <State submission={s} />
            <time dateTime={s.createdAt}>
              {t(SUB.title, { when: f.dateTime(s.createdAt, ctx.timeZone) })}
            </time>
          </p>
        </div>
        <Stepper {...props} />
      </header>
      <Body {...props} />
    </section>
  );
}

/** The submission over the page, on a screen too narrow for it to sit beside the list. */
export function SubmissionDialog(props: DetailProps) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const s = props.submission;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && props.onClose()}
      size="lg"
      title={<bdi>{props.name}</bdi>}
      description={t(SUB.title, { when: f.dateTime(s.createdAt, ctx.timeZone) })}
    >
      <div className="flex items-center justify-between gap-3" data-testid="submission-detail">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <State submission={s} />
          <Origin {...props} />
        </div>
        <Stepper onPrevious={props.onPrevious} onNext={props.onNext} />
      </div>
      <Body {...props} />
    </Dialog>
  );
}

const heading = "ui-label";

function Body(props: DetailProps) {
  const { submission: s, fields, canWrite, trash } = props;
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  const answer = useAnswer();
  const label = useLabel();
  const sourceLabel = useSourceLabel();
  const [busy, setBusy] = useState(false);
  const email = s.emails[0];
  const rows: { key: string; label: string; parts: string[] }[] = [
    ...fields.map((x) => ({
      key: x.key,
      label: answer.label(x),
      parts: answer.parts(x, s.data[x.key]),
    })),
    ...olderKeys(fields, s).map((k) => ({
      key: k,
      // Of a form nothing is known of, every answer is listed by its key.
      label: props.origin.name === null ? k : t(SUB.older, { key: k }),
      parts: answer.parts(undefined, s.data[k]),
    })),
  ];
  const meta: [string, ReactNode][] = [
    [t(SUB.sent), f.dateTime(s.createdAt, ctx.timeZone)],
    ...(s.handledAt
      ? [[t(SUB.done), f.dateTime(s.handledAt, ctx.timeZone)] as [string, ReactNode]]
      : []),
    [label(SOURCE_FIELD.label), sourceLabel(s.source)],
    [t(SUB.language), languageName(s.locale, ui)],
  ];
  if (s.emails.length)
    meta.push([
      t(SUB.emails),
      <span key="e" className="flex flex-col items-start gap-1">
        {s.emails.map((e) => (
          <a key={e} href={`mailto:${e}`} className="ui-link break-all">
            {e}
          </a>
        ))}
      </span>,
    ]);
  if (s.consent !== undefined)
    meta.push([
      t(SUB.consent),
      s.consent ? (
        <span key="c" className="flex flex-col gap-1">
          <span>{t(SUB.consentGiven)}</span>
          <q className="text-muted-foreground" dir="auto">
            {s.consentText}
          </q>
        </span>
      ) : (
        t(SUB.no)
      ),
    ]);
  if (s.ipPrefix) meta.push([t(SUB.network), <code key="n">{s.ipPrefix}</code>]);
  if (s.userAgent)
    meta.push([
      t(SUB.browser),
      <span key="b" className="text-xs break-all">
        {s.userAgent}
      </span>,
    ]);

  const setHandled = async (handled: boolean) => {
    setBusy(true);
    await props.write(s, { handledAt: handled ? new Date().toISOString() : null });
    setBusy(false);
  };

  return (
    <>
      {props.conflict ? <Alert tone="warning">{t(SUB.changed)}</Alert> : null}
      <div className="flex flex-wrap gap-2" data-testid="submission-actions">
        {trash ? (
          canWrite ? (
            <>
              <Button variant="outline" size="sm" onClick={() => props.onRestore(s)}>
                <RotateCcw aria-hidden="true" />
                {t(SUB.restore)}
              </Button>
              <PurgeButton
                name={props.name}
                title={t(SUB.purgeOf, { when: f.dateTime(s.createdAt, ctx.timeZone) })}
                purge={() => api.formSubmissions.purge(s.id)}
                onDone={props.onPurged}
              />
            </>
          ) : null
        ) : (
          <>
            {canWrite ? (
              <Button
                variant={s.handledAt ? "outline" : "primary"}
                size="sm"
                disabled={busy}
                onClick={() => void setHandled(!s.handledAt)}
              >
                {s.handledAt ? null : <Check aria-hidden="true" />}
                {s.handledAt ? t(SUB.markOpen) : t(SUB.markHandled)}
              </Button>
            ) : null}
            {email ? (
              <>
                <Button variant="outline" size="sm" asChild>
                  <a href={`mailto:${email}`}>
                    <Mail aria-hidden="true" />
                    {t(SUB.reply)}
                  </a>
                </Button>
                <Button variant="outline" size="sm" onClick={() => props.onAllFrom(email)}>
                  <Search aria-hidden="true" />
                  {t(SUB.allFrom)}
                </Button>
              </>
            ) : null}
            {canWrite ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => props.onDelete(s)}
              >
                <Trash2 aria-hidden="true" />
                {t(SUB.delete)}
              </Button>
            ) : null}
          </>
        )}
      </div>

      <section className="flex flex-col gap-3">
        <h3 className={heading}>{t(SUB.answers)}</h3>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(SUB.noAnswers)}</p>
        ) : (
          <dl className="flex flex-col gap-3.5" data-testid="submission-answers">
            {rows.map((row) => (
              <div key={row.key} className="flex flex-col gap-0.5">
                <dt className="text-xs font-medium text-muted-foreground">
                  <bdi>{row.label}</bdi>
                </dt>
                <dd className="text-sm break-words whitespace-pre-wrap" dir="auto">
                  {row.parts.length === 0 ? (
                    <span className="text-muted-foreground italic">{t(SUB.unanswered)}</span>
                  ) : row.parts.length === 1 ? (
                    row.parts[0]
                  ) : (
                    <ul className="list-disc ps-5">
                      {row.parts.map((part) => (
                        <li key={part}>{part}</li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section className="flex flex-col gap-4 border-t pt-4">
        {/* A new submission starts the note and the tag field afresh. */}
        <Tags key={`tags:${s.id}`} {...props} />
        <Note key={`note:${s.id}`} {...props} />
        {canWrite && !trash ? (
          <p className="text-xs text-muted-foreground">{t(SUB.noteHelp)}</p>
        ) : null}
      </section>

      <section className="flex flex-col gap-3 border-t pt-4">
        <h3 className={heading}>{t(SUB.details)}</h3>
        <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {meta.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

/** The tags as chips to remove, a field to add one, and the tags used on other submissions. */
function Tags({ submission: s, canWrite, trash, knownTags, write }: DetailProps) {
  const t = useT();
  const f = useFormat();
  const id = useId();
  const tags = s.tags ?? [];
  const [adding, setAdding] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = canWrite && !trash;
  const save = async (next: string[]) => {
    setBusy(true);
    const result = await write(s, { tags: next });
    setBusy(false);
    return result;
  };
  const add = async (raw: string) => {
    const tag = raw.trim();
    if (!tag) return;
    const why = tagProblem(tag, tags);
    if (why) {
      setProblem(
        why === "full"
          ? t(SUB.tagsFull, { max: f.number(FORM_TAGS_MAX) })
          : why === "long"
            ? t(SUB.tagLong, { max: f.number(FORM_TAG_MAX) })
            : t(SUB.tagDuplicate),
      );
      return;
    }
    setProblem(null);
    if ((await save([...tags, tag])) === "ok") setAdding("");
  };
  const suggestions = editable ? knownTags.filter((tag) => !tags.includes(tag)).slice(0, 6) : [];
  return (
    <div className="flex flex-col gap-2" data-testid="submission-tags">
      <h3 id={id} className={heading}>
        {t(SUB.tags)}
      </h3>
      {tags.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-labelledby={id}>
          {tags.map((tag) => (
            <li key={tag}>
              <Badge className={cn("max-w-full text-foreground", editable && "pe-0.5")}>
                <span className="truncate" title={tag}>
                  {tag}
                </span>
                {editable ? (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t(SUB.removeTag, { tag })}
                    className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                    onClick={() => void save(tags.filter((x) => x !== tag))}
                  >
                    <X aria-hidden="true" />
                  </button>
                ) : null}
              </Badge>
            </li>
          ))}
        </ul>
      ) : editable ? null : (
        <p className="text-sm text-muted-foreground">{t(SUB.noTags)}</p>
      )}
      {editable ? (
        <form
          noValidate
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void add(adding);
          }}
        >
          <div className="flex items-center gap-2">
            <Input
              value={adding}
              aria-label={t(SUB.newTag)}
              placeholder={t(SUB.newTag)}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${id}-problem` : undefined}
              className="h-8 max-w-56"
              onChange={(e) => {
                setAdding(e.target.value);
                setProblem(null);
              }}
            />
            <Button
              type="submit"
              variant="outline"
              size="icon-sm"
              aria-label={t(SUB.addTag)}
              title={t(SUB.addTag)}
              disabled={busy || !adding.trim()}
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
          {problem ? (
            <p id={`${id}-problem`} role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          ) : null}
          {suggestions.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {suggestions.map((tag) => (
                <li key={tag}>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t(SUB.addKnownTag, { tag })}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-dashed border-border-strong px-2 py-0.5 text-xs leading-4 text-muted-foreground transition-colors hover:border-foreground hover:text-foreground disabled:opacity-50"
                    onClick={() => void add(tag)}
                  >
                    <Plus aria-hidden="true" className="size-3" />
                    <span className="truncate">{tag}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

/** The team's note: saved with its button or when the field is left, and it says how that went. */
function Note({ submission: s, canWrite, trash, write }: DetailProps) {
  const t = useT();
  const id = useId();
  const stored = s.note ?? "";
  const [draft, setDraft] = useState(stored);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  // The latest submission and draft, for the save a blur starts while a click is on its way.
  const latest = useRef({ s, draft, saving: false });
  useEffect(() => {
    latest.current.s = s;
    latest.current.draft = draft;
  });
  const dirty = draft.trim() !== stored;
  const save = async () => {
    const now = latest.current;
    const note = now.draft.trim();
    if (now.saving || note === (now.s.note ?? "")) return;
    now.saving = true;
    setState("saving");
    const result = await write(now.s, { note: note || null });
    now.saving = false;
    setState(result === "ok" ? "saved" : "failed");
  };
  if (!canWrite || trash)
    return (
      <div className="flex flex-col gap-2">
        <h3 className={heading}>{t(SUB.note)}</h3>
        {stored ? (
          <p className="text-sm break-words whitespace-pre-wrap" dir="auto">
            {stored}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t(SUB.noNote)}</p>
        )}
      </div>
    );
  return (
    <div className="flex flex-col gap-2" data-testid="submission-note">
      <label htmlFor={id} className={heading}>
        {t(SUB.note)}
      </label>
      <Textarea
        id={id}
        value={draft}
        maxLength={FORM_NOTE_MAX}
        dir="auto"
        className="min-h-20"
        onChange={(e) => {
          setDraft(e.target.value);
          setState("idle");
        }}
        onBlur={() => void save()}
      />
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          disabled={!dirty || state === "saving"}
          onClick={() => void save()}
        >
          {t(SUB.saveNote)}
        </Button>
        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-1.5 text-xs",
            state === "failed" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {state === "saving" ? (
            t(SUB.noteSaving)
          ) : state === "saved" && !dirty ? (
            <>
              <Check aria-hidden="true" className="size-3.5 text-success" />
              {t(SUB.noteSaved)}
            </>
          ) : state === "failed" ? (
            <>
              <CircleAlert aria-hidden="true" className="size-3.5" />
              {t(SUB.noteFailed)}
            </>
          ) : null}
        </span>
      </div>
    </div>
  );
}
