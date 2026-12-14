/**
 * Undo and redo as every editing screen of the website and the app shows them: two buttons in the
 * top bar, next to the save state, and Mod+Z, Shift+Mod+Z (or Mod+Y) outside text fields, where
 * the browser's own undo applies. The screens bring their stack; the labels, the disabled states
 * and the shortcuts are the same everywhere.
 */
import { msg } from "@openodeon/i18n";
import { Button, Tooltip } from "@openodeon/ui";
import { Redo2, Undo2 } from "lucide-react";
import { useEffect } from "react";
import { useT } from "../i18n/i18n.tsx";

export const HI = {
  undo: msg("admin.editor.history.undo", "Undo"),
  redo: msg("admin.editor.history.redo", "Redo"),
  undone: msg("admin.editor.history.undone", "Undone."),
  redone: msg("admin.editor.history.redone", "Redone."),
};

/** Whether the platform's shortcut modifier is ⌘ (Apple systems) rather than Ctrl. */
export const isMac = () =>
  typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

/** Whether focus is in a field whose own undo applies. */
const inTextField = (el: Element | null) =>
  !!el &&
  (el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(el.type)) ||
    (el as HTMLElement).isContentEditable);

/** Mod+Z undoes and Shift+Mod+Z or Mod+Y redoes, outside text fields, while `enabled`. */
export function useHistoryKeys(enabled: boolean, undo: () => void, redo: () => void): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey || inTextField(document.activeElement)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, undo, redo]);
}

/** The two buttons of the top bar. */
export function HistoryButtons({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}) {
  const t = useT();
  return (
    <span className="flex items-center">
      <Tooltip content={t(HI.undo)}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t(HI.undo)}
          aria-keyshortcuts={isMac() ? "Meta+Z" : "Control+Z"}
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Undo2 aria-hidden="true" />
        </Button>
      </Tooltip>
      <Tooltip content={t(HI.redo)}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t(HI.redo)}
          aria-keyshortcuts={isMac() ? "Meta+Shift+Z" : "Control+Shift+Z"}
          disabled={!canRedo}
          onClick={onRedo}
        >
          <Redo2 aria-hidden="true" />
        </Button>
      </Tooltip>
    </span>
  );
}
