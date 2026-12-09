/**
 * The draft of one stored record in a form: the values being edited, whether they differ from the
 * record, the save, and what happens when the record changed elsewhere. The form draws the fields,
 * checks them before saving and says what it likes about each state; this holds the states.
 *
 * Dirty: the patch from the record to the draft is not empty. What a save would send is what
 * counts as an edit, so a space typed after a value that is sent trimmed is none.
 *
 * Saving sends the patch with the record the draft was made from (its `updatedAt` is the
 * `If-Match`, which `send` adds). The answer becomes the record; what was typed while the request
 * was out stays on top of it. A `version_mismatch` (412) sends nothing again: `conflict` is set
 * until `resolve("theirs")` shows the server's record, dropping the edits, or `resolve("mine")`
 * sends the same patch over the server's record. The vocabulary is the block editor's
 * (`editor/doc-store.ts`).
 *
 * A newer record from outside (a query read again, a sibling form's save of the same record)
 * replaces the one the draft was made from when the fields edited here are the same in both, and
 * the edits stay on top of it. When it changed an edited field the draft keeps its record, so its
 * save is refused as a conflict rather than writing over the other change unasked.
 *
 * Built on `useWrite`: the toast of a success, the stale keys and what follows are its
 * conventions.
 */
import type { ToastInput } from "@openodeon/ui";
import { canonicalJson } from "@openodeon/schema";
import type { QueryKey } from "@tanstack/react-query";
import { useState, type Dispatch, type SetStateAction } from "react";
import { errorCode, OdeonApiError } from "../api/client.ts";
import { useFailureToast, useWrite } from "../api/write.ts";

export interface RecordDraftOptions<S, D extends object, P extends object> {
  /** The form's values of a record. */
  toDraft: (stored: S) => D;
  /**
   * What to send so that the record `from` shows becomes `draft`: only what changed, and an empty
   * object when nothing did. For a record that does not exist yet, the body that creates it.
   */
  toPatch: (from: D, draft: D) => P;
  /** Sends a patch made on `base`, with its version as `If-Match`; answers the record after it. */
  send: (patch: P, base: S) => Promise<S>;
  /** The record as the server holds it now, for settling a conflict. */
  read?: () => Promise<S>;
  /** The toast of a save, as `useWrite` takes it; `was` is the record the patch was made on. */
  done?: string | ToastInput | ((saved: S, was: S) => string | ToastInput | null | undefined);
  /** The keys a save makes stale, from the key factories. */
  invalidates?: readonly QueryKey[] | ((saved: S) => readonly QueryKey[]);
  /** What follows a save: the record put in the cache, going to the page of a new one. */
  after?: (saved: S, was: S) => unknown;
  /**
   * Where a failure other than a conflict shows besides `error`: `toast` (the default), or
   * `inline` when the form shows `error` itself.
   */
  failure?: "toast" | "inline";
}

export type DraftStatus = "idle" | "saving" | "saved" | "error" | "conflict";

export type SaveResult<S> =
  /** Saved, or nothing to send: the record as it is now. */
  | { status: "saved"; record: S }
  | { status: "conflict"; error: Error }
  | { status: "error"; error: Error };

