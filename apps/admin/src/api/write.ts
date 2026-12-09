/**
 * One write to the API, with what every write of the admin repeats: the call, the toast of a
 * success, the stale keys read again, and the failure shown as the message of its error code.
 *
 * The save of a record's form, whose `version_mismatch` is a state of the form, is
 * `useRecordDraft` (`forms/record-draft.ts`), built on this. A write whose failure is part of a
 * screen's state otherwise (an optimistic move that is put back) keeps its own handling and takes
 * only its keys from the areas' `queries.ts`.
 */
import { useToast, type ToastInput } from "@openodeon/ui";
import {
  useMutation,
  useQueryClient,
  type QueryKey,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";

export interface WriteOptions<TData, TVars> {
  /** The call. */
  run: (vars: TVars) => Promise<TData>;
  /**
   * The toast of a success: its title (shown with the success tone), a whole toast, or a function
   * of the answer that gives either, or nothing for no toast.
   */
  done?:
    | string
    | ToastInput
    | ((data: TData, vars: TVars) => string | ToastInput | null | undefined);
  /**
   * The keys a success makes stale, from the key factories. They are read again before `after`
   * runs, and the write stays pending until they are.
   */
  invalidates?: readonly QueryKey[] | ((data: TData, vars: TVars) => readonly QueryKey[]);
  /** What follows a success, once the cache is fresh: closing a dialog, going to another page. */
  after?: (data: TData, vars: TVars) => unknown;
  /**
   * Where a failure shows. `toast` (the default): a danger toast with the message of the error.
   * `inline`: nowhere here, the screen shows the write's `error` next to what caused it. A
   * function takes the error in place of the toast.
   */
  failure?: "toast" | "inline" | ((error: Error, vars: TVars) => unknown);
}

export type Write<TData, TVars> = UseMutationResult<TData, Error, TVars> & {
  /**
   * Runs the write and resolves when it and what follows are over, failed or not: for a caller
   * that waits for the end (a confirm dialog that closes then) while the failure shows as
   * `failure` says.
   */
  attempt: (vars: TVars) => Promise<void>;
};

/** Shows a failed write the way every write does: a danger toast with the message of its error. */
export function useFailureToast(): (error: unknown) => void {
  const toast = useToast();
  const t = useT();
  return useCallback(
    (error) => void toast({ title: errorMessage(t, error), tone: "danger" }),
    [toast, t],
  );
}

/**
 * The write as a mutation: `mutate(vars)` to run it, `isPending` for the busy state, `error` and
 * `reset` for a failure shown inline.
 */
export function useWrite<TData = unknown, TVars = void>(
  options: WriteOptions<TData, TVars>,
): Write<TData, TVars> {
  const qc = useQueryClient();
  const toast = useToast();
  const failed = useFailureToast();
  const mutation = useMutation<TData, Error, TVars>({
    mutationFn: options.run,
    onSuccess: async (data, vars) => {
      const done = typeof options.done === "function" ? options.done(data, vars) : options.done;
      if (done) toast(typeof done === "string" ? { title: done, tone: "success" } : done);
      const keys =
        typeof options.invalidates === "function"
          ? options.invalidates(data, vars)
          : options.invalidates;
      if (keys?.length) {
        await Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
      }
      await options.after?.(data, vars);
    },
    onError: async (error, vars) => {
      const failure = options.failure ?? "toast";
      if (failure === "toast") failed(error);
      else if (failure !== "inline") await failure(error, vars);
    },
  });
  const { mutateAsync } = mutation;
  const attempt = useCallback(
    (vars: TVars) =>
      mutateAsync(vars).then(
        () => undefined,
        () => undefined,
      ),
    [mutateAsync],
  );
  return { ...mutation, attempt };
}
