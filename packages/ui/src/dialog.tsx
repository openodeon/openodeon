import { X } from "lucide-react";
import { AlertDialog as AD, Dialog as D } from "radix-ui";
import { useState, type ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { useUiStrings } from "./strings.tsx";

const overlay = "ui-overlay fixed inset-0 z-50 bg-overlay";
const panel =
  "ui-dialog fixed start-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100vw-2rem)] -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border bg-surface p-6 text-surface-foreground shadow-xl -translate-x-1/2";

/**
 * What had the focus when `open` turned true, for a dialog opened from state to give it back.
 * Read while rendering, before the dialog's own effects move the focus into it.
 */
export function useOpener(open: boolean): Element | null {
  const [was, setWas] = useState(false);
  const [opener, setOpener] = useState<Element | null>(null);
  if (open !== was) {
    setWas(open);
    if (open && typeof document !== "undefined") setOpener(document.activeElement);
  }
  return opener;
}

const SIZES = { md: "max-w-md", lg: "max-w-2xl", xl: "max-w-3xl" };

export interface DialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** `md` (default), `lg` for forms, or `xl` for a picker with two panes. */
  size?: "md" | "lg" | "xl";
}

export function Dialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  size = "md",
}: DialogProps) {
  const s = useUiStrings();
  // Opened from state, without a trigger of its own, the focus goes back to what had it (the
  // button that asked), when that is still on the page.
  const opener = useOpener(Boolean(open));
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <D.Trigger asChild>{trigger}</D.Trigger> : null}
      <D.Portal>
        <D.Overlay className={overlay} />
        <D.Content
          className={cn(panel, SIZES[size])}
          onCloseAutoFocus={(e) => {
            const el = opener;
            if (trigger || !(el instanceof HTMLElement)) return;
            if (el.isConnected && el !== document.body) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          <div className="flex items-start justify-between gap-4">
            {/* A name of one long word in the title wraps instead of running past the edge. */}
            <div className="flex min-w-0 flex-col gap-1">
              <D.Title className="text-lg font-semibold leading-tight tracking-tight wrap-anywhere">
                {title}
              </D.Title>
              {description ? (
                <D.Description className="text-sm text-muted-foreground">
                  {description}
                </D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="icon-sm" className="-me-2 -mt-1.5" aria-label={s.close}>
                <X aria-hidden="true" />
              </Button>
            </D.Close>
          </div>
          {children}
          {footer ? <div className="mt-2 flex flex-wrap justify-end gap-2">{footer}</div> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  /** May return a promise: the dialog stays open, its buttons disabled, until it settles. */
  onConfirm: () => unknown;
}

/** Asks before an action that publishes, deletes or overwrites. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  // The dialog is opened from state, without a trigger of its own: focus goes back to what had it
  // (the button that asked), when that is still on the page.
  const opener = useOpener(open);
  return (
    <AD.Root open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <AD.Portal>
        <AD.Overlay className={overlay} />
        <AD.Content
          className={cn(panel, "max-w-md")}
          onCloseAutoFocus={(e) => {
            const el = opener;
            if (el instanceof HTMLElement && el.isConnected && el !== document.body) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          <AD.Title className="text-lg font-semibold leading-tight tracking-tight wrap-anywhere">
            {title}
          </AD.Title>
          {description ? (
            <AD.Description className="text-sm text-muted-foreground">{description}</AD.Description>
          ) : (
            <AD.Description className="sr-only">{title}</AD.Description>
          )}
          {children}
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <AD.Cancel asChild>
              <Button variant="outline" disabled={busy}>
                {cancelLabel}
              </Button>
            </AD.Cancel>
            <Button
              variant={destructive ? "destructive" : "primary"}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm();
                  onOpenChange(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </AD.Content>
      </AD.Portal>
    </AD.Root>
  );
}