export interface RecordDraft<S, D extends object, P extends object> {
  /** The record the draft was made from: its version is what a save sends as `If-Match`. */
  base: S;
  draft: D;
  setDraft: Dispatch<SetStateAction<D>>;
  /** What a save would send now. */
  patch: P;
  dirty: boolean;
  /** Drops the edits. */
  discard: () => void;
  /** `saved` lasts until the next edit. */
  status: DraftStatus;
  saving: boolean;
  /** The record changed elsewhere and a save was refused; `resolve` settles it. */
  conflict: boolean;
  /** The last failure other than a conflict, until the next save, `discard` or `dismissError`. */
  error: Error | null;
  /** The field of the draft the failure names (`details.field` of the API's refusal), if any. */
  errorField: (keyof D & string) | null;
  dismissError: () => void;
  /**
   * Saves the edits; `quiet` leaves out the toast of a success. Resolves once the save and what
   * follows it are over, never rejects.
   */
  save: (options?: { quiet?: boolean }) => Promise<SaveResult<S>>;
  /**
   * Settles a conflict from the record `read` answers. `theirs` shows it and drops the edits.
   * `mine` sends the edits again over it: only what was changed here, the rest stays theirs.
   */
  resolve: (choice: "theirs" | "mine") => Promise<SaveResult<S>>;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** The fields of `now` that differ from `from`. */
function edited<D extends object>(from: D, now: D): (keyof D)[] {
  const keys = new Set([...Object.keys(from), ...Object.keys(now)]) as Set<keyof D>;
  return [...keys].filter((k) => !same(from[k], now[k]));
}

/** `onto` with the fields edited between `from` and `now` as `now` has them. */
function carried<D extends object>(onto: D, from: D, now: D): D {
  const out = { ...onto };
  for (const k of edited(from, now)) out[k] = now[k];
  return out;
}

interface Sent<S, D, P> {
  patch: P;
  base: S;
  /** The draft the patch was made of. */
  draft: D;
  quiet: boolean;
}

export function useRecordDraft<S, D extends object, P extends object>(
  stored: S,
  options: RecordDraftOptions<S, D, P>,
): RecordDraft<S, D, P> {
  const { toDraft, toPatch } = options;
  const failed = useFailureToast();
  const [base, setBase] = useState(stored);
  const [draft, setDraft] = useState(() => toDraft(stored));
  const [seen, setSeen] = useState(stored);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [reading, setReading] = useState(false);

  let from = toDraft(base);
  let patch = toPatch(from, draft);
  let dirty = Object.keys(patch).length > 0;

  // A newer record from outside, taken while rendering so no frame shows the old one.
  if (stored !== seen) {
    setSeen(stored);
    if (stored !== base) {
      const theirs = toDraft(stored);
      const mine = dirty ? edited(from, draft) : [];
      if (mine.every((k) => same(theirs[k], from[k]))) {
        const next = dirty ? carried(theirs, from, draft) : theirs;
        setBase(stored);
        setDraft(next);
        setConflict(false);
        from = theirs;
        patch = toPatch(from, next);
        dirty = Object.keys(patch).length > 0;
      }
    }
  }

  const write = useWrite<S, Sent<S, D, P>>({
    run: async (sent) => {
      const saved = await options.send(sent.patch, sent.base);
      setBase(saved);
      setDraft((now) => carried(toDraft(saved), sent.draft, now));
      return saved;
    },
    done: (saved, sent) =>
      sent.quiet
        ? null
        : typeof options.done === "function"
          ? options.done(saved, sent.base)
          : options.done,
    invalidates: (saved) =>
      (typeof options.invalidates === "function"
        ? options.invalidates(saved)
        : options.invalidates) ?? [],
    after: (saved, sent) => options.after?.(saved, sent.base),
    failure: (e) => {
      if (errorCode(e) === "version_mismatch") return setConflict(true);
      setError(e);
      if (options.failure !== "inline") failed(e);
    },
  });
  const { mutateAsync } = write;

  const send = async (sent: Sent<S, D, P>): Promise<SaveResult<S>> => {
    setError(null);
    setConflict(false);
    try {
      return { status: "saved", record: await mutateAsync(sent) };
    } catch (e) {
      const error = e as Error;
      return { status: errorCode(error) === "version_mismatch" ? "conflict" : "error", error };
    }
  };

  const save: RecordDraft<S, D, P>["save"] = async ({ quiet = false } = {}) =>
    dirty ? send({ patch, base, draft, quiet }) : { status: "saved", record: base };

  const resolve: RecordDraft<S, D, P>["resolve"] = async (choice) => {
    if (!options.read) throw new Error("useRecordDraft: resolve needs `read`");
    let theirs: S;
    setReading(true);
    try {
      theirs = await options.read();
    } catch (e) {
      const error = e as Error;
      setError(error);
      if (options.failure !== "inline") failed(error);
      return { status: "error", error };
    } finally {
      setReading(false);
    }
    if (choice === "mine" && dirty) return send({ patch, base: theirs, draft, quiet: false });
    setBase(theirs);
    setDraft(toDraft(theirs));
    setConflict(false);
    setError(null);
    return { status: "saved", record: theirs };
  };

  const field =
    error instanceof OdeonApiError && typeof error.details.field === "string"
      ? error.details.field.split(".")[0]!
      : null;
  const saving = write.isPending || reading;
  return {
    base,
    draft,
    setDraft,
    patch,
    dirty,
    discard: () => {
      setDraft(from);
      setError(null);
    },
    status: conflict
      ? "conflict"
      : saving
        ? "saving"
        : error
          ? "error"
          : write.isSuccess && !dirty
            ? "saved"
            : "idle",
    saving,
    conflict,
    error,
    errorField: field !== null && field in draft ? (field as keyof D & string) : null,
    dismissError: () => setError(null),
    save,
    resolve,
  };
}
