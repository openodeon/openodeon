import { CircleAlert, CircleCheck, X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { useUiStrings } from "./strings.tsx";

export interface ToastInput {
  title: string;
  description?: ReactNode;
  tone?: "info" | "success" | "danger";
  /** Milliseconds; danger toasts stay until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

const Ctx = createContext<(t: ToastInput) => () => void>(() => () => {});

/**
 * `const toast = useToast(); toast({ title })`. The call returns what takes the toast away again,
 * for a message that stops being true (a form's "fix these fields" once the form is sent again).
 */
export function useToast() {
  return useContext(Ctx);
}

export function Toaster({ children }: { children: ReactNode }) {
  const s = useUiStrings();
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: ToastInput) => {
      const id = next.current++;
      setItems((xs) => [...xs.slice(-3), { ...t, id }]);
      const duration = t.duration ?? (t.tone === "danger" ? 0 : 5000);
      if (duration > 0) setTimeout(() => dismiss(id), duration);
      return () => dismiss(id);
    },
    [dismiss],
  );
  return (
    <Ctx.Provider value={push}>
      {children}
      <ol
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 end-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2"
      >
        {items.map((t) => (
          <li
            key={t.id}
            role={t.tone === "danger" ? "alert" : "status"}
            className={cn(
              "ui-toast pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-surface py-3 ps-4 pe-3 text-sm text-surface-foreground shadow-lg",
              t.tone === "danger" && "border-destructive/40",
            )}
          >
            {t.tone === "success" || t.tone === "danger" ? (
              <span className="flex h-5 shrink-0 items-center" aria-hidden="true">
                {t.tone === "success" ? (
                  <CircleCheck className="size-4 text-success" />
                ) : (
                  <CircleAlert className="size-4 text-destructive" />
                )}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <p className={cn("font-medium", t.tone === "danger" && "text-destructive")}>
                {t.title}
              </p>
              {t.description ? (
                <div className="mt-0.5 text-muted-foreground">{t.description}</div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={s.close}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
    </Ctx.Provider>
  );
}
