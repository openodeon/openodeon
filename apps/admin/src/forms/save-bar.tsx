/**
 * The bar a page's form is saved from: at the end of the form, and held at the bottom of the window
 * while the form runs below it, so saving is one place on every form and never scrolls away. The
 * save button comes first, at the start of the line where the fields are; while the form holds
 * edits, the way to drop them and the words that say so follow it. Only while it floats over the
 * form does it draw itself as a bar (a line and a backdrop): at the form's end it is the form's
 * last row.
 *
 * What acts on the item rather than on the form (publish, delete) is not here: it stays in the
 * bar above the form's fields (`FormBar`), away from Save.
 */
import { Button, cn, type ButtonProps } from "@openodeon/ui";
import { Check, Loader2, Plus } from "lucide-react";
import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";

/**
 * On a form: its rows keep a reading width, while its bars (`data-form-bar` above the fields, the
 * save bar under them) run the width of the page, so their lines end where the page does.
 */
export const FORM_ROWS_3XL = "[&>:not([data-form-bar],[data-save-bar])]:max-w-3xl";

/**
 * Past the main column's end, where a wide window leaves room beside it, a bar that runs across the
 * page runs on to the window's edge: its ground and its line, continued by a piece after it.
 */
export const BAR_RUNS_ON =
  "after:pointer-events-none after:absolute after:start-full after:w-screen after:border-inherit after:bg-inherit after:content-['']";

/**
 * The bar above a form's fields: the language being edited and what acts on the item. It stays
 * under the top bar while the form scrolls.
 */
export function FormBar({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-form-bar=""
      className={cn(
        "sticky top-14 z-10 -mx-3 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-3 py-2 backdrop-blur sm:-mx-6 sm:px-6",
        BAR_RUNS_ON,
        "after:top-0 after:-bottom-px after:border-b",
        className,
      )}
      {...props}
    />
  );
}

export function SaveBar({
  dirty,
  unsaved,
  discard,
  onDiscard,
  children,
  className,
}: {
  /** The form holds edits that are not saved. */
  dirty: boolean;
  /** "You have unsaved changes." */
  unsaved: string;
  /** The label of the button that drops the edits. */
  discard: string;
  onDiscard: () => void;
  /** The save button. */
  children: ReactNode;
  className?: string;
}) {
  // A mark right under the bar: out of view, the bar is held at the window's edge over the form.
  const end = useRef<HTMLDivElement>(null);
  const [floating, setFloating] = useState(false);
  useEffect(() => {
    const el = end.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setFloating(!entry!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <>
      <div
        data-save-bar=""
        data-floating={floating || undefined}
        className={cn(
          "sticky bottom-0 z-10 -mx-3 flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-transparent px-3 py-3 transition-[border-color,background-color,box-shadow] duration-150 sm:-mx-6 sm:px-6",
          BAR_RUNS_ON,
          "after:-top-px after:bottom-0 after:border-t",
          floating &&
            "border-border bg-background/95 shadow-[0_-4px_12px_-6px_rgb(0_0_0/0.08)] backdrop-blur",
          className,
        )}
      >
        {children}
        {dirty ? (
          <>
            <Button type="button" variant="ghost" size="lg" onClick={onDiscard}>
              {discard}
            </Button>
            <p className="ms-1 text-sm text-muted-foreground" role="status">
              {unsaved}
            </p>
          </>
        ) : null}
      </div>
      <div ref={end} aria-hidden="true" className="-mt-px h-px" />
    </>
  );
}

/**
 * The button a form is sent with: a check for saving, a plus for creating, a spinner while the
 * request runs.
 */
export function SubmitButton({
  pending,
  creating,
  children,
  ...props
}: ButtonProps & { pending: boolean; creating?: boolean }) {
  return (
    <Button type="submit" size="lg" className="min-w-28" {...props}>
      {pending ? (
        <Loader2 className="animate-spin" aria-hidden="true" />
      ) : creating ? (
        <Plus aria-hidden="true" />
      ) : (
        <Check aria-hidden="true" />
      )}
      {children}
    </Button>
  );
}
